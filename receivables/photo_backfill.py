"""지난 30일 KF 고객방 사진 속 송장번호 읽기 → 사이트 고객 요청·송장 장부 (2026-12-16).

Leo: "아마 사진을 인식을 안 해서 3개밖에 없다고 하는 거 아니야?" - 맞다. 30일치(reqlog_upload)는 글만 올렸고,
고객방 사진 읽기(customer_photos)는 2026-12-16 업데이트 뒤 '새로 온 사진'만 읽는다. 그래서 지난 사진을 따로 읽는다.

  - 사진: 밤 서랍 받기(drawer_files)·file_watch 가 Leo-Brain raw/카카오톡/_파일/YYYY-MM-DD/ 에 모아 둔
    KakaoTalk_YYYYMMDD_HHMMSS*.jpg|png. 이름의 시각 = 보낸 시각(이 PC 시계). 다만 어느 방 사진인지는 파일에 없다.
  - 방 찾기: 같은 날 밤 전체 읽기 대화(raw/카카오톡/_대화/YYYY-MM-DD.md, 정확함)에서 '사진'·'사진 3장' 줄의 방·시각을 모아
    사진 시각과 같은 분(앞뒤 1분)에 사진을 올린 방이 이름에 KF 가 들어간 방 하나뿐일 때만 그 방으로 본다(애매하면 읽지 않음).
  - 읽기: 사이트(Claude)가 사진을 보고 무엇인지·송장번호를 장부에(photo_vision, action=photo_read). 송장 없는 사진도 '사진 기록'으로.
  - PC 를 안 쓸 때만, 한 번에 3장씩. 다 읽은 사진은 logs/photo_backfill.json 에 기억. 끄기: .env KF_PHOTO_BACKFILL=0.
순수 함수(photo_minutes, match_room)는 tests/test_photo_backfill.py.
"""
from __future__ import annotations

import datetime as dt
import os
from pathlib import Path
from typing import Callable

from . import customer_photos, reqlog_upload, songjang_ocr

ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT / "logs" / "photo_backfill.json"
DAYS = 30
IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png")


def photo_minutes(day_text: str, day: dt.date) -> dict[str, set[str]]:
    """밤 전체 읽기 날짜 파일 → {'YYYY-MM-DD HH:MM': {사진을 올린 KF 방}}."""
    out: dict[str, set[str]] = {}
    for m in reqlog_upload.day_messages(day_text, day):  # KF 방만
        if customer_photos.is_photo_preview(m["text"].split("\n")[0]):
            out.setdefault(m["at"][:16], set()).add(m["room"])
    return out


def match_room(sent_at: str, minutes: dict[str, set[str]]) -> str | None:
    """사진 보낸 시각 'YYYY-MM-DD HH:MM:SS' → 같은 분(앞뒤 1분)에 사진을 올린 KF 방이 하나면 그 방."""
    try:
        t = dt.datetime.strptime(sent_at[:16], "%Y-%m-%d %H:%M")
    except ValueError:
        return None
    rooms: set[str] = set()
    for d in (-1, 0, 1):
        rooms |= minutes.get((t + dt.timedelta(minutes=d)).strftime("%Y-%m-%d %H:%M"), set())
    rooms = {r for r in rooms if customer_photos.want_room(r, 0, customer_photos.parse_skip(os.getenv("KF_CUSTOMER_PHOTO_SKIP")))}
    return next(iter(rooms)) if len(rooms) == 1 else None


def backfill_todo(raw: Path, done_names: set[str], today: dt.date, days: int = DAYS,
                  stats: dict | None = None) -> list[tuple[str, Path]]:
    """[(방, 사진)] 아직 안 읽은 지난 사진 중 방을 확실히 아는 것, 새것부터.
    stats 를 주면 보낸 날짜별로 {사진, 이미읽음, 대화파일없음, 방못찾음, 읽을것} 수와 폴더 오류를 채운다(원인 찾기용)."""
    st = stats if stats is not None else {}

    def bump(day: str, key: str) -> None:
        st.setdefault(day, {}).setdefault(key, 0)
        st[day][key] += 1
    files_root = raw / "카카오톡" / "_파일"
    talk_root = raw / "카카오톡" / "_대화"
    if not files_root.is_dir():
        return []
    lo = today - dt.timedelta(days=days)
    minutes_cache: dict[dt.date, dict[str, set[str]]] = {}
    out: list[tuple[str, str, Path]] = []
    for folder in files_root.iterdir():
        try:
            fday = dt.date.fromisoformat(folder.name[:10])
        except ValueError:
            continue
        if not folder.is_dir() or fday < lo:
            continue
        try:
            entries = list(folder.iterdir())
        except OSError as exc:
            st.setdefault("_오류", []).append(f"{folder.name}: {type(exc).__name__}")
            continue
        for p in entries:
            try:
                if not p.is_file() or p.suffix.lower() not in IMAGE_SUFFIXES:
                    continue
            except OSError:
                continue
            sent = songjang_ocr.photo_time(p)
            if not sent:
                continue
            day = dt.date.fromisoformat(sent[:10])
            if day < lo:
                continue
            k = day.isoformat()[5:]
            bump(k, "사진")
            if p.stem in done_names:
                bump(k, "이미읽음")
                continue
            if day not in minutes_cache:
                f = talk_root / f"{day.isoformat()}.md"
                try:
                    minutes_cache[day] = photo_minutes(f.read_text(encoding="utf-8", errors="replace"), day) if f.is_file() else None
                except OSError as exc:
                    st.setdefault("_오류", []).append(f"_대화/{day}: {type(exc).__name__}")
                    minutes_cache[day] = None
            mins = minutes_cache[day]
            if mins is None:
                bump(k, "대화파일없음")
                continue
            room = match_room(sent, mins)
            if room:
                bump(k, "읽을것")
                out.append((sent, room, p))
            else:
                bump(k, "방못찾음")
    out.sort(key=lambda x: x[0], reverse=True)
    return [(room, p) for _s, room, p in out]


def summarize(stats: dict, raw: Path) -> str:
    """backfill_todo stats → '12-10 사진148 이미읽음0 방못찾음3 읽을것145 | …' (새 날짜부터)."""
    parts = []
    for day in sorted((k for k in stats if not k.startswith("_")), reverse=True):
        c = stats[day]
        parts.append(day + " " + " ".join(f"{k}{v}" for k, v in c.items()))
    if stats.get("_오류"):
        parts.append("오류 " + ", ".join(stats["_오류"][:5]))
    return (" | ".join(parts) or f"사진 없음({raw / '카카오톡' / '_파일'})")[:900]


def make(api, log: Callable[[str], None], idle_seconds: Callable[[], float]):
    """agent.py 용. 꺼져 있거나 Leo-Brain 이 없으면 None."""
    if os.getenv("KF_PHOTO_BACKFILL", "1").strip() in ("0", "off", "false"):
        return None

    from . import photo_vision
    from .file_watch import BRAIN_RAW
    raw = Path(os.getenv("KF_BRAIN_RAW_DIR") or BRAIN_RAW)

    last_report = [0.0]

    def _pending(done_names: set) -> list:
        stats: dict = {}
        todo = backfill_todo(raw, done_names, dt.date.today(), stats=stats)
        # 2026-12-16 12-09~12-12 사진이 목록에 안 들어오는 원인 찾기 - 1시간에 한 번 날짜별 수를 기록에 남긴다
        import time as _t
        if _t.time() - last_report[0] >= 3600:
            last_report[0] = _t.time()
            log("📷 지난 고객방 사진 찾기: " + summarize(stats, raw))
        return todo

    # PC 를 안 쓸 때 20초마다 10장(약 30장/분) - 8일치 수백 장을 한두 시간 안에. 사이트 하루 한도가 넘으면 1시간 쉰다.
    return photo_vision.PhotoVision(api, log, idle_seconds, _pending, STATE_FILE, "지난 고객방 사진", every=20, per_pass=10)
