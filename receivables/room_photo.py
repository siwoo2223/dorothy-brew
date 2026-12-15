"""방 사진 받기: 정해 둔 카톡 방에 새로 올라온 사진(원본)을 낮에도 바로 받아 Leo-Brain 에 방별로 둔다 (2026-12-14).

Leo 요청: "PC 도우미에 방 사진 캡처 넣어줘" - 월요일마다 'KF - KINGS FOOD' 방에 우유 선주문 표가 사진으로 오는데,
PC 카톡을 쓰는 동안엔 휴대폰에 알림이 안 와서 도로시(폰)가 사진을 못 본다. 그래서 이 PC 에서 받는다.
  - '채팅방 서랍'(drawer_files) 의 사진/동영상 탭에서 그 방의 새 사진만 원본으로 받는다. 방 창을 열지 않으므로
    상대 화면의 '1' 이 지워지지 않는다. 처음 보는 방은 최근 FIRST_MAX 장만.
  - 받은 사진은 '카카오톡 받은 파일' 에서 Leo-Brain raw/카카오톡/_방사진/<방 이름>/ 으로 옮긴다
    (이름 KakaoTalk_YYYYMMDD_HHMMSSmmm.png = 보낸 시각). 도로시 앱이 구글 드라이브에서 이 폴더를 읽어
    표를 정리한다(앱의 정기 주문 전달).
  - 서랍 조작은 마우스를 쓰므로 PC 를 IDLE_NEED 초 이상 안 쓸 때만, EVERY 초마다 한 번. 쓰기 시작하면 바로 멈춘다.

.env
  KF_ROOM_PHOTO_ROOMS  받을 방(; 로 여러 개). 기본 'KF - KINGS FOOD'. 빈 값이면 끔.
  KF_ROOM_PHOTO_DAYS   요일(월화수목금토일 글자, 또는 '매일'). 기본 '월'.
  KF_ROOM_PHOTO_HOURS  시간(이 PC 시계, HH:MM-HH:MM). 기본 08:00-11:00(Leo 2026-12-14 "오전 8시부터 11시").
순수 함수(parse_rooms, parse_days, in_hours, dest_for)는 tests/test_room_photo.py.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import sys
import time
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT / "logs" / "room_photo.json"
EVERY = 600  # 10분마다
IDLE_NEED = 90  # PC 를 이만큼(초) 안 쓰고 있어야 서랍을 만진다
FIRST_MAX = 3  # 처음 보는 방에서 받을 최근 사진 수
DAY_CHARS = "월화수목금토일"


# ───────────────────────── 순수 함수 ─────────────────────────
def parse_rooms(raw: str | None) -> list[str]:
    if raw is None:
        return ["KF - KINGS FOOD"]
    return [r.strip() for r in raw.split(";") if r.strip()]


def parse_days(raw: str | None) -> set[int]:
    """'월' → {0}, '월목' → {0, 3}, '매일' → 0~6. 못 읽으면 월요일."""
    s = (raw if raw is not None else "월").strip()
    if s in ("매일", "*", "all"):
        return set(range(7))
    days = {DAY_CHARS.index(c) for c in s if c in DAY_CHARS}
    return days or {0}


def in_hours(now: dt.datetime, raw: str | None) -> bool:
    """now 가 'HH:MM-HH:MM' 안인지. 못 읽으면 08:00-11:00."""
    try:
        a, b = (raw or "08:00-11:00").split("-")
        ah, am = (int(x) for x in a.strip().split(":"))
        bh, bm = (int(x) for x in b.strip().split(":"))
        start, end = dt.time(ah, am), dt.time(bh, bm)
    except ValueError:
        start, end = dt.time(8), dt.time(11)
    return start <= now.time() < end


def dest_for(raw_dir: Path, room: str) -> Path:
    from .night_read import safe_title
    return raw_dir / "카카오톡" / "_방사진" / safe_title(room)


def is_photo(p: Path) -> bool:
    return p.suffix.lower() in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".heic")


# ───────────────────────── 상태 ─────────────────────────
class State:
    def __init__(self, path: Path = STATE_FILE):
        self.path = path
        try:
            self.data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}
        self.data.setdefault("photo_counts", {})

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding="utf-8")


def move_new(new_files: list[Path], dest: Path, log: Callable[[str], None]) -> int:
    """새로 받은 사진을 dest 로 옮긴다(같은 이름·크기가 이미 있으면 받은 사본만 지움). 옮긴 수."""
    dest.mkdir(parents=True, exist_ok=True)
    moved = 0
    for p in new_files:
        if not is_photo(p) or not p.exists():
            continue
        target = dest / p.name
        try:
            if target.exists() and target.stat().st_size == p.stat().st_size:
                p.unlink()
                continue
            shutil.move(str(p), str(target))
            moved += 1
        except OSError as exc:
            log(f"🖼️ 방 사진: '{p.name}' 을 옮기지 못했습니다: {exc}")
    return moved


# ───────────────────────── 실행 ─────────────────────────
class RoomPhotoWatcher:
    def __init__(self, log: Callable[[str], None], idle_seconds: Callable[[], float], input_tick: Callable[[], int],
                 state_path: Path = STATE_FILE, env: str = "KF_ROOM_PHOTO", default_rooms: str | None = None,
                 default_days: str | None = None, default_hours: str | None = None, every: int = EVERY,
                 first_max: int = FIRST_MAX, raw_dir: Path | None = None):
        """env: .env 이름 앞부분(<env>_ROOMS/_DAYS/_HOURS). 2026-12-15 송장방 사진(songjang_ocr)이 다른 이름·기본값으로 하나 더 쓴다."""
        self.log = log
        self.idle_seconds = idle_seconds
        self.input_tick = input_tick
        self.state = State(state_path)
        self.next_at = time.time() + 120
        self.every = every
        self.first_max = first_max
        rooms_raw = os.getenv(f"{env}_ROOMS")
        self.rooms = parse_rooms(rooms_raw if rooms_raw is not None or default_rooms is None else default_rooms)
        self.days = parse_days(os.getenv(f"{env}_DAYS", default_days))
        self.hours = os.getenv(f"{env}_HOURS", default_hours)
        self.raw_dir = raw_dir  # 2026-12-16 고객방 사진(customer_photos)은 Leo-Brain 이 아니라 이 PC 안에만 둔다
        self.warned = False
        self.last_moved: list[Path] = []  # 마지막 run_once 에서 Leo-Brain 으로 옮긴 사진(송장방 OCR 이 바로 읽음)

    def due(self, now: dt.datetime) -> bool:
        return bool(self.rooms) and now.weekday() in self.days and in_hours(now, self.hours)

    def maybe_run(self, now: dt.datetime | None = None) -> None:
        if sys.platform != "win32" or time.time() < self.next_at:
            return
        now = now or dt.datetime.now()
        if not self.due(now):
            self.next_at = time.time() + self.every
            return
        if self.idle_seconds() < IDLE_NEED:
            self.next_at = time.time() + 60  # 쓰는 중이면 1분 뒤 다시 본다
            return
        self.next_at = time.time() + self.every
        try:
            self.run_once()
        except Exception as exc:  # 도우미를 멈추지 않는다
            from .night_read import Stopped
            if isinstance(exc, Stopped):
                self.log("🖼️ 방 사진: PC 를 쓰기 시작해 멈췄습니다(다음에 이어서).")
                self.next_at = time.time() + 60
            else:
                self.log(f"🖼️ 방 사진 받기 실패(다음에 다시): {type(exc).__name__}: {exc}")
        finally:
            self.state.save()

    def run_once(self) -> int:
        from . import drawer_files as dfz
        from .file_watch import BRAIN_RAW, default_sources
        from .kakao_names import _dpi_aware
        from .night_read import Guard

        raw_env = os.getenv("KF_BRAIN_RAW_DIR")
        raw = self.raw_dir if self.raw_dir is not None else (Path(raw_env) if raw_env else BRAIN_RAW)
        if self.raw_dir is not None:
            raw.mkdir(parents=True, exist_ok=True)
        if not raw.is_dir():
            if not self.warned:
                self.log(f"🖼️ 방 사진: Leo-Brain 폴더({raw})가 없어 건너뜁니다.")
                self.warned = True
            return 0
        self.last_moved = []
        _dpi_aware()
        guard = Guard(self.input_tick)
        drawer = dfz.find_drawer() or dfz.open_drawer(guard, self.log)
        if not drawer:
            if not self.warned:
                self.log("🖼️ 방 사진: '채팅방 서랍' 창을 열지 못했습니다. 아무 카톡 방에서 Ctrl+J 로 열어 두면 다음에 씁니다.")
                self.warned = True
            return 0
        folders = [f for _label, fs, _dest in default_sources()[:1] for f in fs]  # 카톡 받은 파일 폴더
        total = 0
        for room in self.rooms:
            guard.check()
            if not select_room(drawer, room, guard):
                self.log(f"🖼️ 방 사진: 서랍 목록에서 '{room}' 방을 찾지 못했습니다.")
                continue
            before = dfz._snapshot(folders)
            # 빈 목록(DriveIndex())을 넘겨 받은 사진을 지우지 않게 한다 - 옮기는 건 아래 move_new 가 한다.
            got, failed = dfz.room_photos(drawer, guard, self.log, room, dfz.DriveIndex(), self.state.data, folders,
                                          first_max=self.first_max)
            new_files = [p for p in dfz._snapshot(folders) if p not in before]
            dest = dest_for(raw, room)
            moved = move_new(new_files, dest, self.log)
            self.last_moved += [dest / p.name for p in new_files if is_photo(p) and (dest / p.name).exists()]
            total += moved
            if moved or failed:
                self.log(f"🖼️ 방 사진 '{room}': 새 사진 {moved}장 → Leo-Brain raw/카카오톡/_방사진"
                         + (f" (실패 {failed})" if failed else ""))
        return total


def select_room(drawer: int, room: str, guard) -> bool:
    """서랍 왼쪽 목록에서 room 을 찾아 누른다(방 창은 열리지 않음)."""
    from . import drawer_files as dfz
    from .kakao_inbox import parse_chat_list
    from .kakao_names import _scroll
    from .kakao_pc import same_title
    from .room_names import fix_rows, known_rooms
    dfz._front(drawer)
    guard.mark()
    lst, _pane = dfz._parts(drawer)
    for _ in range(40):
        _scroll(lst, 15)  # 맨 위로
    time.sleep(0.6)
    prev: list[str] = []
    for _page in range(40):
        guard.check()
        lines, (l, t, r, b) = dfz._ocr(lst)
        rows = fix_rows(parse_chat_list(lines, l, r - l), known_rooms())
        names = [x.room for x in rows]
        if not rows or names == prev:
            return False
        prev = names
        for row in rows:
            if same_title(row.room, room) and t + 4 < row.top < b - 20:
                dfz._front(drawer)
                dfz._click(l + 120, row.top + max(row.height, 10) / 2)
                time.sleep(1.5)
                guard.mark()
                return True
        _scroll(lst, -4)
        time.sleep(0.6)
        guard.mark()
    return False
