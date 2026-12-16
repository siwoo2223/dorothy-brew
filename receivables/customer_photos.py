"""고객방 사진 송장 읽기: 고객이 카톡방에 사진으로 보낸 송장(택배 라벨·택배앱 캡처)의 송장번호를 읽어 사이트로 (2026-12-16).

Leo 요청: "사진으로 된 송장도 모으게 만들어줘" - 고객 요청·송장 장부(kf-project #206, 직원 화면 board/admin/request-log.php).
무기명 박스가 오면 직원이 송장번호로 찾는데, 고객은 송장을 사진으로 보내는 일이 많다.

  1) 어느 방: PC 카톡 채팅 목록(kakao_inbox)에서 미리보기가 '사진'·'사진 3장' 등인 새 줄이 보인 방만 줄에 넣는다(고객방 전체를 돌지 않음).
     송장방·KF - KINGS FOOD(따로 받음)·직원방(MANILA OFFICE)·.env KF_CUSTOMER_PHOTO_SKIP 은 뺀다. 300명 넘는 단체방(광고방)도 뺀다.
  2) 받기: 방 사진 받기(room_photo)와 같은 '채팅방 서랍' 방식(방 창을 열지 않아 '1' 이 안 지워짐). 방마다 최근 사진 몇 장만.
     받은 사진은 Leo-Brain 이 아니라 이 PC 의 logs/customer_photos 에만 두고, 3일 지나면 지운다(고객 사진이라 밖으로 안 내보냄).
  3) 읽기: 2026-12-16 부터 사이트(Claude)가 사진을 보고 무엇인지·송장번호를 장부에 남긴다(photo_vision, action=photo_read).
  PC 를 안 쓸 때만, 매일 07:00-21:00(.env KF_CUSTOMER_PHOTO_HOURS), 한 번에 방 MAX_ROOMS 개까지. .env KF_CUSTOMER_PHOTO=0 이면 끔.
순수 함수(is_photo_preview, want_room)는 tests/test_customer_photos.py.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
QUEUE_FILE = ROOT / "logs" / "customer_photo_rooms.json"
PHOTO_STATE_FILE = ROOT / "logs" / "customer_photo.json"
OCR_STATE_FILE = ROOT / "logs" / "customer_photo_ocr.json"
LOCAL_DIR = ROOT / "logs" / "customer_photos"
ENV = "KF_CUSTOMER_PHOTO"
DEFAULT_SKIP = ("송장방", "KF - KINGS FOOD", "MANILA OFFICE")
DEFAULT_HOURS = "07:00-21:00"
EVERY = 600  # 서랍에서 받기(10분마다)
FIRST_MAX = 4  # 방마다 처음 받을 최근 사진 수
MAX_ROOMS = 5  # 한 번에 들를 방 수
KEEP_DAYS = 3  # 받은 고객 사진 보관(이 PC 안에서만)
QUEUE_HOURS = 24  # 이보다 오래 못 받은 방은 줄에서 뺀다
BIG_ROOM = 300  # 이보다 사람이 많은 단체방(광고·오픈채팅)은 안 본다

PHOTO_PREVIEW_RE = re.compile(r"^\s*\[?\s*(사진|이미지|photo|photos|image|picture)\s*\]?\s*(\d+\s*장)?\s*$"
                              r"|^\s*사진\s*\d+\s*장\s*$|sent (a )?photo", re.IGNORECASE)


# ───────────────────────── 순수 함수 ─────────────────────────
def is_photo_preview(preview: str) -> bool:
    """채팅 목록 미리보기가 사진인가: '사진', '사진 3장', '[사진]', 'Photo', '이미지'."""
    return bool(PHOTO_PREVIEW_RE.search((preview or "").strip()))


def parse_skip(raw: str | None) -> list[str]:
    extra = [r.strip() for r in (raw or "").split(";") if r.strip()]
    return list(DEFAULT_SKIP) + extra


def want_room(room: str, members: int, skip: list[str]) -> bool:
    """이 방 사진을 받을까: 직원방·송장방·주문표 방·큰 단체방·바이버는 안 받는다."""
    r = (room or "").strip()
    if not r or r.startswith("[바이버]"):
        return False
    if members > BIG_ROOM:
        return False
    # 2026-12-16 Leo "KF - 이렇게 되어 있는 우리 거래처를 읽어 봐 주면 돼" → 사진은 'KF - 거래처' 방만
    # (KF 손팀장·KF x Bigblue 같은 직원·안내 방, 직원이 섞인 단체방은 안 읽음)
    if not re.match(r"^KF\s*[-–]", r, re.IGNORECASE):
        return False
    low = r.lower()
    return not any(s.lower() == low or (s == "송장방" and "송장방" in r) for s in skip)


def enabled() -> bool:
    return os.getenv(f"{ENV}", "1").strip() not in ("0", "off", "false", "")


# ───────────────────────── 받을 방 줄 ─────────────────────────
class RoomQueue:
    """사진이 새로 올라온 방(서랍에서 받을 차례)과 최근 사진을 받은 방(글자를 읽을 폴더)."""

    def __init__(self, path: Path = QUEUE_FILE, clock: Callable[[], float] = time.time):
        self.path = path
        self.clock = clock
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        self.pending: dict[str, float] = dict(data.get("pending") or {})  # 방 → 처음 본 시각
        self.recent: dict[str, float] = dict(data.get("recent") or {})  # 방 → 마지막으로 받은 시각

    def add(self, room: str) -> None:
        self.pending.setdefault(room, self.clock())

    def take(self, n: int) -> list[str]:
        """오래 기다린 방부터 n 개. 너무 오래된 것은 버린다."""
        cut = self.clock() - QUEUE_HOURS * 3600
        self.pending = {r: t for r, t in self.pending.items() if t >= cut}
        return [r for r, _t in sorted(self.pending.items(), key=lambda x: x[1])[:n]]

    def done(self, room: str) -> None:
        self.pending.pop(room, None)
        self.recent[room] = self.clock()

    def recent_rooms(self) -> list[str]:
        cut = self.clock() - KEEP_DAYS * 86400
        self.recent = {r: t for r, t in self.recent.items() if t >= cut}
        return list(self.recent)

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps({"pending": self.pending, "recent": self.recent}, ensure_ascii=False, indent=1),
                             encoding="utf-8")


def note_rows(queue: RoomQueue, rows, skip: list[str]) -> int:
    """InboxWatcher 가 새로 본 줄(ChatRow) 중 사진 미리보기인 방을 줄에 넣는다. 반환: 넣은 방 수."""
    n = 0
    for r in rows:
        if is_photo_preview(getattr(r, "preview", "")) and want_room(r.room, int(getattr(r, "members", 0) or 0), skip):
            queue.add(r.room)
            n += 1
    if n:
        queue.save()
    return n


def prune_local(folder: Path, now: float, keep_days: int = KEEP_DAYS) -> int:
    """이 PC 에 받아 둔 고객 사진 중 오래된 것을 지운다. 반환: 지운 수."""
    if not folder.is_dir():
        return 0
    cut = now - keep_days * 86400
    n = 0
    for p in folder.rglob("*"):
        try:
            if p.is_file() and p.stat().st_mtime < cut:
                p.unlink()
                n += 1
        except OSError:
            pass
    return n


# ───────────────────────── 실행 ─────────────────────────
def make(api, log: Callable[[str], None], idle_seconds: Callable[[], float], input_tick: Callable[[], int]):
    """agent.py 용: (줄, 받기+읽기) 한 묶음. 꺼져 있으면 None."""
    if not enabled():
        return None
    from . import songjang_ocr
    from .room_photo import RoomPhotoWatcher

    queue = RoomQueue()
    skip = parse_skip(os.getenv(f"{ENV}_SKIP"))

    class _Watcher(RoomPhotoWatcher):
        """서랍에서 받을 방을 고정 목록이 아니라 '사진이 새로 올라온 방' 줄에서 꺼낸다. 받은 사진은 이 PC 안에만."""

        def run_once(self) -> int:
            todo = queue.take(MAX_ROOMS)
            if not todo:
                return 0
            self.rooms = todo
            try:
                return super().run_once()
            finally:
                for room in todo:
                    queue.done(room)  # 못 찾은 방도 다시 돌지 않는다(다음 사진이 오면 다시 줄에 들어옴)
                queue.save()

    watcher = _Watcher(log, idle_seconds, input_tick, state_path=PHOTO_STATE_FILE, env=ENV, default_rooms="",
                       default_days="매일", default_hours=DEFAULT_HOURS, every=EVERY, first_max=FIRST_MAX,
                       raw_dir=LOCAL_DIR)
    watcher.rooms = ["(사진 온 방)"]  # due() 가 '방 없음'으로 꺼지지 않게. 실제 방은 run_once 에서 줄에서 꺼낸다.

    # 2026-12-16 Leo "사진은 사진이라고 나오면 안 돼" → Windows 글자 인식 대신 사이트(Claude)가 사진을 보고 읽는다(photo_vision)
    from . import photo_vision

    def _pending(done_names: set) -> list:
        from .room_photo import dest_for
        folders = {room: dest_for(LOCAL_DIR, room) for room in queue.recent_rooms()}
        return songjang_ocr.pending_photos(folders, {k: k for k in done_names}, dt.datetime.now(), max_age_days=KEEP_DAYS)

    def _before() -> None:
        watcher.maybe_run()  # 서랍에서 새 사진 받기(자기 시간표·쉬는 중 확인은 room_photo 가 한다)
        prune_local(LOCAL_DIR, time.time())

    ocr = photo_vision.PhotoVision(api, log, idle_seconds, _pending, OCR_STATE_FILE, "고객방 사진", before=_before)
    return queue, skip, ocr
