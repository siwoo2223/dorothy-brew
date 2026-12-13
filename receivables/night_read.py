"""밤에 한 번, 어제 대화가 있었던 카톡·바이버 방을 모두 열어 대화 전체를 Leo-Brain 에 남긴다.

2026-12-06 요청 - "모든창을 봐줘야 하는거야" / "바이버는 더 넓게 봐줘" / 고른 방식: "밤에 한 번 전체 열기":
낮에 3분마다 하는 수신(kakao_inbox)은 채팅 목록의 미리보기 한 줄만 보고, 이미 읽은 방·우리가 보낸 말은 못 본다.
그래서 PC 를 안 쓰는 새벽에 한 번,
  - 카톡: 채팅 목록에서 '어제'(또는 오늘 시간)가 붙은 방을 차례로 열어 '대화 내용 저장'(Ctrl+S)으로 txt 를 받고,
          그 안에서 어제 날짜 부분만 잘라 Leo-Brain raw/카카오톡/_대화/YYYY-MM-DD.md 에 방별로 붙인다.
  - 바이버: 내보내기 기능이 없어서, 방을 열고 대화창을 위로 넘기며 글자 인식(OCR)으로 읽어
          raw/바이버/_대화/YYYY-MM-DD.md 에 남긴다(글자 인식이라 틀린 글자가 있을 수 있음).
방을 열면 그 방의 안 읽음 숫자가 사라지고 상대 화면의 '1'도 지워진다(Leo 가 이 방식으로 정함, 2026-12-06).

- 시각: .env KF_NIGHT_READ_AT ~ KF_NIGHT_READ_END (기본 00:00~06:00, 이 PC 시계 기준 - 2026-12-10 Leo "새벽 12~6시에는
  컴퓨터를 안 쓴다"). 그 사이 PC 를 안 쓰는 때를 기다린다. KF_NIGHT_READ=0 이면 끔.

전체 방 백업(2026-12-10 Leo "거래처방 전체, 600명 이상 단톡방은 광고방이라 필요 없고, 나머지 대화내용 전부 기억"):
  어제 방 읽기가 끝나고 시간이 남으면 채팅 목록의 모든 방을 위에서부터 열어 '대화 내용 저장' txt 전체를
  raw/카카오톡/_전체/<방>.txt 로 남긴다. 광고방(is_ad_room)은 열지 않는다. 한 방씩 logs/night_backfill.json 에
  기억해서 06:00 이나 PC 사용으로 멈추면 다음 밤에 이어서 하고, 목록 끝까지 가면 끝(finished)으로 둔다.
  KF_NIGHT_BACKFILL=0 이면 끔.

서랍 파일 받기(2026-12-10, receivables/drawer_files.py): 어제 방 읽기 다음, 전체 방 백업 전에 한 밤에 한 번.
  Leo 가 Ctrl+J 로 열어 둔 '채팅방 서랍' 창에서 방마다 유효기간이 남은 안 받은 파일을 받는다. KF_NIGHT_DRAWER=0 이면 끔.
- PC 를 쓰기 시작하면(마우스·키보드) 바로 멈추고, 다음에 이어서 한다(이미 저장한 방은 다시 적지 않음).
- 카톡 첫 방에서 저장 창이 안 뜨면(Ctrl+S 가 안 먹는 버전) 방을 더 열지 않고 멈춘다(괜히 읽음 처리만 되지 않게).
- 바로 해 보기: 전체읽기.bat (또는 python agent.py --night-read-now [YYYY-MM-DD])

순수 함수(day_section, recent_label, separator_date, merge_pages, viber_day_lines)는 tests/test_night_read.py.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import TYPE_CHECKING, Callable

from .kakao_inbox import is_folder_row  # 조용한 채팅방 폴더 줄(Leo 2026-12-11: 필요 없음)

if TYPE_CHECKING:
    from .kakao_inbox import ChatRow

ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT / "logs" / "night_read.json"
TMP_DIR = ROOT / "logs" / "night_tmp"
BRAIN_RAW = Path(r"G:\내 드라이브\LEO\Leo-Brain\raw")
MAX_LIST_PAGES = 40
MAX_VIBER_PAGES = 25
BACKFILL_FILE = ROOT / "logs" / "night_backfill.json"
MAX_BACKFILL_PAGES = 300  # 방 300~400개를 끝까지 내려갈 만큼
AD_ROOM_MEMBERS = int(os.getenv("KF_AD_ROOM_MEMBERS", "600") or 600)


# ───────────────────────── 순수 함수 ─────────────────────────
DAY_HEAD_RE = re.compile(r"^-+\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*\S*\s*-+\s*$")
CLOCK_RE = re.compile(r"^((오전|오후)\s*)?\d{1,2}\s*[:;.]\s*\d{2}(\s*(AM|PM|am|pm))?$")


def day_section(text: str, day: dt.date) -> list[str]:
    """카톡 '대화 내용 저장' txt 에서 그 날짜 줄('--- 2026년 12월 5일 토요일 ---' 아래)만."""
    out: list[str] = []
    inside = False
    for line in text.splitlines():
        m = DAY_HEAD_RE.match(line.strip())
        if m:
            inside = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3))) == day
            continue
        if inside:
            out.append(line.rstrip())
    while out and not out[-1].strip():
        out.pop()
    return out


def recent_label(label: str) -> bool:
    """채팅 목록의 시간 글자가 '오늘(시각만)' 또는 '어제'인지 - 어제 대화가 있었을 수 있는 방."""
    t = re.sub(r"\s+", " ", (label or "").strip())
    return bool(CLOCK_RE.match(t)) or t in ("어제", "Yesterday", "yesterday", "오늘", "Today")


MONTHS = {m: i + 1 for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}


def separator_date(text: str, today: dt.date) -> dt.date | None:
    """바이버 대화창의 날짜 구분 글자 → 날짜. 날짜 구분이 아니면 None."""
    t = re.sub(r"\s+", " ", text.strip()).strip("-— ")
    low = t.lower()
    if low in ("today", "오늘"):
        return today
    if low in ("yesterday", "어제"):
        return today - dt.timedelta(days=1)
    m = re.fullmatch(r"(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*\(?[월화수목금토일](?:요일)?\)?)?", t)
    if m:
        y = int(m.group(1)) if m.group(1) else today.year
        d = dt.date(y, int(m.group(2)), int(m.group(3)))
        return d if m.group(1) or d <= today else dt.date(y - 1, d.month, d.day)
    m = re.fullmatch(r"(?:[A-Za-z]+,\s*)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?", t)
    if m and m.group(1)[:3].lower() in MONTHS:
        y = int(m.group(3)) if m.group(3) else today.year
        d = dt.date(y, MONTHS[m.group(1)[:3].lower()], int(m.group(2)))
        return d if m.group(3) or d <= today else dt.date(y - 1, d.month, d.day)
    m = re.fullmatch(r"(?:[A-Za-z]+,\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\.?(?:\s+(\d{4}))?", t)
    if m and m.group(2)[:3].lower() in MONTHS:
        y = int(m.group(3)) if m.group(3) else today.year
        return dt.date(y, MONTHS[m.group(2)[:3].lower()], int(m.group(1)))
    m = re.fullmatch(r"(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\.?", t)
    if m:
        return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    return None


def merge_pages(pages: list[list[str]], min_overlap: int = 2) -> list[str]:
    """위에서 아래 순서의 화면들(겹치는 줄 있음)을 한 줄 목록으로. 겹친 부분은 한 번만."""
    out: list[str] = []
    for page in pages:
        if not out:
            out = list(page)
            continue
        best = 0
        for k in range(min(len(out), len(page)), min_overlap - 1, -1):
            if [_k(x) for x in out[-k:]] == [_k(x) for x in page[:k]]:
                best = k
                break
        out.extend(page[best:])
    return out


def _k(s: str) -> str:
    return re.sub(r"\s+", "", s)


def viber_day_lines(lines: list[str], day: dt.date, today: dt.date) -> list[str]:
    """합친 대화 줄에서 그 날짜 구분 아래부터 다음 날짜 구분 전까지."""
    out: list[str] = []
    inside = False
    for ln in lines:
        d = separator_date(ln, today)
        if d is not None:
            inside = d == day
            continue
        if inside:
            out.append(ln)
    return out


def past_recent(rows, page: int) -> bool:
    """목록을 더 내려볼 필요가 없는지: 둘째 쪽부터, 화면 맨 아래 방이 어제보다 예전이면 끝.
    (첫 쪽은 맨 위 고정 방이 예전 날짜일 수 있어서 한 쪽 더 본다)"""
    timed = [r for r in rows if r.time_label]
    return bool(timed) and not recent_label(timed[-1].time_label) and page > 0


def is_ad_room(row: ChatRow) -> bool:
    """전체 방 백업에서 열지 않을 광고방인지. row.members 는 방 이름 옆 인원수(1:1 방이나 못 읽으면 0)."""
    # Leo 2026-12-10: 600명 이상 단톡방은 광고방. 거래처 방('KF -' 로 시작)은 인원수를 잘못 읽어도 항상 연다
    # (거래처 대화를 놓치는 것이 광고방 하나를 더 여는 것보다 훨씬 나쁘다).
    if re.match(r"^\s*KF\s*[-–]", row.room or ""):
        return False
    return row.members >= AD_ROOM_MEMBERS


def save_full(folder: Path, title: str, text: str, today: dt.date) -> Path:
    """방 하나의 대화 전체 txt 를 raw/카카오톡/_전체/<방>.txt 로. 이미 있으면 덮어쓰지 않고 날짜를 붙인다(raw 는 고치지 않음)."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{safe_title(title)}.txt"
    if path.exists():
        path = folder / f"{safe_title(title)} {today.isoformat()}.txt"
    path.write_text(text, encoding="utf-8")
    return path


def safe_title(title: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title).strip()[:80] or "방"


# ───────────────────────── 상태 ─────────────────────────
class NightState:
    def __init__(self, path: Path = STATE_FILE):
        self.path = path
        try:
            self.data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}

    def day(self, day: dt.date) -> dict:
        d = self.data.setdefault(day.isoformat(), {"kakao": [], "viber": [], "kakao_done": False, "viber_done": False})
        for k in list(self.data)[:-7]:  # 일주일 치만 기억
            del self.data[k]
        return d

    def save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass


class BackfillState:
    """전체 방 백업 진행 - 저장한 방(saved), 건너뛴 광고방(ads), 끝까지 갔는지(finished). 날짜로 지우지 않는다."""

    def __init__(self, path: Path = BACKFILL_FILE):
        self.path = path
        try:
            self.data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}
        self.data.setdefault("saved", [])
        self.data.setdefault("ads", [])
        self.data.setdefault("finished", False)

    def save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps(self.data, ensure_ascii=False, indent=0), encoding="utf-8")
        except OSError:
            pass


def brain_dirs() -> tuple[Path | None, Path | None]:
    raw_env = os.getenv("KF_BRAIN_RAW_DIR")
    raw = Path(raw_env) if raw_env else BRAIN_RAW
    if not raw.is_dir():
        return None, None
    return raw / "카카오톡" / "_대화", raw / "바이버" / "_대화"


def append_room(folder: Path, day: dt.date, title: str, lines: list[str], label: str, note: str = "") -> None:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{day.isoformat()}.md"
    head = "" if path.exists() else (
        f"# {label} 대화 전체 {day.isoformat()}\n\n"
        f"발송 도우미가 새벽에 어제 대화가 있던 방을 열어 모은 대화 전체(방별).{note}\n\n")
    if not lines:
        return  # 그 날짜 대화가 없는 방(오늘 새벽에만 대화)
    body = "\n".join(lines)
    with path.open("a", encoding="utf-8") as f:
        f.write(f"{head}## {title}\n\n```\n{body}\n```\n\n")


class Stopped(Exception):
    """PC 를 쓰기 시작해서 멈춤."""


class NotOpen(Exception):
    """앱(바이버) 창을 찾지 못함."""


# 마지막 바이버 읽기에서 본 목록 줄 수 - 0개 방일 때 "대화 없음"과 "시간 글자 인식 실패"를 가르려고(2026-12-14)
LAST_STATS: dict[str, int] = {}


def write_status(folder: Path, day: dt.date, label: str, text: str, at: dt.datetime | None = None) -> None:
    """그날 파일 끝에 밤 읽기 결과 한 줄을 남긴다. 0개 방이어도 파일이 생겨 "안 돌았음"과 구별된다(2026-12-14 Leo 요청)."""
    try:
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{day.isoformat()}.md"
        head = "" if path.exists() else (
            f"# {label} 대화 전체 {day.isoformat()}\n\n"
            "발송 도우미가 새벽에 어제 대화가 있던 방을 열어 모은 대화 전체(방별).\n\n")
        stamp = (at or dt.datetime.now()).strftime("%m-%d %H:%M")
        with path.open("a", encoding="utf-8") as f:
            f.write(f"{head}> 밤 읽기 결과 ({stamp} PC 시각): {text}\n\n")
    except OSError:
        pass


def status_text(name: str, n: int, stats: dict[str, int] | None = None) -> str:
    label = "카톡" if name == "kakao" else "바이버"
    if n:
        return f"{label} {n}개 방 저장"
    if name == "viber" and stats:
        seen, recent, no_time = stats.get("rows", 0), stats.get("recent", 0), stats.get("no_time", 0)
        if recent:
            return (f"바이버 0개 방 저장 - 목록 {seen}줄 중 최근 방 {recent}개를 열었지만 그날 날짜 대화가 없음"
                    "(자정 넘어 온 메시지뿐이거나 날짜 구분 글자 인식 실패)")
        if seen and no_time * 2 >= seen:
            return f"바이버 0개 방 저장 - 목록 {seen}줄 중 {no_time}줄이 시간 글자를 못 읽음(글자 인식 문제 가능성)"
        return f"바이버 0개 방 저장 - 목록 {seen}줄을 봤고 그날 대화가 있던 방이 없음"
    return f"{label} 0개 방 저장 - 그날 대화가 있던 방이 없음"


# ───────────────────────── 실행 ─────────────────────────
class NightReader:
    """agent.py 가 20초마다 maybe_run() 을 부른다."""

    def __init__(self, log: Callable[[str], None], now: Callable[[], dt.datetime] = dt.datetime.now):
        self.log = log
        self.now = now
        self.enabled = os.getenv("KF_NIGHT_READ", "1").strip() not in ("0", "false", "끔", "")
        self.start = _hhmm(os.getenv("KF_NIGHT_READ_AT", ""), dt.time(0, 0))
        self.end = _hhmm(os.getenv("KF_NIGHT_READ_END", ""), dt.time(6, 0))
        self.backfill_on = os.getenv("KF_NIGHT_BACKFILL", "1").strip() not in ("0", "false", "끔", "")
        self.state = NightState()
        self.backfill = BackfillState()
        self.drawer_on = os.getenv("KF_NIGHT_DRAWER", "1").strip() not in ("0", "false", "끔", "")
        self.drawer = None  # DrawerState - 처음 쓸 때 읽는다

    def in_window(self) -> bool:
        return self.enabled and self.start <= self.now().time() < self.end

    def due(self) -> dt.date | None:
        now = self.now()
        if not self.in_window():
            return None
        day = now.date() - dt.timedelta(days=1)
        d = self.state.day(day)
        return None if d.get("kakao_done") and d.get("viber_done") else day

    def maybe_run(self, user_busy: Callable[[], bool]) -> None:
        day = self.due()
        if user_busy():
            return
        if day is not None:
            self.run(day)
        elif self.drawer_due():
            self.run_drawer()
        elif self.backfill_due():
            self.run_backfill()

    # ── 서랍 파일 받기(2026-12-10) - 파일 유효기간이 약 2주라 전체 방 백업보다 먼저 ──
    _drawer_failed = False

    def drawer_due(self) -> bool:
        if not (self.drawer_on and self.in_window()) or self._drawer_failed:
            return False
        from .drawer_files import DrawerState
        if self.drawer is None:
            self.drawer = DrawerState()
        return not self.drawer.night(self.now().date())["finished"]

    def run_drawer(self, tick: Callable[[], int] | None = None) -> None:
        from . import drawer_files
        if tick is None:
            from .user_activity import last_input_tick as tick
        guard = Guard(tick)
        try:
            drawer_files.run(self.now().date(), self.drawer, guard, self.log,
                             time_up=lambda: not self.in_window(), is_ad_room=is_ad_room)
        except Stopped:
            self.log("📎 PC 를 쓰기 시작해서 서랍 파일 받기를 멈췄습니다(다음에 이어서 합니다).")
        except Exception as exc:
            self._drawer_failed = True
            self.log(f"📎 서랍 파일 받기 실패: {type(exc).__name__}: {exc}")
        self.drawer.save()

    def backfill_due(self) -> bool:
        return self.backfill_on and self.in_window() and not self.backfill.data["finished"] and not self._backfill_failed

    _backfill_failed = False  # 같은 오류로 밤새 다시 시도하지 않게(도우미를 다시 켜면 다시 함)

    def run_backfill(self, tick: Callable[[], int] | None = None) -> None:
        raw_env = os.getenv("KF_BRAIN_RAW_DIR")
        raw = Path(raw_env) if raw_env else BRAIN_RAW
        if not raw.is_dir():
            self._backfill_failed = True
            return
        if tick is None:
            from .user_activity import last_input_tick as tick
        guard = Guard(tick)
        b = self.backfill.data
        self.log(f"🌙 전체 방 백업: 지금까지 {len(b['saved'])}개 방 저장, 이어서 합니다(광고방 {AD_ROOM_MEMBERS}명 이상 제외).")
        try:
            n = kakao_backfill(raw / "카카오톡" / "_전체", self.backfill, guard, self.log,
                               time_up=lambda: not self.in_window(), today=self.now().date())
            self.log(f"🌙 전체 방 백업: 이번에 {n}개 방 저장" + (" - 목록 끝까지 마쳤습니다." if b["finished"] else "."))
        except Stopped:
            self.log("🌙 PC 를 쓰기 시작해서 전체 방 백업을 멈췄습니다(다음에 이어서 합니다).")
        except Exception as exc:
            self._backfill_failed = True
            self.log(f"🌙 전체 방 백업 실패: {type(exc).__name__}: {exc}")
        self.backfill.save()

    def run(self, day: dt.date, tick: Callable[[], int] | None = None) -> None:
        kakao_dir, viber_dir = brain_dirs()
        if kakao_dir is None:
            self.log("밤 전체 읽기: Leo-Brain 폴더(G:\\내 드라이브\\LEO\\Leo-Brain\\raw)를 찾지 못해 건너뜁니다.")
            d = self.state.day(day)
            d["kakao_done"] = d["viber_done"] = True
            self.state.save()
            return
        d = self.state.day(day)
        if tick is None:
            from .user_activity import last_input_tick as tick
        guard = Guard(tick)
        self.log(f"🌙 밤 전체 읽기 시작: {day} 대화가 있던 카톡·바이버 방을 열어 Leo-Brain 에 남깁니다.")
        for name, fn, folder in (("kakao", kakao_read, kakao_dir), ("viber", viber_read, viber_dir)):
            if d.get(f"{name}_done"):
                continue
            label = "카톡" if name == "kakao" else "바이버"
            try:
                guard.mark()
                LAST_STATS.clear()
                n = fn(day, folder, d[name], guard, self.log)
                d[f"{name}_done"] = True
                self.log(f"🌙 {label} {n}개 방을 저장했습니다 → {folder}")
                write_status(folder, day, label, status_text(name, n, dict(LAST_STATS)), self.now())
            except Stopped:
                self.log("🌙 PC 를 쓰기 시작해서 밤 전체 읽기를 멈췄습니다(다음에 이어서 합니다).")
                self.state.save()
                return
            except NotOpen as exc:
                d[f"{name}_done"] = True
                self.log(f"🌙 {label} 밤 전체 읽기 건너뜀: {exc}")
                write_status(folder, day, label, f"{label} 건너뜀 - {exc}", self.now())
            except Exception as exc:
                d[f"{name}_done"] = True  # 같은 오류로 밤새 방을 계속 열지 않게
                self.log(f"🌙 {label} 밤 전체 읽기 실패: {type(exc).__name__}: {exc}")
                write_status(folder, day, label, f"{label} 실패 - {type(exc).__name__}: {exc}"[:300], self.now())
            self.state.save()


def _hhmm(text: str, default: dt.time) -> dt.time:
    try:
        hh, mm = (text.strip().split(":") + ["0"])[:2]
        return dt.time(int(hh), int(mm))
    except (ValueError, AttributeError):
        return default


class Guard:
    """사람이 마우스·키보드를 만졌는지. 도우미 자신의 클릭·키 입력도 Windows '마지막 입력'을 바꾸므로,
    도우미가 움직인 직후마다 mark() 로 그 시각을 기억하고, 그 뒤에 바뀌었으면 사람이 만진 것으로 본다."""

    def __init__(self, tick: Callable[[], int]):
        self.tick = tick
        self.own = tick()

    def mark(self) -> None:
        self.own = self.tick()

    def check(self) -> None:
        if self.tick() != self.own:
            raise Stopped()


# ── 카톡 ──
def kakao_read(day: dt.date, folder: Path, done: list[str], guard: Guard,
               log: Callable[[str], None]) -> int:
    if sys.platform != "win32":
        return 0
    import win32con
    import win32gui

    from .kakao_inbox import _capture_window, _ocr_image, parse_chat_list, save_debug
    from .kakao_names import _dpi_aware, _keep_on_top, _list_window, _scroll
    from .kakao_pc import Win32KakaoDriver

    _dpi_aware()
    drv = Win32KakaoDriver(search_tab="chats")
    main = drv._main()
    drv._ensure_chats_tab(main)
    _keep_on_top(main, True)
    guard.mark()
    saved = 0
    tried_titles: set[str] = set(done)
    opened: set[str] = set()
    try:
        lst = _list_window(main)
        for _ in range(8):
            _scroll(lst, 15)  # 맨 위로
        time.sleep(0.5)
        prev_names: list[str] = []
        for page in range(MAX_LIST_PAGES):
            guard.check()
            img = _capture_window(lst)
            left, top, right, _b = win32gui.GetWindowRect(lst)
            if img is None:
                from PIL import ImageGrab
                img = ImageGrab.grab(bbox=win32gui.GetWindowRect(lst), all_screens=True)
            rows = parse_chat_list(_ocr_image(img, left, top), left, right - left)
            names = [r.room for r in rows]
            if not rows or names == prev_names:
                break
            prev_names = names
            for r in rows:
                if not r.time_label or not recent_label(r.time_label):
                    continue  # 맨 위 고정 방은 예전 날짜여도 다음 줄들은 볼 수 있다
                if r.room in opened or is_folder_row(r):
                    continue  # 목록을 내리면 앞 쪽의 방이 다시 보인다 / 조용한 채팅방 묶음은 방이 아님
                opened.add(r.room)
                guard.check()
                title = _kakao_open_and_save(drv, r, tried_titles, log,
                                             lambda t, text: append_room(folder, day, t, day_section(text, day), "카톡"))
                guard.mark()
                if title:
                    tried_titles.add(title)
                    done.append(title)
                    saved += 1
                elif title is None and saved == 0 and not done:
                    save_debug("night_kakao", img, [])
                    raise RuntimeError("첫 방에서 '대화 내용 저장' 창이 뜨지 않았습니다(Ctrl+S). 다른 방은 열지 않았습니다.")
            if past_recent(rows, page):
                break
            _scroll(lst, -5)
            time.sleep(0.6)
            guard.mark()
    finally:
        _keep_on_top(main, False)
        try:
            win32gui.ShowWindow(main, win32con.SW_MINIMIZE)
        except Exception:
            pass
    return saved


LOADING_TEXT = "불러오는"


def _wait_loaded(drv, seconds: float = 20.0, sleep=time.sleep, clock=time.time) -> bool:
    """카톡 '대화내용을 불러오는 중 입니다.' 창이 사라질 때까지 기다린다. 반환: 사라졌으면 True.
    2026-12-14 실험: 방을 처음 열면 이 창이 뜨고, 그 사이 누른 Ctrl+S 는 무시된다(12-12~14 밤 카톡 저장 0개의 원인).
    같은 방을 두 번째 열면(이미 불러옴) Ctrl+S 저장 창이 바로 떴다."""
    import win32gui

    end = clock() + seconds
    while True:
        busy = [h for h, t in drv._kakao_windows().items() if LOADING_TEXT in (t or "") and win32gui.IsWindowVisible(h)]
        if not busy:
            return True
        if clock() >= end:
            return False
        sleep(0.5)


def _find_open_chat(drv, room: str) -> int:
    """이미 열려 있는 같은 이름의 방 창(밤 작업이 전에 열어 둔 채 남은 창 등). 없으면 0."""
    room = (room or "").replace(" (이름 확인 필요)", "").strip()
    for h, t in drv._kakao_windows().items():
        if room and (t or "").strip() == room:
            return h
    return 0


def _kakao_open_and_save(drv, row, tried: set[str], log, on_text: Callable[[str, str], None]) -> str | None | bool:
    """방 하나 열기 → '대화 내용 저장' → on_text(방 제목, txt 전체). 반환: 저장한 방 제목 / 이미 한 방이면 False / 저장 실패면 None."""
    import win32api
    import win32con
    import win32gui

    before = drv._kakao_windows()
    drv._double_click(int(row.left + 30), int(row.top + max(row.height, 10) / 2))
    chat = drv._new_window(before, 4.0)
    if chat and LOADING_TEXT in win32gui.GetWindowText(chat):  # 불러오는 중 알림 창이 먼저 잡힌 경우
        others = [h for h in drv._kakao_windows() if h not in before and LOADING_TEXT not in win32gui.GetWindowText(h)]
        chat = others[-1] if others else 0
    if not chat:
        chat = _find_open_chat(drv, row.room)  # 이미 열려 있던 방이면 새 창이 안 뜬다
    if not chat:
        log(f"🌙 카톡 '{row.room}' 방이 열리지 않아 건너뜁니다.")
        return False
    title = win32gui.GetWindowText(chat).strip() or row.room
    if win32gui.GetWindowText(chat).strip():
        from .room_names import known_rooms
        known_rooms().learn(title)  # 창 제목은 정확한 방 이름 - 정답 목록에 더함
    try:
        if title in tried:
            return False
        TMP_DIR.mkdir(parents=True, exist_ok=True)
        target = TMP_DIR / f"{int(time.time() * 1000)}.txt"
        _wait_loaded(drv)
        drv._bring_to_front(chat)
        before2 = drv._kakao_windows()
        drv._key(win32con.VK_CONTROL, ord("S"))
        dlg = drv._file_dialog(before2, 5.0)
        if not dlg:  # 아직 불러오는 중이었으면 한 번 더
            _wait_loaded(drv, 30.0)
            drv._bring_to_front(chat)
            drv._key(win32con.VK_CONTROL, ord("S"))
            dlg = drv._file_dialog(before2, 8.0)
        if not dlg:
            log(f"🌙 카톡 '{title}': 대화 내용 저장 창이 뜨지 않았습니다.")
            return None
        edit = drv._dialog_filename_edit(dlg)
        if edit:
            win32gui.SendMessage(edit, win32con.WM_SETTEXT, 0, str(target))
        else:
            drv._paste_text(str(target))
        time.sleep(0.3)
        win32api.PostMessage(dlg, win32con.WM_COMMAND, 1, 0)  # IDOK = 저장
        end = time.time() + 15
        last = -1
        while time.time() < end:
            time.sleep(0.5)
            if target.exists():
                size = target.stat().st_size
                if size and size == last:
                    break
                last = size
        for h in set(drv._kakao_windows()) - set(before2) - {chat}:  # '저장되었습니다' 같은 알림 창 닫기
            win32api.PostMessage(h, win32con.WM_CLOSE, 0, 0)
        if not target.exists():
            log(f"🌙 카톡 '{title}': 저장 파일이 생기지 않았습니다.")
            return None
        raw = target.read_bytes()
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp949", errors="replace")
        on_text(title, text)
        target.unlink(missing_ok=True)
        return title
    finally:
        try:
            drv.close_chat(chat)
        except Exception:
            win32api.PostMessage(chat, win32con.WM_CLOSE, 0, 0)


def kakao_backfill(folder: Path, state: BackfillState, guard: Guard, log: Callable[[str], None],
                   time_up: Callable[[], bool], today: dt.date) -> int:
    """채팅 목록 맨 위부터 끝까지, 아직 안 한 방을 열어 대화 전체를 _전체/ 에 남긴다. 한 방마다 상태를 저장한다."""
    if sys.platform != "win32":
        return 0
    import win32con
    import win32gui

    from .kakao_inbox import _capture_window, _ocr_image, parse_chat_list
    from .kakao_names import _dpi_aware, _keep_on_top, _list_window, _scroll
    from .kakao_pc import Win32KakaoDriver

    b = state.data
    _dpi_aware()
    drv = Win32KakaoDriver(search_tab="chats")
    main = drv._main()
    drv._ensure_chats_tab(main)
    _keep_on_top(main, True)
    guard.mark()
    saved = 0
    tried: set[str] = set(b["saved"])
    seen: set[str] = set()
    try:
        lst = _list_window(main)
        for _ in range(8):
            _scroll(lst, 15)  # 맨 위로
        time.sleep(0.5)
        prev_names: list[str] = []
        for _page in range(MAX_BACKFILL_PAGES):
            guard.check()
            img = _capture_window(lst)
            left, top, right, _b = win32gui.GetWindowRect(lst)
            if img is None:
                from PIL import ImageGrab
                img = ImageGrab.grab(bbox=win32gui.GetWindowRect(lst), all_screens=True)
            rows = parse_chat_list(_ocr_image(img, left, top), left, right - left)
            names = [r.room for r in rows]
            if not rows or names == prev_names:
                b["finished"] = True  # 목록 끝
                break
            prev_names = names
            for r in rows:
                if r.room in seen or r.room in tried:
                    continue
                seen.add(r.room)
                if is_folder_row(r):
                    continue
                if is_ad_room(r):
                    if r.room not in b["ads"]:
                        b["ads"].append(r.room)
                    continue
                if time_up():
                    return saved
                guard.check()
                title = _kakao_open_and_save(drv, r, tried, log,
                                             lambda t, text: save_full(folder, t, text, today))
                guard.mark()
                if title:
                    tried.update((title, r.room))
                    b["saved"].extend(x for x in (title, r.room) if x not in b["saved"])
                    saved += 1
                    state.save()
                elif title is None and saved == 0 and not b["saved"]:
                    raise RuntimeError("첫 방에서 '대화 내용 저장' 창이 뜨지 않았습니다(Ctrl+S). 다른 방은 열지 않았습니다.")
            _scroll(lst, -5)
            time.sleep(0.6)
            guard.mark()
    finally:
        _keep_on_top(main, False)
        try:
            win32gui.ShowWindow(main, win32con.SW_MINIMIZE)
        except Exception:
            pass
    return saved


# ── 바이버 ──
def viber_read(day: dt.date, folder: Path, done: list[str], guard: Guard,
               log: Callable[[str], None]) -> int:
    if sys.platform != "win32":
        return 0
    import win32api
    import win32con
    import win32gui

    from .kakao_inbox import topmost
    from .kakao_names import _dpi_aware
    from .kakao_inbox import split_merged
    from .viber_inbox import LEFT_SHARE, _read, _viber_window, list_panel

    _dpi_aware()
    main = _viber_window()
    if not main:
        raise NotOpen("바이버 창을 찾지 못함(꺼져 있거나 로그아웃)")
    was_min = bool(win32gui.IsIconic(main)) or not win32gui.IsWindowVisible(main)
    win32gui.ShowWindow(main, win32con.SW_RESTORE)
    time.sleep(0.8)
    topmost(main, True)
    guard.mark()
    today = day + dt.timedelta(days=1)
    saved = 0
    seen: set[str] = set(done)
    try:
        prev: list[str] = []
        for page in range(MAX_LIST_PAGES):
            guard.check()
            left, top, right, bottom = win32gui.GetWindowRect(main)
            img = _grab(main)
            rows, ocr = _read(img, left, top, right - left)
            _lines, panel_w = list_panel(split_merged(ocr, left, (right - left) * LEFT_SHARE), left, right - left)
            list_right = int(left + panel_w)
            names = [r.room for r in rows]
            if not rows or names == prev:
                break
            prev = names
            for r in rows:
                LAST_STATS["rows"] = LAST_STATS.get("rows", 0) + 1
                if not r.time_label:
                    LAST_STATS["no_time"] = LAST_STATS.get("no_time", 0) + 1
                    continue
                if not recent_label(r.time_label):
                    continue
                LAST_STATS["recent"] = LAST_STATS.get("recent", 0) + 1
                if r.room in seen:
                    continue
                guard.check()
                _click(int(r.left + 30), int(r.top + max(r.height, 10) / 2))
                time.sleep(1.5)
                guard.mark()
                lines = _viber_conversation(main, list_right, day, today, guard)
                append_room(folder, day, r.room, viber_day_lines(lines, day, today), "바이버",
                            " 바이버는 내보내기가 없어 화면 글자 인식으로 읽었다(틀린 글자가 있을 수 있음).")
                seen.add(r.room)
                done.append(r.room)
                saved += 1
            if past_recent(rows, page):
                break
            win32api.SetCursorPos((int(left + 150), int((top + bottom) / 2)))
            win32api.mouse_event(win32con.MOUSEEVENTF_WHEEL, 0, 0, -120 * 5, 0)
            time.sleep(0.8)
            guard.mark()
    finally:
        topmost(main, False)
        if was_min:
            try:
                win32gui.ShowWindow(main, win32con.SW_SHOWMINNOACTIVE)
            except Exception:
                pass
    return saved


def _grab(hwnd: int):
    import win32gui
    from PIL import ImageGrab

    return ImageGrab.grab(bbox=win32gui.GetWindowRect(hwnd), all_screens=True)


def _click(x: int, y: int) -> None:
    import win32api
    import win32con

    win32api.SetCursorPos((x, y))
    win32api.mouse_event(win32con.MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    win32api.mouse_event(win32con.MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)


def _viber_conversation(main: int, list_right: int, day: dt.date, today: dt.date, guard: Guard) -> list[str]:
    """열린 바이버 대화창을 아래(최신)에서 위로 넘기며 읽는다. 어제보다 앞 날짜가 보이면 멈춘다."""
    import win32api
    import win32con
    import win32gui

    from .kakao_inbox import _ocr_image

    left, top, right, bottom = win32gui.GetWindowRect(main)
    box = (list_right + 10, top + 70, right - 10, bottom - 80)  # 위 제목줄·아래 입력칸 빼기
    cx, cy = (box[0] + box[2]) // 2, (box[1] + box[3]) // 2
    pages: list[list[str]] = []
    for _ in range(MAX_VIBER_PAGES):
        guard.check()
        from PIL import ImageGrab
        img = ImageGrab.grab(bbox=box, all_screens=True)
        lines = sorted(_ocr_image(img, box[0], box[1]), key=lambda ln: (round(ln.y / 6), ln.x))
        texts = _join_rows(lines)
        if pages and [_k(t) for t in texts] == [_k(t) for t in pages[-1]]:
            break  # 더 위로 안 넘어감(대화 맨 처음)
        pages.append(texts)
        dates = [separator_date(t, today) for t in texts]
        if any(d is not None and d < day for d in dates):
            break
        win32api.SetCursorPos((cx, cy))
        win32api.mouse_event(win32con.MOUSEEVENTF_WHEEL, 0, 0, 120 * 4, 0)
        time.sleep(0.7)
        guard.mark()
    pages.reverse()  # 위(예전) → 아래(최신)
    return merge_pages(pages)


def _join_rows(lines) -> list[str]:
    """같은 높이의 OCR 조각을 한 줄로."""
    out: list[str] = []
    last_y = None
    for ln in lines:
        if last_y is not None and abs(ln.y - last_y) <= max(ln.h * 0.6, 4):
            out[-1] = out[-1] + "  " + ln.text
        else:
            out.append(ln.text)
            last_y = ln.y
    return out


def main(argv: list[str]) -> int:
    """전체읽기.bat → 지금 바로 한 번(날짜를 주면 그 날, 없으면 어제)."""
    def log(text: str) -> None:
        print(f"[{dt.datetime.now():%m-%d %H:%M:%S}] {text}", flush=True)

    day = dt.date.fromisoformat(argv[0]) if argv else dt.date.today() - dt.timedelta(days=1)
    reader = NightReader(log)
    d = reader.state.day(day)
    d["kakao_done"] = d["viber_done"] = False
    reader.run(day)
    return 0
