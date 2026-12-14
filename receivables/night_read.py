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

밀린 날 채우기(2026-12-14 Leo "내 카톡 전부, 빠진 데 없이"):
  - 실패한 밤은 '끝남'으로 적지 않는다. 같은 밤에 1시간 간격으로 3번까지 다시 해 보고, 그래도 안 되면 다음 밤이 이어받는다.
  - 방마다 '어느 날까지 적었는지'(logs/night_rooms.json)를 기억한다. '대화 내용 저장' txt 에는 그 방의 대화가 처음부터
    다 들어 있으므로, 방을 한 번 열면 마지막으로 적은 날 다음 날부터 어제까지를 한꺼번에 날짜 파일에 보탠다.
    저장한 그 날(자정 이후 대화)은 아직 끝나지 않은 날이라 적지 않고 다음에 열 때 적는다.
  - 밤을 놓쳤으면 채팅 목록에서 그만큼 더 예전 날짜 방까지 본다(기본 최대 7일, KF_NIGHT_CATCHUP_DAYS).
    이미 그 날까지 적은 방은 열지 않는다. 하룻밤에 여는 방은 KF_NIGHT_MAX_ROOMS(기본 120)개까지.
  - 날짜 파일에 같은 방 제목('## 방')이 이미 있으면 다시 적지 않는다(raw 는 덧붙이기만).
  - _전체 에 파일이 없는 방(전체 백업이 끝난 뒤 생긴 방, 백업이 놓친 방)을 열면 그 txt 전체도 _전체 에 남긴다.
  - 처음 한 번, 이미 받아 둔 _전체/*.txt 에서 빠진 날짜를 채운다(카톡 창을 열지 않음).

검토에서 고친 것(2026-12-14d):
  - 첫 방에서 저장 창이 안 떠 멈춘 실패, Leo-Brain 에 못 적은 실패는 그 방의 실패 횟수로 세지 않는다(note_failed count=False).
    같은 밤에 다른 방이 저장되면 그때 센다(charge_held). 저장이 며칠 안 되는 동안 맨 위 방들이 '그만둔 방'이 되지 않게.
  - 방 이름이 바뀐 방: 처음 보는 제목의 대화가 다른 제목으로 이미 적혀 있고(find_twin) 예전 제목의 _전체 파일과
    대화 첫머리가 같으면(same_history) 그 날은 다시 적지 않는다.
  - 받은 txt 가 그 방의 온전한 저장본일 때만 적는다(export_problem: 머리말·방 이름 확인, 다 쓰인 파일만).
  - 하룻밤 방 수 한도와 결과 한 줄은 그 밤 전체로 센다(night_read.json 의 kakao_opened / kakao_saved / kakao_days …).
  - 광고방(600명 이상)은 밤 읽기에서 전처럼 어제 대화만 적고 _전체 에는 남기지 않는다.

순수 함수(day_section, recent_label, separator_date, merge_pages, viber_day_lines, split_days, label_day,
needs_export, past_since, catchup_since, same_room, has_section 등)는 tests/test_night_read.py, tests/test_night_catchup.py.
"""
from __future__ import annotations

import dataclasses
import datetime as dt
import hashlib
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
ROOMS_FILE = ROOT / "logs" / "night_rooms.json"  # 방마다 어느 날까지 적었는지(밀린 날 채우기)


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "") or default)
    except ValueError:
        return default


CATCHUP_DAYS = max(1, _env_int("KF_NIGHT_CATCHUP_DAYS", 7))  # 놓친 밤을 며칠 전까지 되짚을지
MAX_NIGHT_ROOMS = max(1, _env_int("KF_NIGHT_MAX_ROOMS", 120))  # 하룻밤 '어제 방 읽기'가 여는 방 수 한도
MAX_TRIES = 3  # 실패한 밤 읽기를 같은 밤에 다시 해 보는 횟수(매번 첫 방 하나만 열고 멈추므로 방 3개까지)
RETRY_MINUTES = 60
ROOM_GIVE_UP = 3  # 한 방이 이만큼의 밤 동안 계속 실패하면 더 열지 않고 결과 줄에만 적는다
SEED_TRIES = 3  # _전체 파일에서 채우기: 못 읽은 파일만 밤마다 한 번씩, 이만큼의 밤까지 다시 읽어 본다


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
    n = 1
    while path.exists():  # 같은 날 세 번째부터는 ' 2', ' 3' 을 붙인다(있는 파일은 절대 덮어쓰지 않음 - 2026-12-14)
        path = folder / (f"{safe_title(title)} {today.isoformat()}" + (f" {n}" if n > 1 else "") + ".txt")
        n += 1
    with path.open("x", encoding="utf-8", newline="") as f:  # newline="": 줄 끝(CRLF)을 그대로(전에는 CR 이 두 번 들어갔다)
        f.write(text)
    return path


def safe_title(title: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title).strip()[:80] or "방"


# ───────────── 밀린 날 채우기(2026-12-14) - 순수 함수 ─────────────
SAVED_AT_RE = re.compile(r"(?:저장한\s*날짜|Date Saved)\s*:\s*(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?")
TITLE_TAIL_RE = re.compile(r"\s*님과\s*카카오톡\s*대화\s*$")
ISO_LABEL_RE = re.compile(r"^(\d{4})\s*[-.]\s*(\d{1,2})\s*[-.]\s*(\d{1,2})\.?$")
KO_LABEL_RE = re.compile(r"^(\d{1,2})\s*월\s*(\d{1,2})\s*일$")


def normalise_export(text: str) -> str:
    """줄 끝을 \n 하나로. 예전 _전체 파일은 줄 끝이 CR CR LF 라서 그대로 나누면 줄마다 빈 줄이 낀다."""
    return re.sub(r"\r+\n", "\n", text or "").replace("\r", "\n")


def export_saved_at(text: str) -> dt.datetime | None:
    """txt 머리의 '저장한 날짜 : 2026-12-14 00:42:37'. 없으면 None."""
    for line in normalise_export((text or "")[:2000]).split("\n")[:6]:
        m = SAVED_AT_RE.search(line)
        if m:
            try:
                return dt.datetime(*(int(x) for x in m.groups(default="0")))
            except ValueError:
                return None
    return None


def export_title(text: str, fallback: str = "") -> str:
    """txt 첫 줄 '<방> 님과 카카오톡 대화' 의 방 이름. 못 읽으면 fallback(파일 이름 등)."""
    for line in normalise_export((text or "")[:2000]).split("\n")[:3]:
        line = line.strip("\ufeff \t")
        if line:
            return TITLE_TAIL_RE.sub("", line).strip() or fallback
    return fallback


def split_days(text: str) -> dict[dt.date, list[str]]:
    """'대화 내용 저장' txt 전체를 날짜별 줄로. day_section 을 날마다 부른 것과 같다(대화 없는 날은 없음)."""
    out: dict[dt.date, list[str]] = {}
    cur: list[str] | None = None
    for line in normalise_export(text).split("\n"):
        m = DAY_HEAD_RE.match(line.strip())
        if m:
            try:
                cur = out.setdefault(dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3))), [])
            except ValueError:
                cur = None
            continue
        if cur is not None:
            cur.append(line.rstrip())
    for lines in out.values():
        while lines and not lines[-1].strip():
            lines.pop()
    return {d: lines for d, lines in out.items() if lines}


def days_to_write(sections: dict[dt.date, list[str]], through: dt.date | None, floor: dt.date,
                  upto: dt.date) -> list[dt.date]:
    """이번에 날짜 파일에 보탤 날. 그 방을 적은 마지막 날(through) 다음 날부터, 처음 보는 방이면 floor 부터, upto 까지."""
    return sorted(d for d, lines in sections.items()
                  if lines and d <= upto and (d > through if through is not None else d >= floor))


def section_titles(day_file_text: str) -> set[str]:
    """날짜 파일에 이미 적힌 방 제목들. append_room 이 쓰는 모양('## 방' / 빈 줄 / ```)만 제목으로 본다
    (대화 내용 안에 '## ' 로 시작하는 줄이 있어도 제목으로 잘못 보지 않게)."""
    lines = normalise_export(day_file_text).split("\n")
    return {ln[3:].strip() for i, ln in enumerate(lines)
            if ln.startswith("## ") and [x.strip() for x in lines[i + 1:i + 3]] == ["", "```"]}


def has_section(day_file_text: str, title: str) -> bool:
    return (title or "").strip() in section_titles(day_file_text)


SENDER_RE = re.compile(r"^\[[^\]]*\]\s*(?=\[)")  # '[보낸 사람] [오후 2:16] 말' 의 보낸 사람


def body_key(lines: list[str]) -> str:
    """그 날 대화의 지문. 보낸 사람 이름은 뺀다(상대 이름이 바뀌어 방 제목이 달라진 1:1 방도 같은 대화로 알아보게)."""
    norm = [SENDER_RE.sub("", (ln or "").rstrip()) for ln in lines]
    while norm and not norm[-1]:
        norm.pop()
    return hashlib.sha1("\n".join(norm).encode("utf-8", "replace")).hexdigest()


def section_bodies(day_file_text: str) -> dict[str, list[str]]:
    """날짜 파일에 적힌 방 제목 → 그 방의 대화 줄(append_room 이 쓴 ``` 사이). 같은 제목이 두 번이면 첫 번째."""
    lines = normalise_export(day_file_text).split("\n")
    heads = [i for i, ln in enumerate(lines)
             if ln.startswith("## ") and [x.strip() for x in lines[i + 1:i + 3]] == ["", "```"]]
    out: dict[str, list[str]] = {}
    for n, i in enumerate(heads):
        chunk = lines[i + 3:heads[n + 1] if n + 1 < len(heads) else len(lines)]
        ends = [k for k, ln in enumerate(chunk) if ln.strip() == "```"]
        out.setdefault(lines[i][3:].strip(), chunk[:ends[-1]] if ends else chunk)
    return out


def find_twin(title: str, sections: dict[dt.date, list[str]], days: list[dt.date],
              bodies: Callable[[dt.date], dict[str, str]]) -> tuple[str | None, set[dt.date]]:
    """처음 보는 제목의 대화가 다른 제목으로 이미 적혀 있는지(방 이름이 바뀐 방). 반환 (예전 제목, 이미 적힌 날들).
    bodies(날) = 그 날 파일의 {제목: body_key}. 빠뜨리는 것이 두 번 적는 것보다 나쁘므로 확실할 때만 후보로 본다:
    같은 대화가 꼭 한 제목에만 있고, 날마다 같은 제목이고, 그 제목이 이 날들에 다른 내용으로 적힌 적이 없을 때.
    여러 방에 똑같이 보낸 공지일 수도 있으므로, 부른 쪽(write_room_days)이 두 방의 대화 첫머리가 같은지
    (same_history) 한 번 더 확인한 뒤에야 같은 방으로 친다."""
    found: dict[dt.date, str] = {}
    for d in days:
        key = body_key(sections[d])
        others = [t for t, k in bodies(d).items() if k == key and t != title]
        if len(others) > 1:
            return None, set()
        if others:
            found[d] = others[0]
    if len(set(found.values())) != 1:
        return None, set()
    old = next(iter(found.values()))
    if any(d not in found and old in bodies(d) for d in days):
        return None, set()
    return old, set(found)


def history_head(text: str, n: int = 30) -> list[str]:
    """'대화 내용 저장' txt 의 첫 날짜 줄부터 빈 줄 아닌 n 줄(보낸 사람 이름은 뺌) - 그 방 대화의 첫머리."""
    out: list[str] = []
    for line in normalise_export(text).split("\n"):
        if not out and not DAY_HEAD_RE.match(line.strip()):
            continue
        if line.strip():
            out.append(SENDER_RE.sub("", line.rstrip()))
            if len(out) >= n:
                break
    return out


def same_history(text: str, old_text: str) -> bool:
    """두 저장본이 같은 방의 것인지: 대화 첫머리가 같다(이름만 바뀐 방은 처음부터의 대화가 그대로다)."""
    a, b = history_head(text), history_head(old_text)
    k = min(len(a), len(b))
    return k >= 4 and a[:k] == b[:k]


def read_head(path: Path, size: int = 131072) -> str:
    """파일 앞부분만(없거나 못 읽으면 ''). 잘린 마지막 줄은 버린다."""
    try:
        with path.open("rb") as f:
            raw = f.read(size)
    except OSError:
        return ""
    text = raw.decode("utf-8-sig", errors="replace")
    return text.rsplit("\n", 1)[0] if len(raw) >= size else text


def export_problem(text: str, title: str) -> str:
    """방금 받은 '대화 내용 저장' txt 가 이 방의 온전한 저장본이 아니면 그 까닭(괜찮으면 '').
    빈 파일·쓰다 만 파일·다른 방의 파일을 '저장함'으로 적으면 그 날들이 다시는 채워지지 않는다."""
    if not (text or "").strip():
        return "빈 파일"
    if export_saved_at(text) is None:
        return "머리말(저장한 날짜)이 없음"
    got = re.sub(r"\s+", "", export_title(text))
    if got != re.sub(r"\s+", "", title or ""):
        return f"다른 방의 파일로 보임('{export_title(text)[:40]}')"
    return ""


def label_day(label: str, today: dt.date) -> dt.date | None:
    """채팅 목록의 시간 글자 → 마지막 대화 날짜. 시각만 있으면 오늘. 모르는 글자는 None."""
    t = re.sub(r"\s+", " ", (label or "").strip())
    if not t:
        return None
    if CLOCK_RE.match(t) or t in ("오늘", "Today"):
        return today
    if t in ("어제", "Yesterday", "yesterday"):
        return today - dt.timedelta(days=1)
    if t == "그저께":
        return today - dt.timedelta(days=2)
    try:
        m = ISO_LABEL_RE.match(t)
        if m:
            return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        m = KO_LABEL_RE.match(t)
        if m:
            d = dt.date(today.year, int(m.group(1)), int(m.group(2)))
            return d if d <= today else dt.date(today.year - 1, d.month, d.day)
    except ValueError:
        return None
    return None


def needs_export(last_day: dt.date | None, through: dt.date | None, since: dt.date, yesterday: dt.date) -> bool:
    """이 방을 열어야 하는지. last_day = 목록 글자로 본 마지막 대화 날, through = 그 방을 이미 적은 마지막 날(모르면 None),
    since = 이번 밤에 되짚는 첫 날. 어제까지만 적으므로 오늘 새벽 대화만 새로 생긴 방은 열지 않는다."""
    if last_day is None or last_day < since:
        return False
    return through is None or min(last_day, yesterday) > through


def past_since(rows, page: int, since: dt.date, today: dt.date) -> bool:
    """목록을 더 내려볼 필요가 없는지: 둘째 쪽부터, 화면 아래쪽 두 방이 모두 since 보다 예전이면 끝.
    (첫 쪽은 맨 위 고정 방이 예전 날짜일 수 있고, 날짜 글자 하나를 잘못 읽어도 멈추지 않게 두 줄을 본다)"""
    days = [label_day(r.time_label, today) for r in rows if r.time_label]
    tail = days[-2:]
    return page > 0 and len(tail) == 2 and all(d is not None and d < since for d in tail)


def catchup_since(covered: dt.date | None, failed_days: list[dt.date], today: dt.date,
                  bound: int = CATCHUP_DAYS) -> dt.date:
    """이번 밤에 되짚을 첫 날. covered = 목록을 끝까지 다 본 마지막 날. 실패해서 다시 열 방이 있으면 그 날까지 당긴다.
    아무리 밀려도 bound 일 전까지만(그보다 예전 날은 그 방을 다음에 열 때 방별 기록으로 채워진다)."""
    yesterday = today - dt.timedelta(days=1)
    lo = today - dt.timedelta(days=bound)
    base = covered + dt.timedelta(days=1) if covered is not None else lo
    for d in failed_days:
        base = min(base, d)
    return max(lo, min(base, yesterday))


def page_cap(extra_days: int) -> int:
    """목록을 몇 쪽까지 내려볼지: 평소 40쪽, 밀린 하루마다 15쪽 더, 많아야 150쪽."""
    return min(150, MAX_LIST_PAGES + 15 * max(0, extra_days))


def same_room(row_name: str, title: str) -> bool:
    """목록에서 읽은 이름(OCR)과 열린 창 제목이 같은 방인지. 목록이 한 줄 밀려 옆 방이 열렸거나
    미리보기 줄을 방 이름으로 읽은 경우를 가려낸다(2026-12-14: 전체 백업에서 이런 줄이 '저장함'으로 잘못 적혔다)."""
    from .room_names import UNSURE, jamo, similarity
    a, b = jamo((row_name or "").replace(UNSURE, "")), jamo(title or "")
    if not a or not b:
        return False
    if a == b:
        return True
    cut = jamo(re.sub(r"\s*(\.{2,}|…)\s*$", "", (row_name or "").replace(UNSURE, "")))
    if cut != a and len(cut) >= 4:  # 목록에서 '...' 로 잘린 이름
        return b.startswith(cut) or similarity(cut, b[:len(cut)]) >= 0.85
    return similarity(a, b) >= 0.8


def sure_same_room(row_name: str, title: str, known, margin: float = 0.05) -> bool:
    """목록 이름을 그 창 제목의 다른 이름으로 기억해도 되는지. same_room 만으로는 이름이 비슷한 옆 거래처 방을
    가르지 못한다(진짜 방 이름 406개 중 222개가 비슷한 짝이 있다). 글자가 똑같거나, 아는 제목(known) 가운데
    이 제목만 뚜렷하게 가까울 때만 참. 아니면 한 번 더 열어 같은 방이 열리는지 확인한다(maybe / rows)."""
    from .room_names import UNSURE, jamo, similarity
    if not same_room(row_name, title):
        return False
    name = (row_name or "").replace(UNSURE, "")
    a, b = jamo(name), jamo(title)
    if a == b:
        return True
    cut = jamo(re.sub(r"\s*(\.{2,}|…)\s*$", "", name))
    clipped = cut != a and len(cut) >= 4
    score = similarity(cut, b[:len(cut)]) if clipped else similarity(a, b)
    for other in known:
        o = jamo(other or "")
        if not o or o == b:
            continue
        if o == a or (similarity(cut, o[:len(cut)]) if clipped else similarity(a, o)) >= score - margin:
            return False
    return True


def may_retry(tries: int, retry_at: dt.datetime | None, now: dt.datetime, max_tries: int = MAX_TRIES) -> bool:
    """실패한 밤 읽기를 지금 다시 해 봐도 되는지: 그 날 몫으로 max_tries 번까지, 실패 뒤 RETRY_MINUTES 분은 쉰다."""
    return tries < max_tries and (retry_at is None or now >= retry_at)


def note_failed(failed: dict, name: str, since: dt.date, why: str, tonight: dt.date, count: bool = True) -> None:
    """못 저장한 방을 기억한다. n = 실패한 밤 수(같은 밤에 여러 번 실패해도 한 번), since = 채워야 할 첫 날.
    count=False: 그 방 탓인지 아직 모르는 실패(저장 창이 아예 안 뜨는 밤, Leo-Brain 에 못 적는 밤). 오늘 밤에는 그 줄을
    다시 열지 않게 last 만 적고 n 은 올리지 않는다. 같은 밤에 다른 방이 저장되면 charge_held 가 그때 센다
    (2026-12-14: 12-10~12-13 처럼 Ctrl+S 가 며칠 안 먹으면 맨 위 방들이 3밤 실패로 '그만둔 방'이 되어 버렸다)."""
    f = failed.get(name)
    if not isinstance(f, dict):
        f = failed[name] = {"since": since.isoformat(), "n": 0, "last": "", "first": tonight.isoformat()}
    if f.get("last") != tonight.isoformat():
        f["last"] = tonight.isoformat()
        if count:
            f["n"] = int(f.get("n", 0)) + 1
            f.pop("held", None)
        else:
            f["held"] = tonight.isoformat()
    f["why"] = why
    f["since"] = min(str(f.get("since") or since.isoformat()), since.isoformat())


def charge_held(failed: dict, tonight: dt.date) -> None:
    """오늘 밤 다른 방은 저장이 됐다 = 저장 기능은 멀쩡하다. 세지 않고 미뤄 둔 오늘 밤 실패를 그 방의 실패로 센다."""
    for f in failed.values():
        if isinstance(f, dict) and f.get("held") == tonight.isoformat():
            f["n"] = int(f.get("n", 0)) + 1
            del f["held"]


def skip_failed(f: dict | None, tonight: dt.date) -> bool:
    """실패했던 방을 오늘 밤에는 열지 않을지: 오늘 밤 이미 실패했거나 ROOM_GIVE_UP 밤 동안 실패한 방."""
    return bool(f) and (int(f.get("n", 0)) >= ROOM_GIVE_UP or f.get("last") == tonight.isoformat())


def prune_failed(failed: dict, tonight: dt.date, bound: int = CATCHUP_DAYS) -> None:
    """되짚는 범위를 벗어난 실패 기록, 이틀 지난 '다른 방이 열림' 기록(미리보기 줄을 이름으로 읽은 것 등)을 지운다."""
    lo = (tonight - dt.timedelta(days=bound)).isoformat()
    old = (tonight - dt.timedelta(days=1)).isoformat()
    for name in list(failed):
        f = failed[name]
        if not isinstance(f, dict) or str(f.get("since", "")) < lo or (
                f.get("why") == "other_room" and str(f.get("first", "")) < old):
            del failed[name]


def failed_days(failed: dict, tonight: dt.date) -> list[dt.date]:
    """다시 열어 볼 방(아직 포기하지 않은 방)이 채워야 할 첫 날들."""
    out: list[dt.date] = []
    for f in failed.values():
        if isinstance(f, dict) and int(f.get("n", 0)) < ROOM_GIVE_UP:
            try:
                out.append(dt.date.fromisoformat(str(f.get("since"))))
            except ValueError:
                pass
    return out


def find_default_export(tmp_dir: Path, since_ts: float) -> Path | None:
    """우리가 준 파일 이름이 저장 창에 안 먹혀 카톡 기본 이름(KakaoTalk_날짜_시각.txt)으로 저장된 파일.
    2026-12-14 01:07: 저장은 됐는데 이름이 달라 '저장 파일이 생기지 않았습니다'로 버려졌다. since_ts 뒤에 생긴 것만."""
    best: tuple[float, Path] | None = None
    try:
        for p in tmp_dir.glob("KakaoTalk_*.txt"):
            m = p.stat().st_mtime
            if m >= since_ts and (best is None or m > best[0]):
                best = (m, p)
    except OSError:
        return None
    return best[1] if best else None


def audit_backfill(saved: list[str], file_stems: set[str]) -> tuple[list[str], list[str]]:
    """전체 백업의 '저장함' 목록을 _전체 파일과 대조한다. 반환 (믿을 수 있는 이름, 파일이 없어 다시 봐야 할 이름).
    예전 목록은 창 제목과 그 줄의 목록 이름을 차례로 함께 적었다. 파일이 있는 제목과, 바로 앞 제목과 같은 방으로
    보이는 목록 이름만 믿는다(다른 방 이름이 잘못 적힌 줄은 다시 열어 본다)."""
    stems = {re.sub(r"\s\d{4}-\d{2}-\d{2}( \d+)?$", "", s) for s in file_stems} | set(file_stems)
    keep: list[str] = []
    again: list[str] = []
    last_title = ""
    for name in saved:
        if safe_title(name) in stems:
            keep.append(name)
            last_title = name
        elif last_title and same_room(name, last_title):
            keep.append(name)
        else:
            again.append(name)
    return keep, again


def full_exists(folder: Path, title: str) -> bool:
    """그 방의 대화 전체 txt 가 _전체 에 이미 있는지."""
    try:
        return (folder / f"{safe_title(title)}.txt").exists()
    except OSError:
        return True  # 확인하지 못하면 있다고 본다(같은 방을 밤마다 다시 남기지 않게)


@dataclasses.dataclass
class ReadResult:
    """카톡 밤 읽기 한 번의 결과 - 결과 한 줄(catchup_text)과 '끝남' 판단에 쓴다."""
    saved: int = 0  # 대화를 저장한 방
    opened: int = 0  # 연 방(이미 적은 방·실패 포함)
    days: dict = dataclasses.field(default_factory=dict)  # 날짜 → 그 날 파일에 보탠 방 수
    full: int = 0  # _전체 에 처음 남긴 방
    failed: list = dataclasses.field(default_factory=list)  # 이번에 못 저장한 방(목록 이름)
    gave_up: list = dataclasses.field(default_factory=list)  # 여러 밤 실패해 더 열지 않는 방
    mismatch: int = 0  # 목록 이름과 다른 방이 열린 줄(다음 밤에 다시 확인)
    no_time: int = 0  # 시간 글자를 못 읽어 건너뛴 줄
    complete: bool = False  # 되짚을 날짜까지 목록을 다 봤는지
    why: str = ""  # 다 못 본 까닭: time(06:00) / cap(방 수 한도) / pages(쪽 수 한도) / blank(목록을 못 읽음)
    since: dt.date | None = None
    gap_days: int = 0  # 되짚는 범위(CATCHUP_DAYS)보다 더 밀려 있던 날 수


WHY_TEXT = {"time": "밤 읽기 시간이 끝남", "cap": f"하룻밤 한도 {MAX_NIGHT_ROOMS}개 방을 채움",
            "pages": "채팅 목록이 길어 끝까지 못 내려감", "blank": "채팅 목록 글자를 읽지 못함"}


def _md(d: dt.date) -> str:
    return f"{d.month}/{d.day}"


def catchup_text(res: ReadResult, day: dt.date) -> str:
    """밤 읽기 결과 한 줄(로그·날짜 파일·앱에 그대로 보인다): 몇 개 방, 어느 날짜를 채웠는지, 못 한 것."""
    if res.saved:
        text = f"카톡 {res.saved}개 방 저장"
        if res.days:
            text += "(" + ", ".join(f"{_md(d)} {n}개 방" for d, n in sorted(res.days.items(), reverse=True)) + ")"
        else:
            text += "(새로 적을 날짜 없음)"
    else:
        text = "카톡 0개 방 저장 - 새로 남길 대화가 있는 방이 없음" if res.complete and not res.failed else "카톡 0개 방 저장"
    if res.since is not None and res.since < day:
        text += f" · 밀린 날 {_md(res.since)}부터 되짚음"
    if res.gap_days > 0:
        text += f" · {res.gap_days}일이 더 밀려 있었지만 최근 {CATCHUP_DAYS}일만 살핌(더 예전 날은 그 방을 다음에 열 때 채움)"
    if res.full:
        text += f" · 전체 백업에 없던 방 {res.full}개는 대화 전체도 남김"
    if res.failed:
        text += f" · 실패 {len(res.failed)}개 방(다음 밤에 다시): " + ", ".join(res.failed[:5]) + (" 등" if len(res.failed) > 5 else "")
    if res.gave_up:
        text += f" · {ROOM_GIVE_UP}밤 계속 실패해 그만둔 방 {len(res.gave_up)}개: " + ", ".join(res.gave_up[:5])
    if res.mismatch:
        text += f" · 목록 이름과 창 제목이 다른 줄 {res.mismatch}개(다음 밤에 다시 확인)"
    if res.no_time:
        text += f" · 시간 글자를 못 읽어 건너뛴 줄 {res.no_time}개"
    if not res.complete:
        text += f" · 다 못 봄({WHY_TEXT.get(res.why, res.why or '중간에 멈춤')}) - 다음에 이어서"
    return text


def night_total(res: ReadResult, d: dict) -> ReadResult:
    """오늘 밤 전체의 결과. kakao_read 는 부를 때마다 새로 세므로, PC 사용으로 멈췄다 이어 하거나 1시간 뒤 다시 한 밤은
    마지막 토막만 남는다('30개 방을 저장한 밤'이 '0개 방'으로 적혔다). d = 그 밤의 상태(kakao_read 가 방마다 더해 둔 합계)."""
    days: dict[dt.date, int] = {}
    for k, n in (d.get("kakao_days") or {}).items():
        try:
            days[dt.date.fromisoformat(str(k))] = int(n)
        except (TypeError, ValueError):
            pass
    names = list(dict.fromkeys([*(d.get("kakao_failed") or []), *res.failed]))
    return dataclasses.replace(
        res, saved=max(res.saved, int(d.get("kakao_saved", 0) or 0)), opened=max(res.opened, int(d.get("kakao_opened", 0) or 0)),
        full=max(res.full, int(d.get("kakao_full", 0) or 0)), days=days or dict(res.days), failed=names)


def seed_text(days: dict, files: int, errors: int = 0) -> str:
    if not days:
        text = f"밀린 날 채우기: 받아 둔 전체 백업 파일 {files}개를 확인, 날짜 파일에 보탤 것이 없음"
    else:
        text = (f"밀린 날 채우기: 받아 둔 전체 백업 파일 {files}개에서 "
                + ", ".join(f"{_md(d)} {n}개 방" for d, n in sorted(days.items(), reverse=True))
                + " 을 날짜 파일에 보탬(카톡 창은 열지 않음)")
    return text + (f" · 못 읽은 파일 {errors}개(다음 밤에 다시)" if errors else "")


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


class RoomState:
    """방마다 날짜 파일에 어느 날까지 적었는지(밀린 날 채우기). 날짜로 지우지 않는다.
    rooms: {창 제목: {"through": "YYYY-MM-DD", "names": [목록에서 읽힌 이름들]}}
    maybe: {목록 이름: 창 제목} - 이름이 달라 한 번 더 확인할 짝. failed: {목록 이름: {since, n, last, first, why}}
    covered_through: 채팅 목록을 끝까지 다 본 마지막 날. seeded_full: _전체 파일에서 한 번 채웠는지."""

    def __init__(self, path: Path | None = None):
        self.path = path or ROOMS_FILE
        try:
            self.data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}
        if not isinstance(self.data, dict):
            self.data = {}
        for key in ("rooms", "maybe", "failed"):
            if not isinstance(self.data.get(key), dict):
                self.data[key] = {}
        self._alias: dict[str, str] = {}
        for title, r in self.data["rooms"].items():
            for name in (r.get("names") or []) if isinstance(r, dict) else []:
                self._alias[name] = title

    @staticmethod
    def _date(value) -> dt.date | None:
        try:
            return dt.date.fromisoformat(str(value))
        except ValueError:
            return None

    def through(self, title: str) -> dt.date | None:
        r = self.data["rooms"].get(title)
        return self._date(r.get("through")) if isinstance(r, dict) else None

    def title_of(self, name: str) -> str | None:
        """목록 이름 → 창 제목(제목 그대로이거나, 전에 그 이름으로 열렸던 방)."""
        return name if name in self.data["rooms"] else self._alias.get(name)

    def through_of(self, name: str) -> dt.date | None:
        title = self.title_of(name)
        return self.through(title) if title else None

    def set_through(self, title: str, day: dt.date) -> None:
        r = self.data["rooms"].setdefault(title, {})
        old = self._date(r.get("through"))
        if old is None or day > old:
            r["through"] = day.isoformat()

    def add_name(self, title: str, name: str) -> None:
        if not name or name == title:
            return
        r = self.data["rooms"].setdefault(title, {})
        names = r.setdefault("names", [])
        if name not in names:
            names.append(name)
        self._alias[name] = title

    @property
    def covered(self) -> dt.date | None:
        return self._date(self.data.get("covered_through"))

    def save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self.path)
        except OSError:
            pass


class DayBook:
    """날짜 파일(_대화/YYYY-MM-DD.md)에 이미 적힌 방 제목을 기억해, 같은 방·같은 날을 두 번 적지 않게 한다.
    있는 파일은 읽기만 하고 끝에 덧붙이기만 한다."""

    def __init__(self, folder: Path, label: str = "카톡"):
        self.folder = folder
        self.label = label
        self._keys: dict[dt.date, dict[str, str]] = {}  # 날 → {방 제목: 그 방 대화의 지문(body_key)}

    def bodies(self, day: dt.date) -> dict[str, str]:
        if day not in self._keys:
            path = self.folder / f"{day.isoformat()}.md"
            # 파일이 있는데 못 읽으면 OSError 를 그대로 올린다 - 모르는 채로 덧붙이면 같은 대화가 두 번 들어간다
            text = path.read_text(encoding="utf-8", errors="replace") if path.exists() else ""
            self._keys[day] = {t: body_key(b) for t, b in section_bodies(text).items()}
        return self._keys[day]

    def titles(self, day: dt.date) -> set[str]:
        return set(self.bodies(day))

    def add(self, day: dt.date, title: str, lines: list[str]) -> bool:
        title = (title or "").strip()
        if not lines or title in self.bodies(day):
            return False
        append_room(self.folder, day, title, lines, self.label)
        self._keys[day][title] = body_key(lines)
        return True

    def twin(self, title: str, sections: dict[dt.date, list[str]], days: list[dt.date]) -> tuple[str | None, set[dt.date]]:
        """처음 보는 제목의 대화가 다른 제목으로 이미 적혀 있는지(find_twin)."""
        return find_twin((title or "").strip(), sections, days, self.bodies)


def write_room_days(book: DayBook, title: str, text: str, rooms: RoomState, floor: dt.date,
                    now: dt.datetime, full_dir: Path | None = None) -> list[dt.date]:
    """방 하나의 '대화 내용 저장' txt 에서 아직 안 적은 날을 모두 날짜 파일에 보탠다. 반환: 이번에 보탠 날.
    저장한 그 날은 아직 끝나지 않은 날이라 적지 않는다. 먼저 파일에 적고 나서 '어느 날까지'를 올린다
    (그 사이에 꺼져도 DayBook 이 이미 적힌 제목을 보고 다시 적지 않는다)."""
    title = (title or "").strip()
    upto = (export_saved_at(text) or now).date() - dt.timedelta(days=1)
    sections = split_days(text)
    days = days_to_write(sections, rooms.through(title), floor, upto)
    same: set[dt.date] = set()
    if days and rooms.through(title) is None:
        # 처음 보는 제목 - 방 이름이 바뀐 방일 수 있다(단톡방 사람이 들고 남, 상대 이름·방 이름 바꿈). 예전 제목으로
        # 이미 적힌 날을 새 제목으로 또 적지 않는다(raw 는 고칠 수 없어 두 번 적히면 그대로 남는다).
        # 예전 제목의 _전체 파일과 대화 첫머리가 같을 때만(full_dir 를 모르거나 그 파일이 없으면 평소대로 적는다).
        old, same = book.twin(title, sections, days)
        if old and full_dir is not None and same_history(text, read_head(full_dir / f"{safe_title(old)}.txt")):
            rooms.data["rooms"].setdefault(title, {})["was"] = old
        else:
            same = set()
    written = [d for d in days if d not in same and book.add(d, title, sections[d])]
    rooms.set_through(title, upto)
    return written


def seed_from_full(full_dir: Path, book: DayBook, rooms: RoomState, today: dt.date, bound: int = CATCHUP_DAYS,
                   titles: list[str] | None = None, only: set[str] | None = None,
                   failed: list[str] | None = None) -> tuple[dict[dt.date, int], int, int]:
    """이미 받아 둔 _전체/*.txt(방별 대화 전체)로 빠진 날짜 파일을 채우고 방마다 '어느 날까지'를 적는다.
    화면은 건드리지 않고 파일만 읽는다. 반환 (날짜 → 보탠 방 수, 읽은 파일 수, 못 읽은 파일 수).
    titles = 전체 백업이 기억한 창 제목(파일 이름은 못 쓰는 글자가 바뀌어 있어서 정확한 제목을 여기서 찾는다).
    only = 이 파일 이름들만(지난번에 못 읽은 파일만 다시 볼 때). failed 에는 이번에 못 읽은 파일 이름을 담아 준다.
    머리말(저장한 날짜)이 없는 파일은 온전한 저장본인지 알 수 없어 건너뛴다 - '어느 날까지'를 적지 않으므로
    그 방은 밤 읽기가 평소처럼 열어서 채운다."""
    by_stem = {safe_title(t): t for t in (titles or [])}
    floor = today - dt.timedelta(days=bound)
    days: dict[dt.date, int] = {}
    files = errors = 0
    for path in sorted(full_dir.glob("*.txt")):
        if only is not None and path.name not in only:
            continue
        try:
            raw = path.read_bytes()
            saved_fallback = dt.datetime.fromtimestamp(path.stat().st_mtime)
        except OSError:
            errors += 1
            if failed is not None:
                failed.append(path.name)
            continue
        files += 1
        text = raw.decode("utf-8-sig", errors="replace")
        if export_saved_at(text) is None:
            continue
        stem = re.sub(r"\s\d{4}-\d{2}-\d{2}( \d+)?$", "", path.stem)
        title = by_stem.get(stem) or by_stem.get(path.stem) or export_title(text, stem)
        try:
            written = write_room_days(book, title, text, rooms, floor, saved_fallback, full_dir=full_dir)
        except OSError:
            errors += 1
            if failed is not None:
                failed.append(path.name)
            continue
        rooms.add_name(title, stem)
        for d in written:
            days[d] = days.get(d, 0) + 1
    return days, files, errors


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


class BadExport(Exception):
    """받은 '대화 내용 저장' txt 가 그 방의 온전한 저장본이 아님(export_problem) - 적지 않고 그 방을 실패로 둔다."""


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
        empty = (stats or {}).get("empty", 0) if name == "viber" else 0
        return f"{label} {n}개 방 저장" + (
            f" · {empty}개 방은 열었지만 그날 대화를 읽지 못함(자정 넘어 온 메시지뿐이거나 날짜 구분 글자 인식 실패)" if empty else "")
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
        self.rooms = RoomState()
        self._retry_at: dict[tuple[str, str], dt.datetime] = {}  # (날짜, kakao|viber) → 다시 해 볼 시각(도우미가 켜져 있는 동안만)
        self._brain_retry_at: dt.datetime | None = None
        self.drawer_on = os.getenv("KF_NIGHT_DRAWER", "1").strip() not in ("0", "false", "끔", "")
        self.drawer = None  # DrawerState - 처음 쓸 때 읽는다

    def in_window(self) -> bool:
        return self.enabled and self.start <= self.now().time() < self.end

    def due(self) -> dt.date | None:
        now = self.now()
        if not self.in_window():
            return None
        if self._brain_retry_at is not None and now < self._brain_retry_at:
            return None  # Leo-Brain 폴더가 없었다 - 잠시 뒤 다시 본다
        day = now.date() - dt.timedelta(days=1)
        d = self.state.day(day)
        return day if any(self._todo(day, d, name, now) for name in ("kakao", "viber")) else None

    def _todo(self, day: dt.date, d: dict, name: str, now: dt.datetime) -> bool:
        """그 날 몫의 카톡/바이버 읽기를 지금 해야 하는지. 실패한 밤은 '끝남'이 아니다(2026-12-14):
        1시간 쉬고 3번까지 다시 해 보고, 그래도 안 되면 끝남 없이 둔다(카톡은 다음 밤이 방별 기록으로 이어받는다)."""
        if d.get(f"{name}_done"):
            return False
        return may_retry(int(d.get(f"{name}_tries", 0) or 0), self._retry_at.get((day.isoformat(), name)), now)

    def maybe_run(self, user_busy: Callable[[], bool]) -> None:
        day = self.due()
        if user_busy():
            return
        if day is not None:
            self.run(day, timed=True)
        elif self.drawer_due():
            self.run_drawer()
        elif self.backfill_due():
            self.run_backfill()

    # ── 서랍 파일 받기(2026-12-10) - 파일 유효기간이 약 2주라 전체 방 백업보다 먼저 ──
    _drawer_failed: dt.date | None = None  # 실패한 날짜 - 그 날 밤만 쉬고 다음 밤에는 다시 한다(2026-12-14)

    def drawer_due(self) -> bool:
        if not (self.drawer_on and self.in_window()) or self._drawer_failed == self.now().date():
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
            self._drawer_failed = self.now().date()
            self.log(f"📎 서랍 파일 받기 실패: {type(exc).__name__}: {exc}")
        self.drawer.save()

    def backfill_due(self) -> bool:
        if not (self.backfill_on and self.in_window()) or self._backfill_failed == self.now().date():
            return False
        self._recheck_backfill()
        return not self.backfill.data["finished"]

    _backfill_failed: dt.date | None = None  # 같은 오류로 밤새 다시 시도하지 않게(그 날 밤만 쉰다)

    def _recheck_backfill(self) -> None:
        """끝난 전체 백업을 _전체 파일과 대조해, 파일이 없는데 '저장함'으로 적힌 이름을 빼고 한 바퀴 더 돌게 한다.
        방 수백 개를 다시 열어 보게 되므로(이미 파일이 있는 방은 열자마자 닫는다) .env 에
        KF_NIGHT_BACKFILL_RECHECK=1 을 적었을 때만, 한 번만 한다."""
        b = self.backfill.data
        if not b["finished"] or b.get("rechecked") or os.getenv("KF_NIGHT_BACKFILL_RECHECK", "").strip() not in ("1", "true", "켬"):
            return
        raw_env = os.getenv("KF_BRAIN_RAW_DIR")
        full = (Path(raw_env) if raw_env else BRAIN_RAW) / "카카오톡" / "_전체"
        try:
            stems = {p.stem for p in full.glob("*.txt")}
        except OSError:
            return
        if not stems:
            return
        keep, again = audit_backfill(b["saved"], stems)
        b["saved_before_recheck"] = list(b["saved"])
        b["saved"] = keep
        b["rechecked"] = True
        b["finished"] = False
        b["passes"] = 0
        self.backfill.save()
        self.log(f"🌙 전체 방 백업 다시 확인: '저장함' {len(keep) + len(again)}개 이름 중 파일이 확인된 것 {len(keep)}개, "
                 f"확인 안 된 이름 {len(again)}개 - 그 줄들을 다시 열어 봅니다.")

    def run_backfill(self, tick: Callable[[], int] | None = None) -> None:
        raw_env = os.getenv("KF_BRAIN_RAW_DIR")
        raw = Path(raw_env) if raw_env else BRAIN_RAW
        if not raw.is_dir():
            self._backfill_failed = self.now().date()
            return
        if tick is None:
            from .user_activity import last_input_tick as tick
        guard = Guard(tick)
        b = self.backfill.data
        self.log(f"🌙 전체 방 백업: 지금까지 {len(b['saved'])}개 방 저장, 이어서 합니다(광고방 {AD_ROOM_MEMBERS}명 이상 제외).")
        kakao_dir = raw / "카카오톡" / "_대화"
        book = DayBook(kakao_dir)
        floor = self.now().date() - dt.timedelta(days=CATCHUP_DAYS)

        def on_export(title: str, text: str) -> None:  # 전체 백업으로 연 방도 날짜 파일·방별 기록에 반영(밤 읽기가 또 열지 않게)
            write_room_days(book, title, text, self.rooms, floor, dt.datetime.now(), full_dir=raw / "카카오톡" / "_전체")
            self.rooms.save()

        try:
            n = kakao_backfill(raw / "카카오톡" / "_전체", self.backfill, guard, self.log,
                               time_up=lambda: not self.in_window(), today=self.now().date(), on_export=on_export)
            self.log(f"🌙 전체 방 백업: 이번에 {n}개 방 저장" + (" - 목록 끝까지 마쳤습니다." if b["finished"] else "."))
        except Stopped:
            self.log("🌙 PC 를 쓰기 시작해서 전체 방 백업을 멈췄습니다(다음에 이어서 합니다).")
        except Exception as exc:
            self._backfill_failed = self.now().date()
            self.log(f"🌙 전체 방 백업 실패: {type(exc).__name__}: {exc}")
        self.backfill.save()

    def run(self, day: dt.date, tick: Callable[[], int] | None = None, timed: bool | None = None) -> None:
        """timed: 06:00 끝 시각을 지키는지. maybe_run(밤)은 True, 전체읽기.bat(낮에 손으로)은 False. None 이면 지금 시각으로 정한다."""
        kakao_dir, viber_dir = brain_dirs()
        now = self.now()
        if kakao_dir is None:
            # 2026-12-14: 전에는 여기서 '끝남'으로 적어 그 날 대화가 조용히 빠졌다. 적지 않고 잠시 뒤 다시 본다.
            self.log("밤 전체 읽기: Leo-Brain 폴더(G:\\내 드라이브\\LEO\\Leo-Brain\\raw)를 찾지 못했습니다. "
                     f"{RETRY_MINUTES}분 뒤 다시 봅니다(끝남으로 적지 않음).")
            self._brain_retry_at = now + dt.timedelta(minutes=RETRY_MINUTES)
            return
        self._brain_retry_at = None
        d = self.state.day(day)
        if tick is None:
            from .user_activity import last_input_tick as tick
        guard = Guard(tick)
        self.log(f"🌙 밤 전체 읽기 시작: {day} 대화가 있던 카톡·바이버 방을 열어 Leo-Brain 에 남깁니다.")
        if timed is None:
            timed = self.in_window()  # 파일 채우기(_seed) 전에 정한다 - 그 사이 06:00 을 넘겨도 끝 시각을 지키게
        self._seed(kakao_dir, day)
        # _전체 파일을 읽는 동안(첫 밤은 수백 개) 사람이 PC 를 만졌거나 06:00 이 됐으면 화면 일은 시작하지 않는다.
        # (아래 guard.mark() 가 그 사이의 입력을 지워 버리기 전에 여기서 확인한다)
        try:
            guard.check()
        except Stopped:
            self.log("🌙 PC 를 쓰기 시작해서 밤 전체 읽기를 멈췄습니다(다음에 이어서 합니다).")
            self._save_all()
            return
        if timed and not self.in_window():
            self.log("🌙 밤 읽기 시간이 끝나 방은 열지 않았습니다(다음 밤에 이어서 합니다).")
            self._save_all()
            return
        for name, folder in (("kakao", kakao_dir), ("viber", viber_dir)):
            if not self._todo(day, d, name, now):
                continue
            label = "카톡" if name == "kakao" else "바이버"
            try:
                guard.mark()
                LAST_STATS.clear()
                if name == "kakao":
                    res = kakao_read(day, folder, d["kakao"], guard, self.log, rooms=self.rooms, today=now.date(),
                                     full_dir=folder.parent / "_전체", backfill=self.backfill,
                                     time_up=(lambda: not self.in_window()) if timed else None,
                                     save=self._save_all, tally=d)
                    if not isinstance(res, ReadResult):  # 예전 모양(방 수만)
                        res = ReadResult(saved=int(res or 0), complete=True)
                    res = night_total(res, d)  # 멈췄다 이어 한 앞부분까지 합친 오늘 밤 전체
                    text = catchup_text(res, day)
                    d["kakao_status"] = "ok" if res.complete and not res.failed else "partial"
                    # blank(목록 글자를 못 읽음)는 잠깐의 화면 문제일 수 있어 실패처럼 다시 해 본다. 나머지는 오늘 밤 몫을 마친 것.
                    if res.why == "blank":
                        self._failed_try(day, d, name, now)
                    else:
                        d["kakao_done"] = True
                    self.log(f"🌙 카톡 밤 읽기 결과({day}): {text}")
                else:
                    n = viber_read(day, folder, d["viber"], guard, self.log)
                    d["viber_done"] = True
                    d["viber_status"] = "ok"
                    text = status_text(name, n, dict(LAST_STATS))
                    self.log(f"🌙 바이버 밤 읽기 결과({day}): {text}")
                write_status(folder, day, label, text, self.now())
            except Stopped:
                self.log("🌙 PC 를 쓰기 시작해서 밤 전체 읽기를 멈췄습니다(다음에 이어서 합니다).")
                self._save_all()
                return
            except NotOpen as exc:
                left = self._failed_try(day, d, name, now, str(exc))
                self.log(f"🌙 {label} 밤 전체 읽기 건너뜀: {exc} ({left})")
                write_status(folder, day, label, f"{label} 건너뜀 - {exc} ({left})", self.now())
            except Exception as exc:
                # 2026-12-14: 전에는 여기서 '끝남'으로 적어, 실패한 밤(12-09~12-12)이 다시 시도되지 않았다.
                # 같은 오류로 밤새 방을 계속 열지 않게 하는 일은 _failed_try(1시간 쉬기·3번까지)가 맡는다.
                left = self._failed_try(day, d, name, now, f"{type(exc).__name__}: {exc}")
                self.log(f"🌙 {label} 밤 전체 읽기 실패: {type(exc).__name__}: {exc} ({left})")
                write_status(folder, day, label, f"{label} 실패 - {type(exc).__name__}: {exc}"[:300] + f" ({left})", self.now())
            self._save_all()

    def _save_all(self) -> None:
        self.state.save()
        self.rooms.save()

    def _failed_try(self, day: dt.date, d: dict, name: str, now: dt.datetime, error: str = "") -> str:
        """실패를 적는다: '끝남'으로 두지 않고, 횟수와 다시 해 볼 시각만. 반환: 로그에 붙일 말."""
        tries = int(d.get(f"{name}_tries", 0) or 0) + 1
        d[f"{name}_tries"] = tries
        d[f"{name}_status"] = "failed"
        if error:
            d[f"{name}_error"] = error[:200]
        self._retry_at[(day.isoformat(), name)] = now + dt.timedelta(minutes=RETRY_MINUTES)
        if tries >= MAX_TRIES:
            return f"{tries}번째 실패 - 오늘 밤은 더 하지 않음" + (", 다음 밤에 이 날까지 되짚어 채움" if name == "kakao" else "")
        return f"{tries}번째 실패 - {RETRY_MINUTES}분 뒤 다시 해 봄"

    _seed_failed: dt.date | None = None  # _전체 폴더를 읽지 못한 밤 - 그 밤에는 다시 하지 않는다

    def _seed(self, kakao_dir: Path, day: dt.date) -> None:
        """처음 한 번: 이미 받아 둔 _전체/*.txt 에서 빠진 날짜를 채운다(카톡 창을 열지 않음)."""
        data = self.rooms.data
        today = self.now().date()
        if self._seed_failed == today:
            return
        retry = data.get("seed_retry") if isinstance(data.get("seed_retry"), dict) else {}
        only: set[str] | None = None
        if data.get("seeded_full"):
            # 한 번 다 훑은 뒤에는 못 읽은 파일만, 밤마다 한 번씩 SEED_TRIES 밤까지(전에는 파일 하나만 못 읽어도
            # run() 이 불릴 때마다 - 멈췄다 이어 할 때마다 - 수백 개를 처음부터 다시 읽었다)
            if not retry.get("files") or retry.get("last") == today.isoformat():
                return
            only = set(retry["files"])
        full = kakao_dir.parent / "_전체"
        if not full.is_dir():
            return
        bad: list[str] = []
        try:
            days, files, errors = seed_from_full(full, DayBook(kakao_dir), self.rooms, today,
                                                 titles=self.backfill.data["saved"], only=only, failed=bad)
        except OSError as exc:
            self._seed_failed = today  # 오늘 밤은 다시 하지 않는다
            self.log(f"🌙 밀린 날 채우기 실패(다음 밤에 다시): {type(exc).__name__}: {exc}")
            self.rooms.save()
            return
        data["seeded_full"] = True
        tries = int(retry.get("n", 0) or 0) + 1
        if bad and tries < SEED_TRIES:
            data["seed_retry"] = {"files": bad[:300], "n": tries, "last": today.isoformat()}
        else:
            data.pop("seed_retry", None)
        self.rooms.save()
        text = seed_text(days, files, errors)
        if errors and "seed_retry" not in data:
            text = text.replace("(다음 밤에 다시)", "(더 읽어 보지 않음 - 그 방은 밤에 열 때 채움)")
        self.log(f"🌙 {text}")
        if days:
            write_status(kakao_dir, day, "카톡", text, self.now())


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
def kakao_read(day: dt.date, folder: Path, done: list[str], guard: Guard, log: Callable[[str], None], *,
               rooms: RoomState | None = None, today: dt.date | None = None, full_dir: Path | None = None,
               backfill: BackfillState | None = None, time_up: Callable[[], bool] | None = None,
               save: Callable[[], None] | None = None, tally: dict | None = None) -> ReadResult:
    """day(어제)까지 아직 안 적은 대화가 있는 방을 열어 날짜 파일에 보탠다. done = 오늘 밤 이미 저장한 방(창 제목).
    놓친 밤이 있으면 그만큼 예전 날짜 방까지 보고(catchup_since), 방마다 마지막으로 적은 날 다음부터 적는다.
    tally = 그 밤의 상태(night_read.json 의 그 날 칸). 멈췄다 이어 해도 오늘 밤 합계가 이어지게 여기에 더한다:
    kakao_opened(연 방 수 - 하룻밤 한도는 이것으로 센다), kakao_saved, kakao_full, kakao_days, kakao_failed."""
    res = ReadResult()
    tally = tally if tally is not None else {}

    def bump(key: str, n: int = 1) -> None:
        tally[key] = int(tally.get(key, 0) or 0) + n
    if sys.platform != "win32":
        res.complete = True
        return res
    import win32con
    import win32gui

    from .kakao_inbox import _capture_window, _ocr_image, parse_chat_list, save_debug
    from .kakao_names import _dpi_aware, _keep_on_top, _list_window, _scroll
    from .kakao_pc import Win32KakaoDriver
    from .room_names import known_rooms

    rooms = rooms if rooms is not None else RoomState()
    today = today or day + dt.timedelta(days=1)
    save = save or rooms.save
    failed: dict = rooms.data["failed"]
    maybe: dict = rooms.data["maybe"]
    prune_failed(failed, today)
    lo = today - dt.timedelta(days=CATCHUP_DAYS)
    covered = rooms.covered
    since = min(catchup_since(covered, failed_days(failed, today), today), day)
    floor = min(lo, day)  # 처음 보는 방은 여기서부터 적는다(이미 적힌 제목은 DayBook 이 거른다)
    res.since = since
    if covered is not None and covered + dt.timedelta(days=1) < lo:
        res.gap_days = (lo - covered).days - 1
    book = DayBook(folder)

    _dpi_aware()
    drv = Win32KakaoDriver(search_tab="chats")
    main = drv._main()
    drv._ensure_chats_tab(main)
    _keep_on_top(main, True)
    guard.mark()
    tonight: set[str] = set(done)
    opened: set[str] = set()
    untimed: set[str] = set()
    ads: set[str] = set(backfill.data.get("ads") or []) if backfill is not None else set()
    current = {"ad": False}  # 지금 여는 줄이 광고방(600명 이상)인지
    write_errors = 0  # Leo-Brain 에 적다가 연달아 실패한 방 수

    def through_for(row_name: str, last_day: dt.date | None) -> dt.date | None:
        got = rooms.through_of(row_name)
        if got is None and last_day is not None and last_day < day:
            # 어제보다 예전 방(밀린 날 되짚기)만 비슷한 이름으로도 찾는다 - 이미 적은 방을 수십 개 다시 열지 않게.
            # 어제·오늘 대화가 있는 방은 이름이 정확히 맞을 때만 건너뛴다(비슷한 이름의 다른 지점 방을 놓치지 않게).
            name, sure = known_rooms().correct(row_name)
            got = rooms.through_of(name) if sure else None
        return got

    def on_text(title: str, text: str) -> None:
        bad = export_problem(text, title)
        if bad:
            raise BadExport(bad)  # 빈 파일·쓰다 만 파일·다른 방 파일 - 적지 않고 '어느 날까지'도 올리지 않는다
        # 광고방(Leo 2026-12-10: 600명 이상 단톡방은 필요 없음)은 전처럼 어제 대화만 적고, 대화 전체는 남기지 않는다
        ad = current["ad"] or title in ads
        if not ad and full_dir is not None and not full_exists(full_dir, title):
            save_full(full_dir, title, text, today)  # 전체 백업에 없던 방 - 같은 txt 로 대화 전체도 남긴다
            res.full += 1
            bump("kakao_full")
            if backfill is not None and title not in backfill.data["saved"]:
                backfill.data["saved"].append(title)
                backfill.save()
        for d in write_room_days(book, title, text, rooms, day if ad else floor, dt.datetime.now(), full_dir=full_dir):
            res.days[d] = res.days.get(d, 0) + 1
            per_day = tally.setdefault("kakao_days", {})
            per_day[d.isoformat()] = int(per_day.get(d.isoformat(), 0) or 0) + 1

    def skip(title: str) -> bool:  # 연 방이 이미 어제까지 적은 방이면 저장 창을 띄우지 않고 닫는다
        through = rooms.through(title)
        return title in tonight or (through is not None and through >= day)

    try:
        lst = _list_window(main)
        for _ in range(8):
            _scroll(lst, 15)  # 맨 위로
        time.sleep(0.5)
        prev_names: list[str] = []
        res.why = "pages"
        for page in range(page_cap((day - since).days)):
            guard.check()
            img = _capture_window(lst)
            left, top, right, _b = win32gui.GetWindowRect(lst)
            if img is None:
                from PIL import ImageGrab
                img = ImageGrab.grab(bbox=win32gui.GetWindowRect(lst), all_screens=True)
            rows = parse_chat_list(_ocr_image(img, left, top), left, right - left)
            names = [r.room for r in rows]
            if not rows:
                if page == 0:
                    save_debug("night_kakao", img, [])
                    raise RuntimeError("채팅 목록 글자를 읽지 못했습니다. 방은 열지 않았습니다.")
                res.why = "blank"
                break
            if names == prev_names:
                res.why = ""  # 목록 끝
                break
            prev_names = names
            for r in rows:
                if r.room in opened or is_folder_row(r):
                    continue  # 목록을 내리면 앞 쪽의 방이 다시 보인다 / 조용한 채팅방 묶음은 방이 아님
                if not r.time_label:
                    untimed.add(r.room)
                    continue
                last_day = label_day(r.time_label, today)
                f = failed.get(r.room)
                if skip_failed(f, today):
                    continue
                again = f is not None and last_day is not None and last_day >= floor  # 전에 실패한 방은 다시
                if not again and not needs_export(last_day, through_for(r.room, last_day), since, day):
                    continue  # 맨 위 고정 방은 예전 날짜여도 다음 줄들은 볼 수 있다
                if time_up is not None and time_up():
                    res.why = "time"
                    return res
                if int(tally.get("kakao_opened", 0) or 0) >= MAX_NIGHT_ROOMS:  # 오늘 밤 전체로 센다(이어 하기 포함)
                    res.why = "cap"
                    return res
                opened.add(r.room)
                guard.check()
                current["ad"] = is_ad_room(r) or r.room in ads
                kind, title = _kakao_open_and_save(drv, r, skip, log, on_text)
                guard.mark()
                res.opened += 1
                bump("kakao_opened")
                need_from = min(last_day or day, day)
                write_errors = write_errors + 1 if kind == "write_error" else 0
                if kind == "saved":
                    tonight.add(title)
                    done.append(title)
                    res.saved += 1
                    bump("kakao_saved")
                    charge_held(failed, today)  # 저장이 되는 밤 - 미뤄 둔 오늘 밤 실패는 그 방 탓으로 센다
                if kind in ("saved", "already"):
                    if sure_same_room(r.room, title, rooms.data["rooms"]) or maybe.get(r.room) == title:
                        rooms.add_name(title, r.room)
                        maybe.pop(r.room, None)
                        failed.pop(r.room, None)
                    else:
                        # 목록이 한 줄 밀려 옆 방이 열렸을 수 있다. 열린 방은 제 이름으로 잘 적혔지만, 이 줄의 방은
                        # 못 봤을 수 있으니 다음 밤에 한 번 더 연다. 두 번 같은 방이 열리면 그 이름으로 기억한다.
                        maybe[r.room] = title
                        note_failed(failed, r.room, need_from, "other_room", today)
                        res.mismatch += 1
                else:
                    # 첫 방에서 저장이 안 되면 방을 더 열지 않고 멈춘다. 그 방 탓인지 저장 기능이 안 되는 밤인지 아직
                    # 모르므로 그 방의 실패 횟수로 세지 않는다(오늘 밤 그 줄만 건너뛴다). Leo-Brain 에 못 적은 것도 같다.
                    first = kind in ("no_dialog", "no_file") and res.saved == 0 and not done
                    note_failed(failed, r.room, need_from, kind, today, count=not (first or kind == "write_error"))
                    res.failed.append(r.room)
                    failed_names = tally.setdefault("kakao_failed", [])
                    if r.room not in failed_names:
                        failed_names.append(r.room)
                    if first:
                        save_debug("night_kakao", img, [])
                        save()
                        raise RuntimeError("첫 방에서 '대화 내용 저장' 창이 뜨지 않았습니다(Ctrl+S). 다른 방은 열지 않았습니다.")
                    if write_errors >= 2:
                        save()
                        raise RuntimeError("Leo-Brain 에 대화를 적지 못했습니다(두 방 연달아). 다른 방은 열지 않았습니다.")
                save()
            if past_since(rows, page, since, today):
                res.why = ""
                break
            _scroll(lst, -5)
            time.sleep(0.6)
            guard.mark()
        res.complete = not res.why
        if res.complete and (covered is None or day > covered):
            rooms.data["covered_through"] = day.isoformat()
        return res
    finally:
        res.no_time = len(untimed - opened)
        res.gave_up = sorted(n for n, f in failed.items() if isinstance(f, dict) and int(f.get("n", 0)) >= ROOM_GIVE_UP)
        save()
        _keep_on_top(main, False)
        try:
            win32gui.ShowWindow(main, win32con.SW_MINIMIZE)
        except Exception:
            pass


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


def _kakao_open_and_save(drv, row, skip: Callable[[str], bool], log,
                         on_text: Callable[[str, str], None]) -> tuple[str, str]:
    """방 하나 열기 → '대화 내용 저장' → on_text(방 제목, txt 전체). 반환 (결과, 창 제목):
    saved 저장함 / already 이미 한 방(skip(제목)이 참 - 저장 창을 띄우지 않고 닫음) /
    not_open 방이 안 열림 / no_dialog 저장 창이 안 뜸 / no_file 저장 파일이 안 생김(또는 다 쓰이지 않음) /
    bad_export 받은 파일이 이 방의 온전한 저장본이 아님 / write_error Leo-Brain 에 적다가 오류."""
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
        return "not_open", ""
    title = win32gui.GetWindowText(chat).strip() or row.room
    if win32gui.GetWindowText(chat).strip():
        from .room_names import known_rooms
        known_rooms().learn(title)  # 창 제목은 정확한 방 이름 - 정답 목록에 더함
    try:
        if skip(title):
            return "already", title
        TMP_DIR.mkdir(parents=True, exist_ok=True)
        for old in TMP_DIR.glob("KakaoTalk_*.txt"):  # 앞 방이 남긴 기본 이름 파일을 이 방 것으로 잘못 집지 않게
            try:
                old.unlink()
            except OSError:
                pass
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
            return "no_dialog", title
        edit = drv._dialog_filename_edit(dlg)
        if edit:
            win32gui.SendMessage(edit, win32con.WM_SETTEXT, 0, str(target))
        else:
            drv._paste_text(str(target))
        time.sleep(0.3)
        asked = time.time() - 2
        win32api.PostMessage(dlg, win32con.WM_COMMAND, 1, 0)  # IDOK = 저장
        end = time.time() + 15
        hard_end = time.time() + 90  # 대화가 많은 방은 쓰는 데 오래 걸린다 - 파일이 커지는 동안은 더 기다린다
        last = -1
        same = 0
        source: Path | None = None
        while time.time() < end:
            time.sleep(0.5)
            # 우리가 준 이름이 안 먹히면 카톡 기본 이름(KakaoTalk_….txt)으로 같은 폴더에 저장된다 - 그것도 받는다
            source = target if target.exists() else find_default_export(TMP_DIR, asked)
            if source is not None:
                try:
                    size = source.stat().st_size
                except OSError:
                    continue
                same = same + 1 if size and size == last else 0
                if same >= 2:  # 1초 동안 크기가 그대로 - 다 쓰였다
                    break
                if size != last:
                    end = min(hard_end, max(end, time.time() + 5))
                last = size
        for h in set(drv._kakao_windows()) - set(before2) - {chat}:  # '저장되었습니다' 같은 알림 창 닫기
            win32api.PostMessage(h, win32con.WM_CLOSE, 0, 0)
        if source is None or same < 2:
            # 다 쓰였는지 모르는 파일(크기 0, 아직 커지는 중)을 읽으면 잘린 대화가 '저장함'으로 남는다 - 실패로 두고 다시 연다
            log(f"🌙 카톡 '{title}': 저장 파일이 생기지 않았습니다." if source is None
                else f"🌙 카톡 '{title}': 저장 파일이 다 쓰이지 않았습니다.")
            return "no_file", title
        try:
            try:
                raw = source.read_bytes()
            except OSError as exc:
                log(f"🌙 카톡 '{title}': 저장 파일을 읽지 못했습니다 - {type(exc).__name__}.")
                return "no_file", title
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("cp949", errors="replace")
            return _deliver(on_text, title, text, log), title
        finally:
            try:
                source.unlink(missing_ok=True)
            except OSError:
                pass  # 임시 파일이 잠겨 있어도(12-13 PermissionError) 이미 남긴 대화를 실패로 만들지 않는다
    finally:
        try:
            drv.close_chat(chat)
        except Exception:
            win32api.PostMessage(chat, win32con.WM_CLOSE, 0, 0)


def _deliver(on_text: Callable[[str, str], None], title: str, text: str, log: Callable[[str], None]) -> str:
    """받은 txt 를 넘겨 Leo-Brain 에 적는다. 반환 saved / bad_export / write_error.
    적다가 난 오류를 그대로 올리면 그 방은 어디에도 기록되지 않아, 다시 할 때마다 같은 방을 맨 먼저 또 열고
    그 아래 방은 영영 못 읽는다. 실패한 방으로 돌려주어 부른 쪽이 기억하고 다음 방으로 넘어가게 한다."""
    try:
        on_text(title, text)
    except BadExport as exc:
        log(f"🌙 카톡 '{title}': 받은 저장 파일을 쓰지 않습니다 - {exc}. 다음에 다시 엽니다.")
        return "bad_export"
    except Stopped:
        raise
    except Exception as exc:
        log(f"🌙 카톡 '{title}': 대화를 적다가 오류 - {type(exc).__name__}: {exc}. 다음에 다시 엽니다.")
        return "write_error"
    return "saved"


def kakao_backfill(folder: Path, state: BackfillState, guard: Guard, log: Callable[[str], None],
                   time_up: Callable[[], bool], today: dt.date,
                   on_export: Callable[[str, str], None] | None = None) -> int:
    """채팅 목록 맨 위부터 끝까지, 아직 안 한 방을 열어 대화 전체를 _전체/ 에 남긴다. 한 방마다 상태를 저장한다.
    on_export(창 제목, txt): 같은 txt 로 날짜 파일도 채운다(밀린 날 채우기).
    2026-12-14 고침: 목록 이름은 창 제목과 같은 방으로 보일 때만 '저장함'에 적는다(전에는 목록이 한 줄 밀려 옆 방이
    열려도 그 줄 이름을 저장함으로 적어 그 방을 영영 건너뛰었다). 이름이 다르면 rows 에 적어 두고 한 번 더 열어 확인한다.
    실패한 방은 failed 에 세어 3번까지 다시 열고, 다시 볼 줄이 남아 있으면 '끝'으로 두지 않는다."""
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
    fails: dict = b.setdefault("failed", {})  # 목록 이름 → 실패한 횟수
    pairs: dict = b.setdefault("rows", {})  # 목록 이름 → 열렸던 창 제목(이름이 달라 한 번 더 확인할 짝)
    again = 0  # 이번에 생긴 '다시 볼 줄'
    write_errors = 0

    def on_text(title: str, text: str) -> None:
        bad = export_problem(text, title)
        if bad:
            raise BadExport(bad)  # 온전하지 않은 파일을 그 방의 '대화 전체'로 남기지 않는다(raw 는 못 고친다)
        if not full_exists(folder, title):  # 이미 파일이 있는 방은 다시 남기지 않는다(새 대화는 날짜 파일로 간다)
            save_full(folder, title, text, today)
        if on_export is not None:
            on_export(title, text)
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
            if not rows:
                # 목록 글자를 못 읽음(가려졌거나 빈 화면). 끝으로 적지 않는다. 그냥 돌아가면 20초 뒤 또 처음부터
                # 목록을 훑으므로(06:00 까지 되풀이) 오류로 올려 오늘 밤은 쉬고 다음 밤에 다시 한다.
                raise RuntimeError("채팅 목록 글자를 읽지 못했습니다(전체 방 백업). 오늘 밤은 쉬고 다음 밤에 다시 합니다.")
            if names == prev_names:
                # 목록 끝. 다시 볼 줄(이름이 달랐던 줄, 아직 3번 안 된 실패)이 남았으면 한 바퀴 더 돈다
                b["passes"] = int(b.get("passes", 0) or 0) + 1  # 끝까지 내려간 횟수 - 3바퀴를 넘기지 않는다
                b["finished"] = b["passes"] >= 3 or (
                    not again and not any(int(n or 0) < ROOM_GIVE_UP for n in fails.values()))
                break
            prev_names = names
            for r in rows:
                if r.room in seen or r.room in tried:
                    continue
                seen.add(r.room)
                if is_folder_row(r) or int(fails.get(r.room, 0) or 0) >= ROOM_GIVE_UP:
                    continue
                if is_ad_room(r):
                    if r.room not in b["ads"]:
                        b["ads"].append(r.room)
                    continue
                if time_up():
                    return saved
                guard.check()
                kind, title = _kakao_open_and_save(drv, r, lambda t: t in tried, log, on_text)
                guard.mark()
                write_errors = write_errors + 1 if kind == "write_error" else 0
                if kind in ("saved", "already"):
                    names_ok = [title]
                    if sure_same_room(r.room, title, b["saved"]) or pairs.get(r.room) == title:
                        names_ok.append(r.room)  # 같은 방(또는 두 번 연달아 같은 방이 열림) - 이 줄은 다시 열지 않는다
                        pairs.pop(r.room, None)
                    else:
                        pairs[r.room] = title
                        again += 1
                    fails.pop(r.room, None)
                    tried.update(names_ok)
                    b["saved"].extend(x for x in names_ok if x not in b["saved"])
                    saved += kind == "saved"
                    state.save()
                else:
                    if kind in ("no_dialog", "no_file") and saved == 0 and not b["saved"]:  # 그 방 탓으로 세지 않는다
                        raise RuntimeError("첫 방에서 '대화 내용 저장' 창이 뜨지 않았습니다(Ctrl+S). 다른 방은 열지 않았습니다.")
                    if kind == "write_error":  # Leo-Brain 에 못 적은 것은 그 방 탓이 아니다 - 세지 않고 한 바퀴 더 돌게만
                        again += 1
                    else:
                        fails[r.room] = int(fails.get(r.room, 0) or 0) + 1
                        state.save()
                    if write_errors >= 2:
                        raise RuntimeError("Leo-Brain 에 대화를 적지 못했습니다(두 방 연달아). 다른 방은 열지 않았습니다.")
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
                lines = viber_day_lines(_viber_conversation(main, list_right, day, today, guard), day, today)
                append_room(folder, day, r.room, lines, "바이버",
                            " 바이버는 내보내기가 없어 화면 글자 인식으로 읽었다(틀린 글자가 있을 수 있음).")
                seen.add(r.room)
                done.append(r.room)
                if lines:
                    saved += 1
                else:  # 2026-12-14: 열기만 하고 한 줄도 못 적은 방을 '저장'으로 세지 않는다(결과 줄에 따로 적음)
                    LAST_STATS["empty"] = LAST_STATS.get("empty", 0) + 1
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
    d.pop("kakao_tries", None)
    d.pop("viber_tries", None)
    d.pop("kakao_opened", None)  # 손으로 다시 돌릴 때는 하룻밤 방 수 한도를 처음부터 센다
    reader.run(day, timed=False)
    return 0
