"""PC 카카오톡 채팅 목록에서 새로 온 메시지를 읽어 사이트(→ 도로시)로 보낸다.

2026-12-05 요청 - "카톡 어제 저녁에 들어왔던건데 왜 오늘 아침에 브리핑이 안되었던거야" / "컴퓨터는 항시 켜져있는데":
PC 카톡을 쓰는 동안에는 휴대폰에 카톡 알림이 안 와서 도로시(휴대폰 알림을 읽음)가 놓친다.
그래서 항상 켜져 있는 사무실 PC 에서 채팅 목록을 몇 분마다 읽어, 안 읽은 표시가 새로 생긴 방을 사이트에 올린다.

- 방을 열지 않는다(목록만 읽음) → 상대 화면의 '1'이 지워지지 않는다.
- 목록 창을 그림으로 찍어 글자 인식(OCR)한다. 다른 창에 가려져 있어도 PrintWindow 로 찍고,
  창이 트레이에 숨겨져 있거나 최소화돼 있으면 PC 를 안 쓸 때만 잠깐 꺼냈다가 원래대로 돌려놓는다.
- 카톡이 맨 앞 창이고 사람이 쓰는 중이면 건드리지 않는다.
- 같은 방·같은 미리보기는 한 번만 올린다(마지막 상태를 logs/inbox_state.json 에 기억 - 미리보기 글자 대신 지문만).
- 안 읽음으로 올린 방에 사장님이 답장하면(안 읽음 0 + 미리보기 바뀜) 방 이름만 handled 로 알린다(#197).
- 잘 읽을 때마다 10분에 한 번 inbox_ping 을 보낸다(바이버가 멈추면 도로시가 알림).
- Leo-Brain 원본 폴더(raw/카카오톡/_수신)가 있으면 하루 파일에 한 줄씩 덧붙인다(밤 정리 작업이 읽는다).

순수 함수(parse_chat_list, InboxState.diff, format_line)는 tests/test_kakao_inbox.py.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable

from .kakao_names import OcrLine, clean_name
from .room_names import alias_key, plausible_title
from .user_activity import idle_seconds

# ───────────────────────── 목록 글자 → 방 줄 ─────────────────────────
TIME_PATTERNS = [
    r"^(오전|오후)\s*\d{1,2}\s*[:;.]\s*\d{2}$",
    r"^\d{1,2}\s*:\s*\d{2}$",
    r"^(어제|그저께)$",
    r"^\d{4}\s*[-.•·]\s*\d{1,2}\s*[-.•·]\s*\d{1,2}\.?$",
    r"^\d{1,2}\s*월\s*\d{1,2}\s*일$",
    r"^[월화수목금토일]요일$",
    # 바이버(영문/숫자 날짜) - 2026-12-05
    r"^\d{1,2}\s*:\s*\d{2}\s*(AM|PM|am|pm)$",
    r"^(Yesterday|yesterday|Today)$",
    r"^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*$",
    r"^\d{1,2}\s*[/.]\s*\d{1,2}\s*[/.]\s*\d{2,4}$",
    # 2026-12-06 요청 - "바이버는 더 넓게 봐줘": 바이버가 쓰는 다른 날짜 표기
    r"^\d{1,2}\s*\.\s*\d{1,2}\s*\.?$",  # 12. 4.
    r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}$",  # Dec 4
    r"^\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?$",  # 4 Dec
    r"^(오늘|어제|그저께|[월화수목금토일])$",
]
BADGE_RE = re.compile(r"^(\d{1,3})\s*\+?$")
AD_PREFIXES = ("(광고)", "[광고]")


def is_time_label(text: str) -> bool:
    t = text.strip()
    return any(re.match(p, t) for p in TIME_PATTERNS)


# 2026-12-15 - 바이버를 하루 종일, 카톡을 자주 못 읽던 원인: 글자 인식이 '오후 7:05' 의 콜론을 놓치거나 '후'를 틀리게 읽음
# (실제로 읽힌 글자: '오후 951' '오구 705' '오수 659' '오후 2•24' '오전 1106' '구/ 오후 859').
# 앞에 붙은 글자는 짧은 것(읽음 표시 ✓ 를 읽은 '구/' 등)만 허락한다 - 미리보기 글 끝의 '내일 오후 330' 은 그대로 둔다.
_MISREAD_TIME_RE = re.compile(r"^(\S{0,2}[/\\|✓√]\s+)?오\s?([전후구수추])\s*(\d{1,2})\s*[:;.,•·]?\s*(\d{2})$")


def fix_time_text(text: str) -> str:
    """틀리게 읽힌 오전/오후 시각 → '오후 7:05'. 시각이 아니면(시 1~12, 분 00~59 밖) 그대로."""
    m = _MISREAD_TIME_RE.match(text.strip())
    if not m or not 1 <= int(m.group(3)) <= 12 or int(m.group(4)) > 59:
        return text
    return f"{m.group(1) or ''}{'오전' if m.group(2) == '전' else '오후'} {int(m.group(3))}:{m.group(4)}"


def fix_times(lines: list[OcrLine]) -> list[OcrLine]:
    return [OcrLine(fix_time_text(ln.text), ln.x, ln.y, ln.w, ln.h) for ln in lines]


def badge_count(text: str) -> int | None:
    m = BADGE_RE.match(text.strip().replace("O", "0").replace("o", "0"))
    return int(m.group(1)) if m else None


_TIME_CORE = (r"(?:오전|오후)\s*\d{1,2}\s*[:;.]\s*\d{2}|\d{1,2}\s*:\s*\d{2}(?:\s*(?:AM|PM|am|pm))?|어제|그저께"
              r"|Yesterday|yesterday|Today|\d{4}\s*[-.]\s*\d{1,2}\s*[-.]\s*\d{1,2}\.?|\d{1,2}\s*월\s*\d{1,2}\s*일"
              r"|\d{1,2}\s*[/.]\s*\d{1,2}\s*[/.]\s*\d{2,4}")
TRAIL_TIME_RE = re.compile(r"^(.*?\S)\s+(" + _TIME_CORE + r")$")
TRAIL_BADGE_RE = re.compile(r"^(.*\S)\s+(\d{1,3}\+?)$")


def split_by_gaps(words: list[OcrLine], gap_factor: float = 2.2) -> list[OcrLine]:
    """OCR 한 줄 안의 낱말들을 큰 빈칸에서 끊는다.

    2026-12-05 요청 - "채팅목록이 다 있는데 왜 못한걸까 ?":
    Windows OCR 은 같은 높이의 '방 이름'과 오른쪽 끝 '시간'(또는 미리보기와 빨간 숫자)을 한 줄로 붙여 읽을 때가 있다.
    그러면 시간이 따로 안 잡혀 채팅 목록이 아니라고 잘못 판단했다. 낱말 사이가 글자 높이의 몇 배 이상 벌어지면 다른 칸으로 본다.
    """
    if not words:
        return []
    words = sorted(words, key=lambda w: w.x)
    hs = sorted(w.h for w in words)
    h = hs[len(hs) // 2] or 10
    segs: list[list[OcrLine]] = [[words[0]]]
    for w in words[1:]:
        prev = segs[-1][-1]
        if w.x - (prev.x + prev.w) > h * gap_factor:
            segs.append([w])
        else:
            segs[-1].append(w)
    out = []
    for g in segs:
        x0, y0 = min(w.x for w in g), min(w.y for w in g)
        x1, y1 = max(w.x + w.w for w in g), max(w.y + w.h for w in g)
        out.append(OcrLine(" ".join(w.text for w in g), x0, y0, x1 - x0, y1 - y0))
    return out


def split_merged(lines: list[OcrLine], left: float, width: float) -> list[OcrLine]:
    """낱말 위치를 모를 때를 위한 두 번째 안전장치: 줄 끝에 붙은 시간·숫자를 떼어 오른쪽 칸 줄로 만든다."""
    out: list[OcrLine] = []
    for ln in lines:
        text = ln.text.strip()
        m = TRAIL_TIME_RE.match(text)
        if not m and ln.x + ln.w >= left + width * 0.75:
            m = TRAIL_BADGE_RE.match(text)
        if not m or is_time_label(text):
            out.append(ln)
            continue
        head, tail = m.group(1), m.group(2)
        tail_w = min(ln.w * 0.5, len(tail) * ln.h * 0.65)  # 시간·숫자는 오른쪽 끝에 붙어 있다(사이 빈칸은 넓다)
        out.append(OcrLine(head, ln.x, ln.y, max(ln.w - tail_w, 1), ln.h))
        out.append(OcrLine(tail, ln.x + ln.w - tail_w, ln.y, tail_w, ln.h))
    return out


@dataclass
class ChatRow:
    room: str
    preview: str = ""
    time_label: str = ""
    unread: int = 0
    top: float = 0.0  # 화면에서 방 이름 줄의 위치(밤 전체 읽기 때 방을 누르는 데 쓴다, 사이트에는 안 보냄)
    left: float = 0.0
    height: float = 0.0
    members: int = 0  # 단체방 인원수(방 이름 옆 회색 숫자). 1:1 방이나 못 읽으면 0 - 2026-12-10 광고방(600명+) 거르기


def is_folder_row(row: ChatRow) -> bool:
    """카톡 채팅 목록의 '조용한 채팅방' 묶음(폴더) 줄인지. 방이 아니라 폴더라 열어도 Ctrl+S 가 안 된다.
    Leo 2026-12-11: "조용한 채팅방은 필요가 없어" - 새 메시지 알림·대화 백업 모두에서 뺀다.
    OCR 이 '조용한 재팅방'처럼 읽기도 해서 '조용한'+'~팅방' 으로 본다."""
    name = (row.room or "").replace(" ", "")
    return bool(re.match(r"조용한.{0,2}팅방", name)) or bool(re.fullmatch(r"\s*\d+\s*개의\s*[채재]팅방\s*", row.preview or ""))


def room_members(text: str) -> int:
    """채팅 목록 방 이름 줄 끝의 인원수('기나글로벌 15' → 15). 없으면 0."""
    m = re.search(r"\s(\d{1,5})$", clean_name(text))
    return int(m.group(1)) if m else 0


def _clean_room(text: str) -> str:
    text = clean_name(text)
    text = re.sub(r"\s+\d{1,4}$", "", text)  # 단체방 인원수 '기나글로벌 15'
    text = re.sub(r"^[0OoＯ○◎@]\s+", "", text)  # 오픈채팅·채널 아이콘을 글자로 읽은 것
    return text.strip()


def parse_chat_list(lines: list[OcrLine], left: float, width: float) -> list[ChatRow]:
    """채팅 목록 창의 OCR 줄들 → 방마다 (이름, 미리보기, 시간, 안 읽은 수).

    카톡 채팅 목록 한 줄: 왼쪽 사진 | [굵은 방 이름 + 인원수] 아래 [미리보기 1~2줄] | 오른쪽 위 시간, 그 아래 빨간 숫자.
    이름 칸(가장 많은 줄이 시작하는 x)의 줄들을 간격으로 묶어 방을 나누고, 오른쪽 칸의 시간·숫자를 높이로 짝짓는다.
    """
    if not lines:
        return []
    lines = split_merged(fix_times(lines), left, width)
    right_edge = left + width * 0.78

    def is_side(ln: OcrLine) -> bool:
        # 창이 좁으면 '오후 12:07' 같은 긴 시간이 78% 선보다 왼쪽에서 시작한다 → 시간·숫자 글자는 55% 오른쪽이면 오른쪽 칸
        if ln.x >= right_edge:
            return True
        t = ln.text.strip()
        return ln.x >= left + width * 0.55 and (is_time_label(t) or badge_count(t) is not None)

    side = [ln for ln in lines if is_side(ln)]
    body = [ln for ln in lines if not is_side(ln)]
    if not body:
        return []
    buckets: dict[int, int] = {}
    for ln in body:
        k = round(ln.x / 5)
        buckets[k] = buckets.get(k, 0) + 1
    column_x = max(buckets.items(), key=lambda kv: (kv[1], -kv[0]))[0] * 5
    column = sorted((ln for ln in body if abs(ln.x - column_x) <= max(width * 0.04, 8)), key=lambda ln: ln.y)
    if not column:
        return []
    heights = sorted(ln.h for ln in column)
    line_h = heights[len(heights) // 2] or 10

    groups: list[list[OcrLine]] = []
    prev_bottom = None
    for ln in column:
        if prev_bottom is None or ln.y - prev_bottom > line_h * 0.9:
            groups.append([ln])
        else:
            groups[-1].append(ln)
        prev_bottom = ln.y + ln.h

    rows: list[ChatRow] = []
    for i, g in enumerate(groups):
        top = g[0].y - line_h * 0.6
        bottom = (groups[i + 1][0].y - line_h * 0.3) if i + 1 < len(groups) else g[-1].y + g[-1].h + line_h * 1.5
        room = _clean_room(g[0].text)
        if not room or is_time_label(room):
            continue
        preview = " ".join(ln.text.strip() for ln in g[1:]).strip()
        row = ChatRow(room=room, preview=preview, top=g[0].y, left=g[0].x, height=g[0].h,
                      members=room_members(g[0].text))
        for s in sorted((s for s in side if top <= s.y + s.h / 2 <= bottom), key=lambda s: s.y):
            if not row.time_label and is_time_label(s.text):
                row.time_label = re.sub(r"\s+", " ", s.text.strip())
            else:
                n = badge_count(s.text)
                same_line = abs((s.y + s.h / 2) - (g[0].y + g[0].h / 2)) < line_h * 0.6
                if n is not None and same_line and not row.members:
                    row.members = n  # 이름 줄 끝에서 떼어 낸 숫자는 인원수(안 읽음 숫자는 이름 아래 줄) - 2026-12-10
                elif n is not None and not row.unread:
                    row.unread = n
        rows.append(row)
    return rows


def looks_like_chat_list(rows: list[ChatRow]) -> bool:
    """친구 목록이 아니라 채팅 목록인지(시간이 붙은 줄이 둘 이상, 또는 시간 하나 + 안 읽은 숫자 하나 이상)."""
    timed = sum(1 for r in rows if r.time_label)
    return timed >= 2 or (timed >= 1 and any(r.unread for r in rows))


# ───────────────────────── 새로 온 것 고르기 ─────────────────────────
def preview_key(preview: str) -> str:
    """미리보기 글자 대신 기억하는 짧은 지문(2026-12-07 #197 - 대화 내용은 PC 에도 최소한만 남긴다)."""
    return "h:" + hashlib.sha256((preview or "").encode("utf-8")).hexdigest()[:16]


def preview_sketch(preview: str, k: int = 16) -> list[str]:
    """미리보기의 되돌릴 수 없는 짧은 지문: 두 글자 묶음 해시 중 가장 작은 k개(글자 자체는 남기지 않는다)."""
    t = "".join((preview or "").split())
    grams = {t[i:i + 2] for i in range(max(len(t) - 1, 1))} if t else set()
    hs = sorted(hashlib.sha256(g.encode("utf-8")).hexdigest()[:6] for g in grams)
    return hs[:k]


def sketch_similar(a: list[str], b: list[str], threshold: float = 0.4) -> bool:
    if not a or not b:
        return a == b
    sa, sb = set(a), set(b)
    return len(sa & sb) / len(sa | sb) >= threshold


@dataclass
class InboxState:
    """방마다 마지막으로 본 [미리보기 지문, 시간, 안 읽은 수, 답장 기다림(0/1)]. 같은 것은 다시 올리지 않는다.

    2026-12-07 #197 - "사장님이 답장하면 회신 대기에서 빠지게":
    안 읽은 표시로 올린 방이 나중에 안 읽음 0 + 다른 미리보기로 바뀌면 사장님이 답장한 것으로 본다(handled).
    안 읽음만 0 이 되고 미리보기가 그대로면 읽기만 한 것 → 아무것도 안 보낸다.
    """

    rooms: dict[str, list] = field(default_factory=dict)
    ready: bool = False  # 첫 번째 읽기는 기준만 잡는다(켜자마자 예전 안 읽음이 한꺼번에 쏟아지지 않게)
    # 2026-12-15 OCR 이름(room_names.alias_key) → 방을 열어 읽은 창 제목(정확한 이름). 같은 방을 다시 열지 않게.
    aliases: dict[str, str] = field(default_factory=dict)

    def diff_all(self, rows: list[ChatRow]) -> tuple[list[ChatRow], list[ChatRow]]:
        """반환: (새로 온 방, 사장님이 답장한 방)."""
        new: list[ChatRow] = []
        handled: list[ChatRow] = []
        for r in rows:
            prev = self.rooms.get(r.room)
            key = preview_key(r.preview)
            waiting = int(prev[3]) if prev is not None and len(prev) > 3 and prev[3] else 0
            if self.ready:
                if r.unread > 0:
                    # 2026-12-06: OCR 이 같은 미리보기를 조금씩 다르게 읽어도(세요/세으) 다시 올리지 않는다.
                    # 글자 대신 되돌릴 수 없는 짧은 지문(sketch)만 기억해 비슷한지 본다.
                    old_sk = prev[4] if prev is not None and len(prev) > 4 else None
                    same_msg = old_sk is not None and sketch_similar(old_sk, preview_sketch(r.preview))
                    if not r.preview.startswith(AD_PREFIXES) and (
                            prev is None or r.unread > int(prev[2] or 0) or (prev[0] != key and not same_msg)):
                        new.append(r)
                        waiting = 1
                elif waiting and prev is not None and prev[0] != key:
                    handled.append(r)
                    waiting = 0
            self.rooms[r.room] = [key, r.time_label, r.unread, waiting, preview_sketch(r.preview)]
        self.ready = True
        if len(self.rooms) > 600:  # 오래된 방 기억은 줄인다
            for k in list(self.rooms)[: len(self.rooms) - 600]:
                del self.rooms[k]
        return new, handled

    def diff(self, rows: list[ChatRow]) -> list[ChatRow]:
        return self.diff_all(rows)[0]

    @classmethod
    def load(cls, path: Path) -> "InboxState":
        try:
            d = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return cls()
        rooms: dict[str, list] = {}
        for room, v in dict(d.get("rooms") or {}).items():
            if not isinstance(v, list) or not v:
                continue
            v = list(v) + [""] * (3 - len(v)) if len(v) < 3 else list(v)
            first = str(v[0] or "")
            if not first.startswith("h:"):  # 예전 파일(미리보기 글자 그대로) → 지문으로 바꿔 기억
                v[0] = preview_key(first)
            rooms[room] = v
        aliases = {str(k): str(v) for k, v in dict(d.get("aliases") or {}).items() if k and v}
        return cls(rooms=rooms, ready=bool(d.get("ready")), aliases=aliases)

    def save(self, path: Path) -> None:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(asdict(self), ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass


def format_line(r: ChatRow, seen: dt.datetime, label: str = "카톡") -> str:
    unread = f" (안읽음 {r.unread})" if r.unread else ""
    when = f"{seen:%H:%M}" + (f" / {label} {r.time_label}" if r.time_label else "")
    return f"- {when} | {r.room} | {r.preview or '(미리보기 없음)'}{unread}"


def default_brain_dir() -> Path | None:
    """Leo-Brain 원본 카톡 폴더 아래 _수신. .env 의 KF_BRAIN_INBOX_DIR 가 있으면 그것(빈 값이면 끔)."""
    env = os.getenv("KF_BRAIN_INBOX_DIR")
    if env is not None:
        return Path(env) if env.strip() else None
    base = Path(r"G:\내 드라이브\LEO\Leo-Brain\raw\카카오톡")
    return base / "_수신" if base.is_dir() else None


def append_brain(folder: Path | None, rows: list[ChatRow], seen: dt.datetime, label: str = "카톡") -> None:
    if not folder or not rows:
        return
    try:
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{seen:%Y-%m-%d}.md"
        head = "" if path.exists() else (
            f"# PC {label} 수신 기록 {seen:%Y-%m-%d}\n\n"
            "사무실 PC 발송 도우미가 채팅 목록에서 읽은 새 메시지(미리보기 첫 줄). 방을 열지 않아 긴 메시지는 앞부분만 있다.\n\n"
        )
        with path.open("a", encoding="utf-8") as f:
            f.write(head + "".join(format_line(r, seen, label) + "\n" for r in rows))
    except OSError:
        pass


# ───────────────────────── Windows: 목록 창 찍기 ─────────────────────────
def topmost(hwnd: int, on: bool) -> None:
    """창 크기·최대화 상태는 그대로 두고 잠깐 맨 앞에만 올렸다가(on) 푼다."""
    import win32con
    import win32gui

    try:
        flags = win32con.SWP_NOMOVE | win32con.SWP_NOSIZE | win32con.SWP_NOACTIVATE
        win32gui.SetWindowPos(hwnd, win32con.HWND_TOPMOST if on else win32con.HWND_NOTOPMOST, 0, 0, 0, 0, flags)
        if on:
            time.sleep(0.4)
    except Exception:
        pass


def _capture_window(hwnd: int):
    """창을 그림으로(다른 창에 가려져 있어도). 실패하거나 까만 그림이면 None."""
    import ctypes

    import win32gui
    import win32ui
    from PIL import Image

    left, top, right, bottom = win32gui.GetWindowRect(hwnd)
    w, h = right - left, bottom - top
    if w <= 0 or h <= 0:
        return None
    hdc = win32gui.GetWindowDC(hwnd)
    src = win32ui.CreateDCFromHandle(hdc)
    mem = src.CreateCompatibleDC()
    bmp = win32ui.CreateBitmap()
    bmp.CreateCompatibleBitmap(src, w, h)
    mem.SelectObject(bmp)
    try:
        ok = ctypes.windll.user32.PrintWindow(hwnd, mem.GetSafeHdc(), 2)  # PW_RENDERFULLCONTENT
        img = Image.frombuffer("RGB", (w, h), bmp.GetBitmapBits(True), "raw", "BGRX", 0, 1) if ok else None
    finally:
        win32gui.DeleteObject(bmp.GetHandle())
        mem.DeleteDC()
        src.DeleteDC()
        win32gui.ReleaseDC(hwnd, hdc)
    if img is None or img.convert("L").getextrema()[1] < 40:  # 거의 까만 그림 = 못 찍음
        return None
    return img


def _ocr_image(img, left: int, top: int) -> list[OcrLine]:
    import asyncio

    from PIL import Image, ImageOps
    from winrt.windows.graphics.imaging import BitmapPixelFormat, SoftwareBitmap
    from winrt.windows.storage.streams import DataWriter

    from .kakao_names import _korean_ocr_engine

    engine = _korean_ocr_engine()
    scale = 3
    g = ImageOps.autocontrast(ImageOps.grayscale(img))
    g = g.resize((g.width * scale, g.height * scale), Image.LANCZOS).convert("RGBA")

    async def recognize():
        writer = DataWriter()
        writer.write_bytes(g.tobytes())
        bitmap = SoftwareBitmap.create_copy_from_buffer(writer.detach_buffer(), BitmapPixelFormat.RGBA8, g.width, g.height)
        return await engine.recognize_async(bitmap)

    out = []
    for line in asyncio.run(recognize()).lines:
        words = [OcrLine(w.text, left + w.bounding_rect.x / scale, top + w.bounding_rect.y / scale,
                         w.bounding_rect.width / scale, w.bounding_rect.height / scale) for w in line.words]
        out.extend(split_by_gaps(words))
    return out


DEBUG_EVERY = 1800  # 못 읽은 화면은 30분에 한 장만 남긴다
DEBUG_KEEP = 5  # 최근 몇 장만 남길지
_last_debug: dict[str, float] = {}


def save_debug(label: str, img, lines: list[OcrLine], folder: Path | None = None) -> None:
    """못 읽었을 때 찍은 그림과 OCR 글자를 logs/inbox_debug 에 남긴다(원인 확인용, 최근 5장만 - #197 최소 보관)."""
    now = time.time()
    if img is None or now - _last_debug.get(label, 0) < DEBUG_EVERY:
        return
    _last_debug[label] = now
    try:
        folder = folder or Path(__file__).resolve().parent.parent / "logs" / "inbox_debug"
        folder.mkdir(parents=True, exist_ok=True)
        stem = f"{label}_{dt.datetime.now():%Y%m%d_%H%M%S}"
        img.save(folder / f"{stem}.png")
        (folder / f"{stem}.txt").write_text(
            "\n".join(f"{ln.x:.0f},{ln.y:.0f},{ln.w:.0f},{ln.h:.0f} | {ln.text}" for ln in lines), encoding="utf-8")
        for old in sorted(folder.glob("*.png"))[:-DEBUG_KEEP]:
            old.unlink(missing_ok=True)
            old.with_suffix(".txt").unlink(missing_ok=True)
    except Exception:
        pass


SEARCH_IDLE = 60  # 검색 화면은 사람이 이만큼(초) 손을 뗐을 때만 지운다(찾던 중인 검색을 지우지 않게)


def leftover_search(children: list[tuple[int, str, str, int]]) -> int:
    """검색 결과 목록이 떠 있으면 그 검색칸(Edit) 창 번호, 아니면 0.
    children: 보이는 자식 창들의 (창 번호, 클래스, 제목, 너비)."""
    if not any(title.startswith("SearchListCtrl") and w > 0 for _h, _c, title, w in children):
        return 0
    return next((h for h, cls, _t, w in children if cls == "Edit" and w > 0), 0)


def clear_leftover_search(main: int, log: Callable[[str], None]) -> bool:
    """카톡 메인 창에 검색 결과가 남아 있으면 검색칸을 비워 채팅 목록으로 되돌린다(창을 앞으로 가져오지 않음).

    2026-12-15: 방을 검색한 뒤 검색 글자가 남으면 목록에 그 방 한 줄만 보여, 새 메시지를 계속 못 읽었다."""
    import win32con
    import win32gui

    from .kakao_names import _child_windows

    kids = []
    for h in _child_windows(main):
        if win32gui.IsWindowVisible(h):
            left, _t, right, _b = win32gui.GetWindowRect(h)
            kids.append((h, win32gui.GetClassName(h), win32gui.GetWindowText(h), right - left))
    box = leftover_search(kids)
    if not box:
        return False
    win32gui.SendMessage(box, win32con.WM_SETTEXT, 0, "")
    time.sleep(0.6)
    log("카톡에 남아 있던 검색을 지우고 채팅 목록으로 되돌렸습니다.")
    return True


def read_chat_list_windows(user_busy: bool, log: Callable[[str], None]) -> list[ChatRow] | None:
    """PC 카톡 채팅 목록 맨 위 화면을 읽는다. 지금 읽으면 안 되면(사람이 카톡을 쓰는 중 등) None."""
    import win32con
    import win32gui

    from .kakao_names import _dpi_aware, _keep_on_top, _list_window, _main_window, _scroll

    _dpi_aware()
    main = _main_window()
    fg = win32gui.GetForegroundWindow()
    if user_busy and fg == main:
        return None  # 사장님이 카톡 창을 쓰는 중
    placement = win32gui.GetWindowPlacement(main)[1]
    hidden = not win32gui.IsWindowVisible(main)
    minimized = placement == win32con.SW_SHOWMINIMIZED or win32gui.IsIconic(main)
    if (hidden or minimized) and user_busy:
        return None  # 꺼내면 화면이 바뀐다 - 손을 뗄 때 읽는다
    shown = False
    try:
        if hidden or minimized:
            _keep_on_top(main, True)
            shown = True
        if not user_busy and idle_seconds() >= SEARCH_IDLE:
            clear_leftover_search(main, log)
        lst = _list_window(main)
        if fg != main:  # 보고 있지 않을 때만 맨 위로 올린다(보는 중이면 그 화면 그대로 읽음)
            for _ in range(5):
                _scroll(lst, 15)
            time.sleep(0.4)
        img = _capture_window(lst)
        left, top, right, _bottom = win32gui.GetWindowRect(lst)
        if img is None:
            if user_busy:
                return None
            from PIL import ImageGrab

            _keep_on_top(main, True)
            shown = True
            img = ImageGrab.grab(bbox=win32gui.GetWindowRect(lst), all_screens=True)
        lines = _ocr_image(img, left, top)
        rows = parse_chat_list(lines, left, right - left)
        if not looks_like_chat_list(rows) and not user_busy:
            # PrintWindow 그림이 비거나 덜 그려졌을 수 있다 → 잠깐 맨 앞에 두고 화면 그대로 한 번 더
            from PIL import ImageGrab

            if shown:
                img = ImageGrab.grab(bbox=win32gui.GetWindowRect(lst), all_screens=True)
            else:
                topmost(main, True)
                try:
                    img = ImageGrab.grab(bbox=win32gui.GetWindowRect(lst), all_screens=True)
                finally:
                    topmost(main, False)
            lines = _ocr_image(img, left, top)
            rows = parse_chat_list(lines, left, right - left)
            if not looks_like_chat_list(rows):
                save_debug("kakao", img, lines)
    finally:
        if shown:
            _keep_on_top(main, False)
            try:
                if hidden:
                    win32gui.ShowWindow(main, win32con.SW_HIDE)
                elif minimized:
                    win32gui.ShowWindow(main, win32con.SW_MINIMIZE)
            except Exception:
                pass
    if not looks_like_chat_list(rows):
        log("카톡 새 메시지 확인: 지금 카톡 창이 '채팅' 목록이 아닌 것 같습니다(친구 목록·검색 결과 등). 채팅 탭을 누르고 검색은 지워 두세요.")
        return None
    return rows


class InboxWatcher:
    """agent.py 가 몇 분마다 check() 를 부른다."""

    def __init__(self, api, log: Callable[[str], None], state_path: Path, brain_dir: Path | None,
                 reader: Callable[[bool, Callable[[str], None]], list[ChatRow] | None] | None = None,
                 now: Callable[[], dt.datetime] = dt.datetime.now, label: str = "카톡", room_prefix: str = "",
                 source: str = "kakao", names=None,
                 opener: Callable[[list[ChatRow], Callable[[str], None]], list[str]] | None = None,
                 on_new: Callable[[list[ChatRow]], None] | None = None):
        self.api = api
        self.on_new = on_new  # 2026-12-16 새 줄을 받아 볼 곳(고객방 사진 송장: 미리보기가 '사진'인 방)
        # 2026-12-15 확실하지 않은 방 이름 → 그 방을 열어 창 제목을 읽는다(사장님 허락: 그 방은 읽음 처리됨). 카톡만.
        self.opener = opener
        self.names = names  # room_names.KnownRooms - OCR 방 이름을 정확한 이름으로(2026-12-10 '조선지간'→'조선치킨')
        self.source = source  # 사이트에 '잘 읽고 있음' 알릴 때 이름(kakao|viber)
        self.last_ping: dt.datetime | None = None
        self.label = label
        self.room_prefix = room_prefix
        self.log = log
        self.state_path = state_path
        self.state = InboxState.load(state_path)
        self.brain_dir = brain_dir
        self.reader = reader or read_chat_list_windows
        self.now = now
        self.warned = False

    def check(self, user_busy: bool) -> int:
        """반환: 새로 올린 방 수(못 읽었으면 0)."""
        try:
            rows = self.reader(user_busy, self.log)
        except Exception as exc:
            if not self.warned:
                self.log(f"{self.label} 새 메시지 확인 실패(계속 다시 시도): {exc}")
                self.warned = True
            return 0
        if rows is None:
            return 0
        self.warned = False
        rows = [r for r in rows if not is_folder_row(r)]  # 조용한 채팅방은 필요 없음(Leo 2026-12-11)
        if self.names is not None:
            self._learn_phone_rooms()
            unsure: list[tuple[ChatRow, str]] = []
            for r in rows:
                old = r.room
                known = self.state.aliases.get(alias_key(old))
                if known:
                    r.room = known  # 전에 방을 열어 확인한 이름
                else:
                    r.room, sure = self.names.correct(old)
                    if not sure:
                        unsure.append((r, old))
                self._rename_state(old, r.room)
            self._open_unsure(unsure, user_busy)
        first = not self.state.ready
        new, handled = self.state.diff_all(rows)
        self.state.save(self.state_path)
        if first:
            self.log(f"{self.label} 새 메시지 확인을 시작합니다(채팅 목록 {len(rows)}개 방 기준을 잡았습니다).")
        seen = self.now()
        stamp = seen.strftime("%Y-%m-%d %H:%M:%S")
        items = [{**{k: v for k, v in asdict(r).items() if k not in ("top", "left", "height")},
                  "room": self.room_prefix + r.room, "seen_at": stamp} for r in new]  # 화면 위치는 사이트에 안 보냄
        # 답장한 방은 방 이름과 시각만(대화 내용은 보내지 않음) - #197
        items += [{"room": self.room_prefix + r.room, "handled": 1, "seen_at": stamp} for r in handled]
        if items:
            self.api.inbox(items)
        if new and self.on_new is not None:
            try:
                self.on_new(new)
            except Exception as exc:  # 사진 줄 넣기가 실패해도 새 메시지 확인은 계속
                self.log(f"{self.label} 사진 방 표시 실패: {type(exc).__name__}")
        self.ping(seen)
        if handled:
            self.log(f"{self.label} 답장한 방 {len(handled)}개를 사이트에 알렸습니다.")
        if not new:
            return 0
        append_brain(self.brain_dir, new, seen, self.label)
        self.log(f"💬 {self.label} 새 메시지 {len(new)}개 방을 사이트에 올렸습니다: " + ", ".join(r.room for r in new[:5]))
        return len(new)

    def _learn_phone_rooms(self) -> None:
        """폰 알림에서 온 정확한 방 이름을 정답 목록에 더한다 → 방을 열어 볼(읽음 처리할) 일이 준다. 실패해도 계속."""
        fn = getattr(self.api, "phone_rooms", None)
        if fn is None or not hasattr(self.names, "learn"):
            return
        try:
            for name in fn():
                self.names.learn(name)  # 이미 아는 이름이면 아무것도 안 함
        except Exception:
            pass  # 사이트가 아직 옛 버전이거나 잠깐 끊김 - 다음 확인 때 다시

    def _rename_state(self, old: str, new: str) -> None:
        if old != new and old in self.state.rooms and new not in self.state.rooms:
            self.state.rooms[new] = self.state.rooms.pop(old)  # 이름만 고친 방을 새 방으로 보지 않게

    def _open_unsure(self, unsure: list[tuple["ChatRow", str]], user_busy: bool) -> None:
        """새 메시지(안 읽음)가 있는데 이름이 확실하지 않은 방을 열어 창 제목으로 정확한 이름을 얻는다.
        PC 를 쓰는 중이면 열지 않는다(화면을 가로채지 않게) - 그때는 '(이름 확인 필요)' 그대로 두고 다음에.
        첫 읽기(기준 잡기)·광고방(600명+)은 열지 않는다. 한 번에 OPEN_MAX 개까지."""
        if self.opener is None or user_busy or not self.state.ready:
            return
        todo = [(r, old) for r, old in unsure if r.unread > 0 and r.members < 600][:OPEN_MAX]
        if not todo:
            return
        try:
            titles = self.opener([r for r, _ in todo], self.log)
        except Exception as exc:
            self.log(f"{self.label} 방 이름 확인(방 열기) 실패: {exc}")
            return
        fixed = []
        for (r, old), title in zip(todo, titles):
            title = (title or "").strip()
            if not title or not plausible_title(old, title):
                continue  # 못 열었거나 그사이 목록이 바뀌어 다른 방이 열림 - 이번엔 그대로
            self.state.aliases[alias_key(old)] = title
            if len(self.state.aliases) > 400:
                for k in list(self.state.aliases)[: len(self.state.aliases) - 400]:
                    del self.state.aliases[k]
            if self.names is not None and hasattr(self.names, "learn"):
                self.names.learn(title)
            prev = r.room
            r.room = title
            self._rename_state(prev, title)
            fixed.append(title)
        if fixed:
            self.log(f"🔎 {self.label} 방 이름을 방을 열어 확인했습니다(읽음 처리됨): " + ", ".join(fixed))

    def ping(self, seen: dt.datetime) -> bool:
        """잘 읽었다고 사이트에 알린다(10분에 한 번까지). 바이버가 2시간 넘게 멈추면 도로시가 알림 - #197."""
        if self.last_ping is not None and (seen - self.last_ping).total_seconds() < PING_EVERY:
            return False
        fn = getattr(self.api, "inbox_ping", None)
        if fn is None:
            return False
        try:
            fn(self.source)
        except Exception:
            return False  # 다음 읽기 때 다시
        self.last_ping = seen
        return True


PING_EVERY = 600  # 초
OPEN_MAX = 3  # 한 번 확인에 이름 확인하려고 여는 방 수


def open_rows_windows(rows: list[ChatRow], log: Callable[[str], None]) -> list[str]:
    """방금 읽은 채팅 목록 줄들을 하나씩 열어 창 제목(정확한 방 이름)을 읽고 닫는다. 줄마다 제목(못 열면 "").
    read_chat_list_windows 가 목록을 맨 위로 올려 둔 그대로라 줄 위치가 맞다(그사이 순서가 바뀌면 부르는 쪽이 제목을 거른다)."""
    import win32con
    import win32gui
    import win32process

    from .kakao_names import _keep_on_top, _main_window, _open_and_read_title

    main = _main_window()
    pid = win32process.GetWindowThreadProcessId(main)[1]
    placement = win32gui.GetWindowPlacement(main)[1]
    hidden = not win32gui.IsWindowVisible(main)
    minimized = placement == win32con.SW_SHOWMINIMIZED or win32gui.IsIconic(main)
    _keep_on_top(main, True)
    try:
        time.sleep(0.3)
        return [_open_and_read_title(int(r.left + 30), int(r.top + max(r.height, 10) / 2), main, pid) for r in rows]
    finally:
        _keep_on_top(main, False)
        try:
            if hidden:
                win32gui.ShowWindow(main, win32con.SW_HIDE)
            elif minimized:
                win32gui.ShowWindow(main, win32con.SW_MINIMIZE)
        except Exception:
            pass


if sys.platform != "win32":  # 다른 OS 에서는 읽지 않는다(테스트는 reader 를 바꿔 끼운다)
    def read_chat_list_windows(user_busy: bool, log: Callable[[str], None]) -> list[ChatRow] | None:  # noqa: F811
        return None
