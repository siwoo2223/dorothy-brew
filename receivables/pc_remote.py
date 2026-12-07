"""PC 원격 조작: 도로시 앱에서 사장님이 [실행]을 누른 명령만 이 PC 에서 실행한다.

2026-12-07 - "폰에서 사무실 PC 를 원격으로 조작하고, 한 일은 모두 기록" 요청(#195 의 안전 규칙 그대로).
사이트(backend/api/kakao_agent.php)의 pc_pull 로 명령을 받아
  1) 중지 확인 → 2) 막을 화면인지 확인(은행·송금·코인·비밀번호·OTP) → 3) 실행 → 4) 0.6초 뒤 화면 사진 → 5) pc_report.
- 막힌 명령은 절대 실행하지 않고 `blocked`(이유는 한국어)로 알린다. 막힌 입력 글자는 어디에도 적지 않는다.
- 중지(사이트 pc_remote_stop / ESC)가 오면 남은 명령도 모두 멈춘다.
- 좌표는 마지막으로 보낸 화면 사진(가로 ≤ 1600) 기준 → 실제 주 모니터 좌표로 바꾼다.
- Windows 전용 모듈(pywinauto·win32·PIL.ImageGrab)은 쓸 때만 불러온다(테스트는 Linux 에서 돈다).
"""
from __future__ import annotations

import base64
import datetime as dt
import io
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Callable

ACTIVE_SECONDS = 300  # 마지막 원격 명령 뒤 5분까지는 빠르게(2초마다) 확인
FAST_POLL_SECONDS = 2.0
IDLE_SLEEP_SECONDS = 2.0  # 원격 조작이 꺼져 있을 때는 사이트에 묻지 않고 표시만 본다
STALE_SECONDS = 120  # 받아 온 지 2분 넘은 입력 명령은 실행하지 않는다
AFTER_ACTION_WAIT = 0.6
MAX_TEXT = 2000
SHOT_MAX_W = 1600
SHOT_QUALITY = 70
SHOT_MAX_BYTES = 2_000_000
INPUT_KINDS = ("click", "move", "drag", "scroll", "type", "key", "open")
KINDS = ("screen",) + INPUT_KINDS

# 이 글자가 앞 창 제목·프로그램 이름·여는 대상에 있으면 조작하지 않는다(대소문자 무시).
BLOCK_TERMS: tuple[str, ...] = (
    # 은행·송금·인증
    "bank", "banking", "은행", "뱅킹", "송금", "이체", "출금", "환전", "인증번호", "OTP", "password", "비밀번호", "공인인증",
    # 필리핀 은행·지갑
    "BDO", "BPI", "Metrobank", "UnionBank", "Security Bank", "PNB", "Landbank", "RCBC", "China Bank", "GCash", "Maya",
    "PayPal", "Wise",
    # 코인 거래소·지갑
    "Binance", "Bybit", "Bitget", "OKX", "Upbit", "Bithumb", "Coinone", "Korbit", "Coins.ph", "Xaman", "XUMM", "MetaMask",
    "Ledger Live",
    # 한국 은행
    "국민", "신한", "우리은행", "하나은행", "농협", "기업은행", "카카오뱅크", "토스",
)
# .env 로도 뺄 수 없는 핵심 단어
CORE_TERMS = frozenset(t.casefold() for t in ("bank", "banking", "은행", "뱅킹", "송금", "이체", "인증번호", "OTP",
                                               "password", "비밀번호", "공인인증"))
ENV_EXTRA = "KF_PC_BLOCK_EXTRA"


# ───────────────────────── 막을 화면 찾기 ─────────────────────────
def block_terms(extra: str | None = None) -> list[str]:
    """기본 목록 + .env KF_PC_BLOCK_EXTRA(쉼표 목록). '-단어' 는 기본 목록에서 뺀다(핵심 단어는 못 뺌)."""
    if extra is None:
        extra = os.getenv(ENV_EXTRA, "")
    terms = list(BLOCK_TERMS)
    for raw in (extra or "").split(","):
        t = raw.strip()
        if not t:
            continue
        if t.startswith("-"):
            name = t[1:].strip().casefold()
            if name and name not in CORE_TERMS:
                terms = [x for x in terms if x.casefold() != name]
        elif t.casefold() not in {x.casefold() for x in terms}:
            terms.append(t)
    return terms


def _term_regex(term: str) -> re.Pattern:
    t = term.casefold()
    # 짧은 영문 단어(OTP·BDO·Wise·Maya·OKX …)는 다른 낱말 속에 섞이지 않을 때만("Otherwise" X).
    # 나머지(bank 포함)는 어디에 있든 막는다: "EastWestBank" 같은 이름도 잡도록. 한글은 늘 포함 여부로.
    if t.isascii() and len(t) <= 4 and t != "bank":
        return re.compile(r"(?<![a-z0-9])" + re.escape(t) + r"(?![a-z0-9])")
    return re.compile(re.escape(t))


def match_block(text: str, terms: list[str] | tuple[str, ...] | None = None) -> str | None:
    """막을 단어가 있으면 그 단어, 없으면 None."""
    if not text:
        return None
    hay = str(text).casefold()
    for term in (terms if terms is not None else block_terms()):
        if term and _term_regex(term).search(hay):
            return term
    return None


# ───────────────────────── 키 이름 → pywinauto send_keys ─────────────────────────
MODIFIERS = {"ctrl": "^", "control": "^", "alt": "%", "shift": "+"}
WIN_NAMES = ("win", "windows", "lwin", "super", "meta")
NAMED_KEYS = {
    "enter": "{ENTER}", "return": "{ENTER}", "tab": "{TAB}", "esc": "{ESC}", "escape": "{ESC}",
    "backspace": "{BACKSPACE}", "bksp": "{BACKSPACE}", "delete": "{DELETE}", "del": "{DELETE}",
    "insert": "{INSERT}", "ins": "{INSERT}", "space": "{SPACE}", "home": "{HOME}", "end": "{END}",
    "pageup": "{PGUP}", "pgup": "{PGUP}", "pagedown": "{PGDN}", "pgdn": "{PGDN}",
    "up": "{UP}", "down": "{DOWN}", "left": "{LEFT}", "right": "{RIGHT}",
    "capslock": "{CAPSLOCK}", "printscreen": "{PRTSC}", "prtsc": "{PRTSC}", "apps": "{APPS}", "menu": "{APPS}",
    "plus": "{+}", "minus": "-", "comma": ",", "period": ".",
    **{f"f{i}": "{F%d}" % i for i in range(1, 25)},
}
SPECIAL_CHARS = set("{}+^%~()[]")


def escape_send_keys(text: str) -> str:
    """보통 글자를 send_keys 문법에서 그대로 쳐지도록 감싼다({}+^%~()[] → {x})."""
    return "".join("{%s}" % c if c in SPECIAL_CHARS else c for c in text)


def parse_keys(combo: str) -> str:
    """'ctrl+c' → '^c', 'alt+tab' → '%{TAB}', 'enter' → '{ENTER}', 'win' → '{LWIN}', 'win+r' → '{LWIN down}r{LWIN up}'."""
    parts = [p.strip().casefold() for p in str(combo or "").split("+")]
    if not parts or any(not p for p in parts):
        raise ValueError(f"키 이름이 이상해요: {combo!r}")
    *mods, main = parts
    win = False
    prefix = ""
    for m in mods:
        if m in WIN_NAMES:
            win = True
        elif m in MODIFIERS:
            if MODIFIERS[m] not in prefix:
                prefix += MODIFIERS[m]
        else:
            raise ValueError(f"모르는 보조키예요: {m!r}")
    if main in WIN_NAMES:
        if not mods:
            return "{LWIN}"
        raise ValueError(f"Win 키는 맨 앞에 써 주세요: {combo!r}")
    if main in MODIFIERS:
        raise ValueError(f"보조키만 누를 수는 없어요: {combo!r}")
    if main in NAMED_KEYS:
        key = NAMED_KEYS[main]
    elif len(main) == 1 and main.isprintable():
        key = escape_send_keys(main)
    else:
        raise ValueError(f"모르는 키예요: {main!r}")
    if win:
        return "{LWIN down}" + prefix + key + "{LWIN up}"
    return prefix + key


# ───────────────────────── 좌표 ─────────────────────────
def shot_size(real_w: int, real_h: int, max_w: int = SHOT_MAX_W) -> tuple[int, int]:
    """실제 화면 크기 → 보내는 화면 사진 크기(가로 ≤ max_w, 비율 유지)."""
    if real_w <= max_w:
        return int(real_w), int(real_h)
    return int(max_w), max(1, round(real_h * max_w / real_w))


def scale_point(x: float, y: float, shot_w: int, shot_h: int, real_w: int, real_h: int) -> tuple[int, int]:
    """화면 사진 좌표 → 실제 화면 좌표(화면 밖은 가장자리로)."""
    if shot_w <= 0 or shot_h <= 0:
        shot_w, shot_h = real_w, real_h
    rx = round(float(x) * real_w / shot_w)
    ry = round(float(y) * real_h / shot_h)
    return min(max(rx, 0), real_w - 1), min(max(ry, 0), real_h - 1)


def summarize_args(kind: str, args: dict, hide_text: bool = False) -> str:
    """기록용 한 줄. hide_text=True 면 입력 글자는 적지 않는다."""
    a = args or {}
    if kind == "type":
        if hide_text:
            return f"(글자 {len(str(a.get('text') or ''))}자, 차단되어 기록 안 함)"
        return repr(str(a.get("text") or "")[:200])
    if kind == "key":
        return str(a.get("keys") or "")
    if kind == "open":
        return str(a.get("target") or "")[:200]
    if kind == "drag":
        return f"({a.get('x')},{a.get('y')})→({a.get('x2')},{a.get('y2')})"
    if kind == "scroll":
        return f"({a.get('x')},{a.get('y')}) dy={a.get('dy')}"
    if kind == "click":
        extra = (" " + str(a.get("button"))) if a.get("button") not in (None, "", "left") else ""
        return f"({a.get('x')},{a.get('y')}){extra}{' 더블' if a.get('double') else ''}"
    if kind == "move":
        return f"({a.get('x')},{a.get('y')})"
    return ""


class Blocked(Exception):
    pass


# ───────────────────────── Windows 실제 동작 ─────────────────────────
class WindowsBackend:
    """실제 마우스·키보드·화면. 모든 Windows 모듈은 여기서만, 쓸 때 불러온다."""

    def foreground(self) -> tuple[str, str]:
        """(앞 창 제목, 프로그램 파일 이름)."""
        import win32gui
        import win32process

        hwnd = win32gui.GetForegroundWindow()
        title = win32gui.GetWindowText(hwnd) if hwnd else ""
        proc = ""
        try:
            import win32api
            import win32con

            _tid, pid = win32process.GetWindowThreadProcessId(hwnd)
            h = win32api.OpenProcess(win32con.PROCESS_QUERY_LIMITED_INFORMATION if hasattr(
                win32con, "PROCESS_QUERY_LIMITED_INFORMATION") else 0x1000, False, pid)
            try:
                proc = Path(win32process.GetModuleFileNameEx(h, 0)).name
            finally:
                win32api.CloseHandle(h)
        except Exception:
            pass
        return title, proc

    def focused_is_password(self) -> bool:
        try:
            from pywinauto.uia_defines import IUIA

            el = IUIA().iuia.GetFocusedElement()
            return bool(el and el.CurrentIsPassword)
        except Exception:
            return False

    def screen_size(self) -> tuple[int, int]:
        import ctypes

        u = ctypes.windll.user32
        return int(u.GetSystemMetrics(0)), int(u.GetSystemMetrics(1))

    def screenshot(self) -> tuple[bytes, int, int, int, int]:
        """주 모니터 사진 → (JPEG, 보낸 가로, 세로, 실제 가로, 세로)."""
        from PIL import Image, ImageGrab

        img = ImageGrab.grab().convert("RGB")  # 주 모니터만
        real_w, real_h = img.size
        w, h = shot_size(real_w, real_h)
        if (w, h) != (real_w, real_h):
            img = img.resize((w, h), Image.LANCZOS)
        quality = SHOT_QUALITY
        while True:
            buf = io.BytesIO()
            img.save(buf, "JPEG", quality=quality, optimize=True)
            data = buf.getvalue()
            if len(data) <= SHOT_MAX_BYTES or quality <= 30:
                return data, w, h, real_w, real_h
            quality -= 15

    def click(self, x: int, y: int, button: str = "left", double: bool = False) -> None:
        from pywinauto import mouse

        (mouse.double_click if double else mouse.click)(button=button, coords=(x, y))

    def move(self, x: int, y: int) -> None:
        from pywinauto import mouse

        mouse.move(coords=(x, y))

    def drag(self, x: int, y: int, x2: int, y2: int) -> None:
        from pywinauto import mouse

        mouse.press(button="left", coords=(x, y))
        time.sleep(0.1)
        steps = 8
        for i in range(1, steps + 1):
            mouse.move(coords=(x + (x2 - x) * i // steps, y + (y2 - y) * i // steps))
            time.sleep(0.02)
        mouse.release(button="left", coords=(x2, y2))

    def scroll(self, x: int, y: int, dy: int) -> None:
        from pywinauto import mouse

        mouse.scroll(coords=(x, y), wheel_dist=int(dy))

    def send_keys(self, keys: str) -> None:
        from pywinauto import keyboard

        keyboard.send_keys(keys, pause=0.02)

    def type_text(self, text: str) -> None:
        """클립보드에 넣고 Ctrl+V(한글도 그대로). 원래 클립보드 글자는 돌려놓는다. 안 되면 한 글자씩."""
        try:
            import win32clipboard
            import win32con

            prev = None
            win32clipboard.OpenClipboard()
            try:
                try:
                    if win32clipboard.IsClipboardFormatAvailable(win32con.CF_UNICODETEXT):
                        prev = win32clipboard.GetClipboardData(win32con.CF_UNICODETEXT)
                except Exception:
                    prev = None
                win32clipboard.EmptyClipboard()
                win32clipboard.SetClipboardData(win32con.CF_UNICODETEXT, text)
            finally:
                win32clipboard.CloseClipboard()
        except Exception:
            from pywinauto import keyboard

            keyboard.send_keys(escape_send_keys(text), with_spaces=True, with_tabs=True, with_newlines=True, pause=0.01)
            return
        self.send_keys("^v")
        time.sleep(0.3)  # 붙여넣기가 끝난 뒤에 돌려놓는다
        if prev is not None:
            try:
                win32clipboard.OpenClipboard()
                try:
                    win32clipboard.EmptyClipboard()
                    win32clipboard.SetClipboardData(win32con.CF_UNICODETEXT, prev)
                finally:
                    win32clipboard.CloseClipboard()
            except Exception:
                pass

    def open(self, target: str) -> None:
        os.startfile(target)  # type: ignore[attr-defined]  # Windows 전용


# ───────────────────────── 명령 실행 ─────────────────────────
class PcRemote:
    def __init__(self, api, backend=None, log: Callable[[str], None] = print,
                 events_path: Path | None = None, local_stop: Callable[[], bool] = lambda: False,
                 sleep: Callable[[float], None] = time.sleep, clock: Callable[[], float] = time.time,
                 extra_terms: str | None = None):
        self.api = api
        self.backend = backend if backend is not None else WindowsBackend()
        self.log = log
        self.events_path = events_path
        self.local_stop = local_stop
        self.sleep = sleep
        self.clock = clock
        self.terms = block_terms(extra_terms)
        self.last_cmd_at = 0.0
        self.last_shot: tuple[int, int] | None = None  # 마지막으로 보낸 사진 크기(좌표 기준)
        self.real_size: tuple[int, int] | None = None
        self.errors = 0

    # 빠른 확인을 할지
    def active(self, server_active: bool) -> bool:
        return bool(server_active) or (self.clock() - self.last_cmd_at) < ACTIVE_SECONDS

    # ── 막을지 판단 ──
    def check_block(self, kind: str, args: dict) -> str | None:
        """막아야 하면 한국어 이유, 아니면 None. screen 은 막지 않는다."""
        if kind not in INPUT_KINDS:
            return None
        try:
            title, proc = self.backend.foreground()
        except Exception:
            title, proc = "", ""
        for what, text in (("창", title), ("프로그램", proc)):
            hit = match_block(text, self.terms)
            if hit:
                return f"막힘: 은행·송금·코인·비밀번호 화면이라 조작하지 않았어요({what}에 '{hit}')"
        if kind == "open":
            hit = match_block(str(args.get("target") or ""), self.terms)
            if hit:
                return f"막힘: 은행·송금·코인·비밀번호 관련 대상이라 열지 않았어요('{hit}')"
        if kind in ("type", "key"):
            try:
                pw = self.backend.focused_is_password()
            except Exception:
                pw = False
            if pw:
                return "막힘: 비밀번호 입력칸이라 입력하지 않았어요"
        return None

    def _real_size(self) -> tuple[int, int]:
        if self.real_size is None:
            self.real_size = tuple(self.backend.screen_size())  # type: ignore[assignment]
        return self.real_size  # type: ignore[return-value]

    def _point(self, args: dict, xk: str = "x", yk: str = "y") -> tuple[int, int]:
        if args.get(xk) is None or args.get(yk) is None:
            raise ValueError("좌표(x, y)가 없어요")
        real_w, real_h = self._real_size()
        sw, sh = args.get("w"), args.get("h")
        if not (isinstance(sw, (int, float)) and isinstance(sh, (int, float)) and sw > 0 and sh > 0):
            sw, sh = self.last_shot or shot_size(real_w, real_h)
        return scale_point(float(args[xk]), float(args[yk]), int(sw), int(sh), real_w, real_h)

    def execute(self, kind: str, args: dict) -> None:
        b = self.backend
        if kind == "click":
            button = str(args.get("button") or "left")
            if button not in ("left", "right", "middle"):
                raise ValueError(f"모르는 마우스 버튼: {button}")
            x, y = self._point(args)
            b.click(x, y, button, bool(args.get("double")))
        elif kind == "move":
            b.move(*self._point(args))
        elif kind == "drag":
            x, y = self._point(args)
            x2, y2 = self._point(args, "x2", "y2")
            b.drag(x, y, x2, y2)
        elif kind == "scroll":
            x, y = self._point(args)
            dy = int(args.get("dy") or 0)
            if dy:
                b.scroll(x, y, max(-50, min(50, dy)))
        elif kind == "type":
            text = str(args.get("text") or "")
            if not text:
                raise ValueError("입력할 글자가 없어요")
            if len(text) > MAX_TEXT:
                raise ValueError(f"글자가 너무 길어요({len(text)}자, 최대 {MAX_TEXT}자)")
            b.type_text(text)
        elif kind == "key":
            b.send_keys(parse_keys(str(args.get("keys") or "")))
        elif kind == "open":
            target = str(args.get("target") or "").strip()
            if not target or len(target) > 500:
                raise ValueError("열 대상이 없거나 너무 길어요")
            b.open(target)
        elif kind == "screen":
            pass
        else:
            raise ValueError(f"모르는 명령: {kind}")

    def _shot(self) -> dict:
        try:
            data, w, h, real_w, real_h = self.backend.screenshot()
        except Exception as exc:
            self.log(f"PC 원격: 화면 사진 실패: {type(exc).__name__}: {exc}")
            return {}
        self.last_shot = (int(w), int(h))
        self.real_size = (int(real_w), int(real_h))
        return {"screen_b64": base64.b64encode(data).decode("ascii"), "w": int(w), "h": int(h)}

    def _title(self) -> str:
        try:
            return str(self.backend.foreground()[0] or "")[:300]
        except Exception:
            return ""

    def _report(self, cmd_id: int, status: str, note: str = "", window_title: str = "", shot: dict | None = None) -> dict:
        payload = {"id": cmd_id, "status": status, "note": note[:500], "window_title": window_title[:300]}
        shot = shot or {}
        payload.update({"screen_b64": shot.get("screen_b64"), "w": shot.get("w", 0), "h": shot.get("h", 0)})
        for attempt in (1, 2):
            try:
                self.api.pc_report(**payload)
                break
            except Exception as exc:
                if attempt == 2:
                    self.log(f"PC 원격: 결과를 알리지 못함(#{cmd_id}): {type(exc).__name__}: {str(exc)[:150]}")
                else:
                    self.sleep(1)
        return payload

    def _event(self, cmd_id: int, kind: str, args: dict, status: str, note: str, title: str, requested_by: str = "") -> None:
        hide = status == "blocked"
        summary = summarize_args(kind, args, hide_text=hide)
        line = f"PC 원격 #{cmd_id} {kind} {summary if kind != 'type' or hide else '(글자 %d자)' % len(str(args.get('text') or ''))} → {status}"
        if note:
            line += f" ({note})"
        self.log(line[:400])  # agent.log 에는 입력 글자를 적지 않는다
        if not self.events_path:
            return
        level = "warn" if status in ("blocked", "failed") else "info"
        ev = {"at": dt.datetime.now().astimezone().isoformat(timespec="seconds"), "kind": "pc", "level": level,
              "message": f"PC 원격 #{cmd_id} {kind} {summary} → {status}" + (f" ({note})" if note else ""),
              "data": {"id": cmd_id, "cmd": kind, "args_summary": summary, "status": status, "note": note,
                       "window_title": title, "requested_by": requested_by}}
        try:
            self.events_path.parent.mkdir(parents=True, exist_ok=True)
            with self.events_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(ev, ensure_ascii=False) + "\n")
        except OSError:
            pass

    def run_one(self, cmd: dict, pulled_at: float | None = None) -> dict:
        """명령 하나: 확인 → 실행 → 사진 → 알림. 반환: 보낸 결과(payload)."""
        cmd_id = int(cmd.get("id") or 0)
        kind = str(cmd.get("kind") or "")
        args = cmd.get("args") or {}
        if isinstance(args, str):
            try:
                args = json.loads(args) or {}
            except ValueError:
                args = {}
        by = str(cmd.get("requested_by") or "")
        self.last_cmd_at = self.clock()
        if kind not in KINDS:
            note = f"모르는 명령이에요: {kind[:20]}"
            self._event(cmd_id, kind, {}, "failed", note, "")
            return self._report(cmd_id, "failed", note)
        if kind in INPUT_KINDS and pulled_at is not None and self.clock() - pulled_at > STALE_SECONDS:
            note = "받은 지 오래된 명령이라 실행하지 않았어요"
            self._event(cmd_id, kind, args, "failed", note, "")
            return self._report(cmd_id, "failed", note)
        reason = self.check_block(kind, args)
        if reason:
            title = self._title()
            self._event(cmd_id, kind, args, "blocked", reason, title, by)
            return self._report(cmd_id, "blocked", reason, title)  # 막힌 화면은 사진도 보내지 않는다
        try:
            self.execute(kind, args)
        except Exception as exc:
            note = f"실패: {str(exc)[:300]}" if isinstance(exc, ValueError) else f"실패: {type(exc).__name__}: {str(exc)[:250]}"
            title = self._title()
            self._event(cmd_id, kind, args, "failed", note, title, by)
            return self._report(cmd_id, "failed", note, title, self._shot())
        if kind != "screen":
            self.sleep(AFTER_ACTION_WAIT)
        shot = self._shot()
        title = self._title()
        note = "" if shot else "화면 사진을 찍지 못했어요"
        self._event(cmd_id, kind, args, "done", note, title, by)
        return self._report(cmd_id, "done", note, title, shot)

    def run_batch(self, cmds: list[dict], stop_check: Callable[[], dict | None] | None = None,
                  pulled_at: float | None = None) -> list[dict]:
        """받은 명령들을 차례로. 두 번째부터는 실행 전에 중지 여부를 다시 확인한다.

        stop_check() → None(확인 못 함) 또는 pc_pull 응답(dict). 응답에 새 명령이 있으면 뒤에 이어 실행한다.
        중지되면 남은 명령은 실행하지 않는다(사이트가 이미 '중지됨'으로 바꿔 둠).
        """
        queue = list(cmds)
        pulled_at = self.clock() if pulled_at is None else pulled_at
        times = [pulled_at] * len(queue)
        out: list[dict] = []
        first = True
        while queue:
            if self.local_stop():
                for c in queue:
                    note = "PC 에서 ESC 로 중지했어요"
                    self._event(int(c.get("id") or 0), str(c.get("kind") or ""), c.get("args") or {}, "failed", note, "")
                    out.append(self._report(int(c.get("id") or 0), "failed", note))
                self.log("PC 원격: ESC 로 중지 - 남은 명령을 실행하지 않습니다.")
                break
            if not first and stop_check is not None:
                d = stop_check()
                if d is not None:
                    if d.get("stop") or not d.get("enabled", True):
                        self.log(f"PC 원격: 사이트에서 중지 - 남은 {len(queue)}개는 실행하지 않습니다.")
                        break
                    new = list(d.get("cmds") or [])
                    queue += new
                    times += [self.clock()] * len(new)
            first = False
            cmd = queue.pop(0)
            t = times.pop(0)
            out.append(self.run_one(cmd, pulled_at=t))
        return out

    def poll_once(self) -> int:
        """pc_pull 한 번 → 받은 명령 실행. 반환: 처리한 개수."""
        d = self.api.pc_pull()
        if d.get("stop") or not d.get("enabled", True):
            return 0
        cmds = list(d.get("cmds") or [])
        if not cmds:
            return 0

        def stop_check() -> dict | None:
            try:
                return self.api.pc_pull()
            except Exception:
                return None

        return len(self.run_batch(cmds, stop_check=stop_check, pulled_at=self.clock()))

    def step(self, server_active: bool) -> bool:
        """빠른 확인 루프의 한 바퀴. 반환: 지금 활성(빠르게 도는 중)인지. 예외를 밖으로 내지 않는다."""
        if not self.active(server_active):
            return False
        try:
            self.poll_once()
            self.errors = 0
        except Exception as exc:
            self.errors += 1
            if self.errors in (1, 5) or self.errors % 100 == 0:
                self.log(f"PC 원격 확인 오류(계속 다시 시도): {type(exc).__name__}: {str(exc)[:200]}")
        return True


def start_thread(pc: PcRemote, server_active: Callable[[], bool], log: Callable[[str], None] = print) -> threading.Thread:
    """빠른 확인 스레드(데몬). server_active(): 마지막 pull 응답의 pc_active."""

    def run() -> None:
        while True:
            try:
                try:
                    flag = bool(server_active())
                except Exception:
                    flag = False
                active = pc.step(flag)
                time.sleep(FAST_POLL_SECONDS if active else IDLE_SLEEP_SECONDS)
            except Exception as exc:  # 도우미가 멈추지 않게
                try:
                    log(f"PC 원격 스레드 오류(무시하고 계속): {type(exc).__name__}: {exc}")
                except Exception:
                    pass
                time.sleep(5)

    t = threading.Thread(target=run, name="pc-remote", daemon=True)
    t.start()
    return t
