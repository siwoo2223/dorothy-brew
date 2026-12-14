"""PC 원격 조작: 도로시 앱에서 사장님이 [실행]을 누른 명령만 이 PC 에서 실행한다.

2026-12-07 - "폰에서 사무실 PC 를 원격으로 조작하고, 한 일은 모두 기록" 요청(#195 의 안전 규칙 그대로).
사이트(backend/api/kakao_agent.php)의 pc_pull 로 명령을 받아
  1) 중지 확인 → 2) 막을 화면인지 확인(은행·송금·코인·비밀번호·OTP) → 3) 실행 → 4) 0.6초 뒤 화면 사진 → 5) pc_report.
- 막힌 명령은 절대 실행하지 않고 `blocked`(이유는 한국어)로 알린다. 막힌 입력 글자는 어디에도 적지 않는다.
- 중지(사이트 pc_remote_stop / ESC)가 오면 남은 명령도 모두 멈춘다.
- 좌표는 마지막으로 보낸 화면 사진(가로 ≤ 1600) 기준 → 실제 모니터 좌표로 바꾼다.

2026-12-14 - "듀얼모니터인데 한대만 확인이 되고 실시간으로 확인이 불가능" 요청.
- 모니터 고르기: 명령 args 의 monitor = 1, 2, …(1 = 주 모니터) 또는 0(모든 모니터를 이어 붙인 전체 화면).
  screen 에 monitor 가 없으면 주 모니터(옛 앱 그대로). 입력 명령에 monitor 가 없으면 마지막 화면 사진의 모니터.
  사진 좌표 → 그 모니터 안 좌표(배율) → 모니터 시작점(왼쪽 모니터면 x 가 음수)을 더해 가상 데스크톱 좌표.
- 사진마다 모니터 목록을 note 에 짧게 붙인다: "[모니터 1/2: 1920x1080, 2560x1440]"(서버 칸을 새로 만들지 않으려고).
- 실시간 보기: screen 의 live=true 면 작고 가벼운 사진(가로 ≤ 960, 품질 50), 그동안은 0.7초마다 확인.
- DPI: 이 스레드를 '모니터별 DPI 인식(V2)'으로 두고 모니터 사각형·캡처·마우스를 모두 실제 픽셀로 다룬다.
  (Pillow 캡처도 모니터별 인식으로 찍는다. 모니터마다 배율이 달라도 실제 픽셀끼리라 어긋나지 않는다.)
- 마우스는 pywinauto 대신 SetCursorPos + mouse_event(가상 데스크톱 기준)로: pywinauto 의 왼쪽 클릭·옮기기는
  주 모니터 크기로 좌표를 바꿔 보내서 다른 모니터를 누르면 주 모니터 가장자리가 눌렸다.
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
LIVE_SHOT_MAX_W = 960  # 실시간 보기: 작게·가볍게
LIVE_SHOT_QUALITY = 50
LIVE_POLL_SECONDS = 0.7  # 실시간 보기 중에는 더 자주 확인
LIVE_WINDOW_SECONDS = 8  # 마지막 실시간 사진 뒤 이만큼은 빠르게
MAX_MONITORS = 16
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


Rect = tuple[int, int, int, int]  # (왼, 위, 오른, 아래) 가상 데스크톱 실제 픽셀, 오른·아래는 포함 안 함


def order_monitors(raw) -> list[Rect]:
    """[(왼, 위, 오른, 아래, 주 모니터?)] → 번호 순서: 주 모니터가 1번, 나머지는 왼쪽→오른쪽, 위→아래."""
    mons = []
    for m in raw or []:
        l, t, r, b = (int(v) for v in m[:4])
        if r > l and b > t:
            mons.append(((l, t, r, b), bool(m[4]) if len(m) > 4 else False))
    if not mons:
        return []
    prim = [r for r, p in mons if p][:1] or [min((r for r, _ in mons), key=lambda r: (r[0] != 0 or r[1] != 0, r[0], r[1]))]
    rest = sorted((r for r, _ in mons if r != prim[0]), key=lambda r: (r[0], r[1]))
    return (prim + rest)[:MAX_MONITORS]


def virtual_rect(mons: list[Rect]) -> Rect:
    """모든 모니터를 담는 사각형(가상 데스크톱)."""
    return min(m[0] for m in mons), min(m[1] for m in mons), max(m[2] for m in mons), max(m[3] for m in mons)


def parse_monitor(v) -> int | None:
    """args 의 monitor → 0(전체)·1·2…, 없거나 이상하면 None."""
    if v is None or isinstance(v, bool):
        return None
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    if n != n or n != int(n) or not 0 <= n <= MAX_MONITORS:
        return None
    return int(n)


def pick_monitor(mons: list[Rect], n: int) -> tuple[Rect, int]:
    """번호 → (사각형, 실제로 쓴 번호). 0 = 전체(가상 데스크톱). 없는 번호면 주 모니터(1)."""
    if n == 0:
        return virtual_rect(mons), 0
    if 1 <= n <= len(mons):
        return mons[n - 1], n
    return mons[0], 1


def to_desktop(x: int, y: int, rect: Rect) -> tuple[int, int]:
    """모니터 안 좌표 → 가상 데스크톱 좌표(모니터 시작점을 더함, 왼쪽 모니터면 음수일 수 있음)."""
    return rect[0] + int(x), rect[1] + int(y)


def monitor_tag(mons: list[Rect], used: int) -> str:
    """사진과 함께 앱에 알리는 모니터 목록: '[모니터 2/2: 1920x1080, 2560x1440]' (0 이면 '전체')."""
    if len(mons) <= 1:
        return ""  # 모니터 하나면 붙이지 않는다(옛 앱 화면 그대로)
    sizes = ", ".join(f"{r[2] - r[0]}x{r[3] - r[1]}" for r in mons)
    return f"[모니터 {'전체' if used == 0 else used}/{len(mons)}: {sizes}]"


def abs_input_coords(x: int, y: int, virt: Rect) -> tuple[int, int]:
    """가상 데스크톱 좌표 → mouse_event(MOVE|ABSOLUTE|VIRTUALDESK)의 0~65535 값(픽셀 한가운데)."""
    vw, vh = max(1, virt[2] - virt[0]), max(1, virt[3] - virt[1])
    nx = round((int(x) - virt[0] + 0.5) * 65536 / vw)
    ny = round((int(y) - virt[1] + 0.5) * 65536 / vh)
    return min(max(nx, 0), 65535), min(max(ny, 0), 65535)


def is_live(args: dict) -> bool:
    v = (args or {}).get("live")
    return v is True or v == 1 or str(v).strip().casefold() in ("1", "true")


def summarize_args(kind: str, args: dict, hide_text: bool = False) -> str:
    """기록용 한 줄. hide_text=True 면 입력 글자는 적지 않는다."""
    a = args or {}
    mon = parse_monitor(a.get("monitor"))
    where = "" if mon is None else (" 전체 화면" if mon == 0 else f" 모니터 {mon}")
    if kind == "screen":
        return (where.strip() + (" 실시간" if is_live(a) else "")).strip()
    if kind in ("click", "move", "drag", "scroll"):
        return _summarize_xy(kind, a) + where
    if kind == "type":
        if hide_text:
            return f"(글자 {len(str(a.get('text') or ''))}자, 차단되어 기록 안 함)"
        return repr(str(a.get("text") or "")[:200])
    if kind == "key":
        return str(a.get("keys") or "")
    if kind == "open":
        return str(a.get("target") or "")[:200]
    return ""


def _summarize_xy(kind: str, a: dict) -> str:
    if kind == "drag":
        return f"({a.get('x')},{a.get('y')})→({a.get('x2')},{a.get('y2')})"
    if kind == "scroll":
        return f"({a.get('x')},{a.get('y')}) dy={a.get('dy')}"
    if kind == "click":
        extra = (" " + str(a.get("button"))) if a.get("button") not in (None, "", "left") else ""
        return f"({a.get('x')},{a.get('y')}){extra}{' 더블' if a.get('double') else ''}"
    return f"({a.get('x')},{a.get('y')})"


class Blocked(Exception):
    pass


# ───────────────────────── Windows 실제 동작 ─────────────────────────
class WindowsBackend:
    """실제 마우스·키보드·화면. 모든 Windows 모듈은 여기서만, 쓸 때 불러온다."""

    def foreground(self) -> tuple[str, str]:
        """(앞 창 제목, 프로그램 파일 이름)."""
        import win32gui

        return self._window_info(win32gui.GetForegroundWindow())

    def window_at(self, x: int, y: int) -> tuple[str, str]:
        """그 자리(가상 데스크톱 좌표)에 있는 창의 (제목, 프로그램 파일 이름) — 앞 창이 아니어도."""
        import win32gui

        self._dpi()
        hwnd = win32gui.WindowFromPoint((int(x), int(y)))
        root = win32gui.GetAncestor(hwnd, 2) if hwnd else 0  # GA_ROOT
        return self._window_info(root or hwnd)

    @staticmethod
    def _window_info(hwnd) -> tuple[str, str]:
        import win32gui
        import win32process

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

    @staticmethod
    def _dpi() -> None:
        """이 스레드를 모니터별 DPI 인식(V2, 안 되면 V1)으로: 모니터 사각형·캡처·마우스가 모두 실제 픽셀이 되게."""
        import ctypes

        try:
            u = ctypes.windll.user32
            u.SetThreadDpiAwarenessContext.restype = ctypes.c_void_p
            u.SetThreadDpiAwarenessContext.argtypes = [ctypes.c_void_p]
            if not u.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4)):  # PER_MONITOR_AWARE_V2
                u.SetThreadDpiAwarenessContext(ctypes.c_void_p(-3))  # PER_MONITOR_AWARE
        except Exception:
            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(2)
            except Exception:
                pass

    @staticmethod
    def _metric(i: int) -> int:
        import ctypes

        return int(ctypes.windll.user32.GetSystemMetrics(i))

    def screen_size(self) -> tuple[int, int]:
        self._dpi()
        return self._metric(0), self._metric(1)

    def monitors(self) -> list[tuple[int, int, int, int, bool]]:
        """모든 모니터 [(왼, 위, 오른, 아래, 주 모니터?)] — 가상 데스크톱 실제 픽셀."""
        import win32api

        self._dpi()
        out = []
        for hmon, _hdc, _rect in win32api.EnumDisplayMonitors(None, None):
            info = win32api.GetMonitorInfo(hmon)
            l, t, r, b = info["Monitor"]
            out.append((int(l), int(t), int(r), int(b), bool(int(info.get("Flags", 0)) & 1)))  # MONITORINFOF_PRIMARY
        return out

    def screenshot(self, bbox: tuple[int, int, int, int] | None = None, max_w: int = SHOT_MAX_W,
                   quality: int = SHOT_QUALITY) -> tuple[bytes, int, int, int, int]:
        """bbox(가상 데스크톱 좌표) 사진, 없으면 주 모니터 → (JPEG, 보낸 가로, 세로, 실제 가로, 세로)."""
        from PIL import Image, ImageGrab

        self._dpi()
        img = (ImageGrab.grab(bbox=tuple(bbox), all_screens=True) if bbox else ImageGrab.grab()).convert("RGB")
        real_w, real_h = img.size
        w, h = shot_size(real_w, real_h, max_w)
        if (w, h) != (real_w, real_h):
            img = img.resize((w, h), Image.LANCZOS)
        while True:
            buf = io.BytesIO()
            img.save(buf, "JPEG", quality=quality, optimize=True)
            data = buf.getvalue()
            if len(data) <= SHOT_MAX_BYTES or quality <= 30:
                return data, w, h, real_w, real_h
            quality -= 15

    # 마우스: 가상 데스크톱 좌표 그대로(다른 모니터·음수 좌표도). pywinauto.mouse 는 주 모니터 크기로 바꿔 보내서 쓰지 않는다.
    _MOVE, _ABSOLUTE, _VIRTUALDESK, _WHEEL = 0x0001, 0x8000, 0x4000, 0x0800
    _BUTTONS = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}

    def _move_to(self, x: int, y: int) -> None:
        import win32api

        self._dpi()
        vl, vt = self._metric(76), self._metric(77)  # SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN
        virt = (vl, vt, vl + self._metric(78), vt + self._metric(79))  # SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN
        nx, ny = abs_input_coords(x, y, virt)
        win32api.mouse_event(self._MOVE | self._ABSOLUTE | self._VIRTUALDESK, nx, ny, 0, 0)
        win32api.SetCursorPos((int(x), int(y)))  # 반올림 차이까지 정확히

    def _button(self, button: str) -> tuple[int, int]:
        if self._metric(23) and button in ("left", "right"):  # SM_SWAPBUTTON: 왼손 설정이어도 '왼쪽 클릭'은 왼쪽 클릭
            button = "right" if button == "left" else "left"
        return self._BUTTONS[button]

    def click(self, x: int, y: int, button: str = "left", double: bool = False) -> None:
        import win32api

        self._move_to(x, y)
        time.sleep(0.05)
        down, up = self._button(button)
        for i in range(2 if double else 1):
            if i:
                time.sleep(0.05)
            win32api.mouse_event(down, 0, 0, 0, 0)
            win32api.mouse_event(up, 0, 0, 0, 0)

    def move(self, x: int, y: int) -> None:
        self._move_to(x, y)

    def drag(self, x: int, y: int, x2: int, y2: int) -> None:
        import win32api

        down, up = self._button("left")
        self._move_to(x, y)
        time.sleep(0.05)
        win32api.mouse_event(down, 0, 0, 0, 0)
        try:
            time.sleep(0.1)
            steps = 8
            for i in range(1, steps + 1):
                self._move_to(x + (x2 - x) * i // steps, y + (y2 - y) * i // steps)
                time.sleep(0.02)
        finally:
            win32api.mouse_event(up, 0, 0, 0, 0)

    def scroll(self, x: int, y: int, dy: int) -> None:
        import win32api

        self._move_to(x, y)
        time.sleep(0.05)
        win32api.mouse_event(self._WHEEL, 0, 0, int(dy) * 120, 0)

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
        self.last_monitor = 1  # 마지막 사진의 모니터(0 = 전체). 입력에 monitor 가 없으면 이 모니터 기준
        self.cur_monitor = 1  # 지금 실행 중인 명령의 모니터
        self.last_live_at = 0.0
        self.errors = 0

    # 빠른 확인을 할지
    def active(self, server_active: bool) -> bool:
        return bool(server_active) or (self.clock() - self.last_cmd_at) < ACTIVE_SECONDS

    def poll_delay(self, active: bool) -> float:
        """다음 확인까지 쉴 초: 실시간 보기 중 0.7초, 원격 조작 중 2초, 아니면 2초(사이트에 묻지 않음)."""
        if active and self.clock() - self.last_live_at < LIVE_WINDOW_SECONDS:
            return LIVE_POLL_SECONDS
        return FAST_POLL_SECONDS if active else IDLE_SLEEP_SECONDS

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
        # 모니터가 여럿이면 누를 자리의 창이 앞 창이 아닐 수 있다: 그 자리 창도 본다.
        if kind in ("click", "move", "drag", "scroll") and callable(getattr(self.backend, "window_at", None)):
            keys = (("x", "y"), ("x2", "y2")) if kind == "drag" else (("x", "y"),)
            for xk, yk in keys:
                try:
                    wt, wp = self.backend.window_at(*self._point(args, xk, yk))
                except Exception:
                    continue
                for what, text in (("창", wt), ("프로그램", wp)):
                    hit = match_block(text, self.terms)
                    if hit:
                        return f"막힘: 은행·송금·코인·비밀번호 화면이라 조작하지 않았어요(누를 자리 {what}에 '{hit}')"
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

    def _monitors(self) -> list[Rect]:
        """모니터 목록(1번 = 주 모니터). 못 읽으면 주 모니터 하나(0, 0 에서 시작)."""
        try:
            fn = getattr(self.backend, "monitors", None)
            mons = order_monitors(fn()) if callable(fn) else []
        except Exception as exc:
            self.log(f"PC 원격: 모니터 목록을 못 읽음(주 모니터만): {type(exc).__name__}: {exc}")
            mons = []
        if not mons:
            w, h = self.backend.screen_size()
            mons = [(0, 0, int(w), int(h))]
        return mons

    def _point(self, args: dict, xk: str = "x", yk: str = "y") -> tuple[int, int]:
        """사진 좌표 → 가상 데스크톱 좌표. 기준 사진 크기: args 의 w·h → 같은 모니터의 마지막 사진 → 계산한 크기."""
        if args.get(xk) is None or args.get(yk) is None:
            raise ValueError("좌표(x, y)가 없어요")
        rect, used = pick_monitor(self._monitors(), self.cur_monitor)
        if used != self.cur_monitor:
            raise ValueError(f"모니터 {self.cur_monitor}이(가) 없어요. 화면을 새로고침해 주세요")
        real_w, real_h = rect[2] - rect[0], rect[3] - rect[1]
        sw, sh = args.get("w"), args.get("h")
        if not (isinstance(sw, (int, float)) and not isinstance(sw, bool) and isinstance(sh, (int, float))
                and not isinstance(sh, bool) and sw > 0 and sh > 0):
            if self.last_shot and self.last_monitor == used:
                sw, sh = self.last_shot
            else:
                sw, sh = shot_size(real_w, real_h)
        x, y = scale_point(float(args[xk]), float(args[yk]), int(sw), int(sh), real_w, real_h)
        return to_desktop(x, y, rect)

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

    def _shot(self, monitor: int | None = None, live: bool = False) -> dict:
        """monitor(없으면 마지막 사진의 모니터) 사진. 반환 note = 모니터 목록 표시(+ 없는 번호였으면 알림)."""
        want = self.last_monitor if monitor is None else monitor
        try:
            mons = self._monitors()
            rect, used = pick_monitor(mons, want)
            max_w, quality = (LIVE_SHOT_MAX_W, LIVE_SHOT_QUALITY) if live else (SHOT_MAX_W, SHOT_QUALITY)
            data, w, h, real_w, real_h = self.backend.screenshot(bbox=rect, max_w=max_w, quality=quality)
        except Exception as exc:
            self.log(f"PC 원격: 화면 사진 실패: {type(exc).__name__}: {exc}")
            return {}
        self.last_shot = (int(w), int(h))
        self.real_size = (int(real_w), int(real_h))
        self.last_monitor = used
        if live:
            self.last_live_at = self.clock()
        note = monitor_tag(mons, used)
        if used != want:
            note = (f"모니터 {want}이(가) 없어서 1번을 보여 드려요 " + note).strip()
        return {"screen_b64": base64.b64encode(data).decode("ascii"), "w": int(w), "h": int(h), "note": note}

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
        mon = parse_monitor(args.get("monitor"))
        if mon is None:
            mon = 1 if kind == "screen" else self.last_monitor  # 옛 앱: screen = 주 모니터, 입력 = 마지막 사진의 모니터
        self.cur_monitor = mon
        live = kind == "screen" and is_live(args)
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
        shot = self._shot(mon, live)
        title = self._title()
        note = shot.get("note", "") if shot else "화면 사진을 찍지 못했어요"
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
                time.sleep(pc.poll_delay(active))
            except Exception as exc:  # 도우미가 멈추지 않게
                try:
                    log(f"PC 원격 스레드 오류(무시하고 계속): {type(exc).__name__}: {exc}")
                except Exception:
                    pass
                time.sleep(5)

    t = threading.Thread(target=run, name="pc-remote", daemon=True)
    t.start()
    return t
