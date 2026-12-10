"""카톡 '채팅방 서랍' 창에서 방마다 아직 안 받은 파일을 받는다 (2026-12-10).

Leo 요청: "받지 않은 파일까지 전부 다 받아서 정리" / "새벽 12~6시에는 컴퓨터를 안 쓴다" / "600명 이상 방은 광고방".
2026-12-10 실제 화면에서 확인한 것:
  - 서랍 창(제목 '채팅방 서랍')은 왼쪽에 모든 방 목록(이름 + 인원수), 오른쪽에 사진/동영상·파일·링크 탭이 있다.
  - 왼쪽 목록에서 방을 바꾸면 방 창을 열지 않는다 → 상대 화면의 '1' 이 지워지지 않는다.
  - 파일 카드: 이름 / '유효기간 YYYY-MM-DD' / '크기 · 저장됨'. 유효기간(보낸 날 + 약 2주)이 지나면 받을 수 없다.
  - 카드 왼쪽 위를 누르면 선택(여러 개 가능), 아래 ↓ 를 누르면 저장 창 없이 Documents\\카카오톡 받은 파일 로 저장되고
    '저장 결과(저장 완료 : N개 / 실패 : M개)' 창이 뜬다. 받은 파일은 기존 file_watch 가 Leo-Brain 으로 복사한다.
  - 프로그램은 서랍 창을 열 수 없다(메뉴 '파일' 클릭·Ctrl+J 가 무시됨). Leo 가 아무 방에서 Ctrl+J 로 한 번 열어 두면
    그 창을 계속 쓴다(최소화해 둬도 됨). 창이 없으면 그날은 건너뛰고 로그로 알린다.
  - 키보드 입력(Ctrl+A 등)은 이 창이 무시한다 → 마우스로만 다룬다.

'저장됨' 표시는 믿지 않는다(2026-12-10 Leo "나중에 다 구글 드라이브로 옮길 거라 저장됨이 안 나온다,
구글 드라이브에 있는 파일이랑 대조해야 한다"):
  - 받기 전: 밤마다 G:\내 드라이브 전체의 (이름, 크기) 목록(DriveIndex)을 만들고, 카드의 크기가 거의 같고 이름이 비슷한
    파일이 있으면 받지 않는다(OCR 이 '거래처'를 '거대저'로 읽어도 맞도록 이름은 비슷함으로 본다).
  - 받은 뒤: 새로 생긴 파일이 드라이브에 이름·크기까지 똑같이 있으면 방금 받은 사본만 지운다(안전장치).
  - 한 번 받은 카드(방|이름|유효기간)는 ledger 에 남겨 다음 밤에 다시 고르지 않는다(유효기간이 지나면 지운다).

사진/동영상 탭은 카드에 글자가 없어 유효기간·저장 여부를 못 읽어서 아직 하지 않는다.
순수 함수(parse_cards, cards_to_get, parse_save_result, find_text)는 tests/test_drawer_files.py.
"""
from __future__ import annotations

import datetime as dt
import difflib
import json
import os
import re
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT / "logs" / "drawer_files.json"
DRAWER_TITLE = "채팅방 서랍"
MAX_ROOM_PAGES = 120
MAX_CARD_PAGES = 15

# 서랍 창 안 위치(창 왼쪽 위 기준, 2026-12-10 이 PC 화면에서 잰 값). 글자 인식으로 못 찾을 때만 쓴다.
DOWNLOAD_FROM_RIGHT, DOWNLOAD_FROM_BOTTOM = 40, 31  # 아래 막대의 ↓
CHECK_ABOVE_NAME = 54  # 카드 이름 첫 줄에서 위로 이만큼 = 선택 동그라미

EXPIRE_RE = re.compile(r"유\s*효\s*기\s*간\D*(\d{4})\s*[-.]\s*(\d{1,2})\s*[-.]\s*(\d{1,2})")
RESULT_RE = re.compile(r"완료\D*(\d+)\D+실패\D*(\d+)")
SIZE_RE = re.compile(r"([0-9SOoIl|]+(?:[.,][0-9SOoIl|]+)?)\s*([KMG]?B)\b", re.I)
DRIVE_ROOT = Path(r"G:\내 드라이브")


@dataclass
class Card:
    name: str
    expires: dt.date | None
    saved: bool
    x: float  # 선택 동그라미를 누를 화면 위치
    y: float
    size: int | None = None  # 카드에 적힌 크기(바이트, 소수 둘째 자리까지라 대략)


# ───────────────────────── 순수 함수 ─────────────────────────
def parse_cards(lines) -> list[Card]:
    """파일 탭 OCR 줄 → 카드. '유효기간' 줄을 기준으로 같은 칸(x)의 위쪽 줄 = 이름, 바로 아래 줄 = 크기·저장됨."""
    anchors = [ln for ln in lines if EXPIRE_RE.search(ln.text)]
    cards: list[Card] = []
    for a in anchors:
        m = EXPIRE_RE.search(a.text)
        try:
            exp = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            exp = None
        col = [ln for ln in lines if ln is not a and abs(ln.x - a.x) <= 12]
        above = sorted((ln for ln in col if 0 < a.y - ln.y <= 45), key=lambda ln: ln.y)
        below = [ln for ln in col if 0 < ln.y - a.y <= 50]
        name = "".join(ln.text.strip() for ln in above) or "?"
        first_y = above[0].y if above else a.y - 23
        saved = any("저장" in ln.text for ln in below)
        size = next((card_size(ln.text) for ln in below if card_size(ln.text)), None)
        cards.append(Card(name=name, expires=exp, saved=saved, x=a.x, y=first_y - CHECK_ABOVE_NAME, size=size))
    return cards


def card_size(text: str) -> int | None:
    """'76.SSKB • 저장됨' → 78387. OCR 이 5 를 S, 0 을 O, 1 을 l·| 로 읽는 것을 고친다."""
    m = SIZE_RE.search(text or "")
    if not m:
        return None
    num = m.group(1).translate(str.maketrans("SOoIl|,", "5001 1.")).replace(" ", "")
    try:
        v = float(num)
    except ValueError:
        return None
    return int(v * {"B": 1, "KB": 1024, "MB": 1024 ** 2, "GB": 1024 ** 3}[m.group(2).upper()])


def norm_name(name: str) -> str:
    """비교용 이름: 소문자, ' (1)' 같은 중복 번호·빈칸·기호 빼기, OCR 이 헷갈리는 글자 맞추기."""
    t = (name or "").lower().replace("|", "l")
    t = re.sub(r"\s*\(\d+\)(?=\.[^.]+$)", "", t)
    return re.sub(r"[\s_\-.,()\[\]·•]+", "", t)


class DriveIndex:
    """구글 드라이브(와 받은 파일 폴더)에 이미 있는 파일 (이름, 크기) 목록."""

    def __init__(self, entries=()):
        self.by_size: dict[int, list[str]] = {}
        for name, size in entries:
            self.add(name, size)

    def add(self, name: str, size: int) -> None:
        self.by_size.setdefault(size, []).append(norm_name(name))

    @classmethod
    def scan(cls, roots, log=None) -> "DriveIndex":
        idx = cls()
        stack = [str(r) for r in roots]
        while stack:  # os.scandir 의 entry.stat() 은 Windows 에서 목록을 읽을 때 같이 온 크기를 써서 빠르다
            try:        # (파일마다 os.stat 을 부르면 구글 드라이브 스트리밍 폴더에서 몇십 분 걸림 - 2026-12-10)
                with os.scandir(stack.pop()) as it:
                    for e in it:
                        try:
                            if e.is_dir(follow_symlinks=False):
                                stack.append(e.path)
                            elif e.is_file(follow_symlinks=False):
                                idx.add(e.name, e.stat(follow_symlinks=False).st_size)
                        except OSError:
                            pass
            except OSError:
                pass
        if log:
            log(f"📎 서랍: 드라이브 파일 {sum(len(v) for v in idx.by_size.values())}개와 대조합니다.")
        return idx

    def has_card(self, card: Card, min_ratio: float = 0.6) -> bool:
        """카드와 크기가 거의 같고(±0.6% 또는 ±600바이트) 이름이 비슷한 파일이 있나."""
        if not card.size:
            return False
        tol = max(card.size * 0.006, 600)
        want = norm_name(card.name)
        for size, names in self.by_size.items():
            if abs(size - card.size) <= tol:
                if any(difflib.SequenceMatcher(None, want, n).ratio() >= min_ratio for n in names):
                    return True
        return False

    def has_exact(self, name: str, size: int) -> bool:
        return norm_name(name) in self.by_size.get(size, [])


def ledger_key(room: str, card: Card) -> str:
    return f"{room}|{card.name}|{card.expires}"


def cards_to_get(cards: list[Card], today: dt.date, picked: set, have: Callable[[Card], bool] = lambda c: False,
                 ledger: dict | None = None, room: str = "") -> list[Card]:
    """받을 카드: 유효기간이 오늘 이후 + 이번에 아직 안 고름 + 예전에 받은 기록 없음 + 드라이브에 없음.
    '저장됨'은 받은 파일 폴더에 아직 있다는 뜻이라(그러면 file_watch 가 이미 복사) 그것도 건너뛴다."""
    ledger = ledger or {}
    return [c for c in cards if c.expires is not None and c.expires >= today and not c.saved
            and (c.name, c.expires) not in picked and ledger_key(room, c) not in ledger and not have(c)]


def all_expired(cards: list[Card], today: dt.date) -> bool:
    """이 화면의 카드가 모두 유효기간이 지났으면 더 아래(더 오래된 것)는 볼 필요가 없다."""
    return bool(cards) and all(c.expires is not None and c.expires < today for c in cards)


def parse_save_result(text: str) -> tuple[int, int] | None:
    m = RESULT_RE.search(re.sub(r"\s+", " ", text))
    return (int(m.group(1)), int(m.group(2))) if m else None


def find_text(lines, word: str, max_y: float | None = None):
    """OCR 줄 가운데 글자가 word 와 같은 첫 줄(탭 이름 찾기)."""
    for ln in lines:
        if ln.text.strip() == word and (max_y is None or ln.y < max_y):
            return ln
    return None


# ───────────────────────── 상태 ─────────────────────────
class DrawerState:
    """밤마다 끝낸 방(done)과 그날 다 돌았는지(finished). 같은 밤에 멈추면 이어서 한다."""

    def __init__(self, path: Path = STATE_FILE):
        self.path = path
        try:
            self.data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}

    def night(self, day: dt.date) -> dict:
        if self.data.get("day") != day.isoformat():
            ledger = {k: v for k, v in self.data.get("ledger", {}).items() if v >= day.isoformat()}  # 유효기간 지난 기록 지움
            self.data = {"day": day.isoformat(), "done": [], "finished": False, "got": 0, "failed": 0,
                         "dup": 0, "skipped_have": 0, "ledger": ledger}
        return self.data

    def save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass


# ───────────────────────── 화면 ─────────────────────────
def find_drawer() -> int | None:
    import win32gui

    found: list[int] = []

    def cb(h, _):
        if win32gui.GetClassName(h) == "EVA_Window_Dblclk" and win32gui.GetWindowText(h).strip() == DRAWER_TITLE:
            found.append(h)
    win32gui.EnumWindows(cb, None)
    return found[0] if found else None


def _parts(drawer: int) -> tuple[int, int]:
    """(왼쪽 방 목록, 오른쪽 카드 칸)."""
    import win32gui

    lists: list[int] = []
    panes: list[int] = []

    def cb(h, _):
        if not win32gui.IsWindowVisible(h):
            return
        c = win32gui.GetClassName(h)
        if c.startswith("EVA_VH_ListControl"):
            lists.append(h)
        elif c == "EVA_Window_Dblclk":
            panes.append(h)
    win32gui.EnumChildWindows(drawer, cb, None)
    if not lists or not panes:
        raise RuntimeError("서랍 창 안의 방 목록·카드 칸을 찾지 못했습니다.")
    left = min(lists, key=lambda h: win32gui.GetWindowRect(h)[0])
    pane = max(panes, key=lambda h: (lambda r: (r[2] - r[0]) * (r[3] - r[1]))(win32gui.GetWindowRect(h)))
    return left, pane


def _ocr(hwnd: int):
    import win32gui

    from .kakao_inbox import _capture_window, _ocr_image
    left, top, right, bottom = win32gui.GetWindowRect(hwnd)
    img = _capture_window(hwnd)
    if img is None:
        from PIL import ImageGrab
        img = ImageGrab.grab(bbox=(left, top, right, bottom), all_screens=True)
    return _ocr_image(img, left, top), (left, top, right, bottom)


def _click(x: float, y: float) -> None:
    import win32api
    import win32con
    win32api.SetCursorPos((int(x), int(y)))
    time.sleep(0.25)
    win32api.mouse_event(win32con.MOUSEEVENTF_LEFTDOWN, 0, 0)
    time.sleep(0.05)
    win32api.mouse_event(win32con.MOUSEEVENTF_LEFTUP, 0, 0)


def _front(drawer: int) -> None:
    import win32con
    import win32gui
    if win32gui.IsIconic(drawer):
        win32gui.ShowWindow(drawer, win32con.SW_RESTORE)
        time.sleep(0.6)
    try:
        win32gui.SetForegroundWindow(drawer)
    except Exception:
        from .kakao_pc import Win32KakaoDriver
        Win32KakaoDriver(search_tab="chats")._bring_to_front(drawer)
    time.sleep(0.4)
    if win32gui.GetForegroundWindow() != drawer:
        raise RuntimeError("서랍 창을 맨 앞으로 가져오지 못했습니다(다른 창에 누르지 않도록 멈춥니다).")


def _close_result(before: set[int], log) -> tuple[int, int] | None:
    """↓ 뒤에 뜬 '저장 결과' 창을 읽고 닫는다.
    먼저 '파일 저장 - 저장하는 중입니다(1/2)' 진행 창이 뜨는데, 이 창을 닫으면 받기가 취소된다(2026-12-10 시험에서 확인).
    그래서 '완료 N개 / 실패 M개' 가 읽히는 창만 닫고, 진행 창이 보이는 동안은 기다린다."""
    import win32con
    import win32gui

    from .kakao_pc import Win32KakaoDriver
    drv = Win32KakaoDriver(search_tab="chats")
    start = time.time()
    last_progress = start
    while time.time() - last_progress < 60 and time.time() - start < 30 * 60:
        time.sleep(1.0)
        new = [h for h in set(drv._kakao_windows()) - before if win32gui.GetWindowText(h).strip() == ""]
        for h in new:
            lines, _r = _ocr(h)
            text = " ".join(ln.text for ln in lines)
            res = parse_save_result(text)
            if res is not None:
                win32gui.PostMessage(h, win32con.WM_CLOSE, 0, 0)
                return res
            if "중입니다" in text or "bytes" in text:
                last_progress = time.time()  # 아직 받는 중 - 닫지 않는다
    log("📎 서랍: '저장 결과' 창을 읽지 못했습니다(진행 창이 1분 넘게 안 보이거나 30분이 지남).")
    return None


def _snapshot(folders: list[Path]) -> dict[Path, int]:
    out: dict[Path, int] = {}
    for f in folders:
        try:
            for p in f.iterdir():
                if p.is_file():
                    out[p] = p.stat().st_size
        except OSError:
            pass
    return out


def remove_duplicates(before: dict[Path, int], after: dict[Path, int], index: DriveIndex) -> tuple[int, list[Path]]:
    """↓ 로 새로 생긴 파일 가운데 드라이브에 이름·크기까지 같은 것이 이미 있으면 지운다. 반환 (지운 수, 남긴 파일)."""
    removed, kept = 0, []
    for p, size in after.items():
        if p in before:
            continue
        if index.has_exact(p.name, size):
            try:
                p.unlink()
                removed += 1
                continue
            except OSError:
                pass
        kept.append(p)
        index.add(p.name, size)
    return removed, kept


def room_files(drawer: int, today: dt.date, guard, log, room: str = "", index: DriveIndex | None = None,
               night: dict | None = None, folders: list[Path] | None = None) -> tuple[int, int]:
    """지금 고른 방의 파일 탭에서 받을 카드를 모두 골라 ↓. 반환 (새로 남긴 파일 수, 실패 수)."""
    index = index or DriveIndex()
    night = night if night is not None else {"ledger": {}, "skipped_have": 0, "dup": 0}
    folders = folders or []
    import win32gui

    from .kakao_names import _scroll
    from .kakao_pc import Win32KakaoDriver
    _lst, pane = _parts(drawer)
    wl, _wr = _ocr(drawer)
    tab = find_text(wl, "파일", max_y=win32gui.GetWindowRect(pane)[1])
    if tab is not None:  # 방을 바꿔도 탭은 그대로지만, 확실히 파일 탭으로
        _front(drawer)
        _click(tab.x + tab.w / 2, tab.y + tab.h / 2)
        time.sleep(1.0)
        guard.mark()
    for _ in range(30):
        _scroll(pane, 10)  # 맨 위(최신)로
    time.sleep(0.6)
    picked: set[tuple[str, dt.date | None]] = set()
    chosen: list[Card] = []
    prev = None
    for _page in range(MAX_CARD_PAGES):
        guard.check()
        lines, (pl, pt, pr, pb) = _ocr(pane)
        cards = parse_cards(lines)
        key = [(c.name, c.expires) for c in cards]
        if key == prev:
            break
        prev = key
        for c in cards:
            if c.expires and c.expires >= today and not c.saved and index.has_card(c) \
                    and (c.name, c.expires) not in picked:
                night["skipped_have"] += 1
                picked.add((c.name, c.expires))  # 드라이브에 있음 - 같은 밤에 다시 세지 않게
        for c in cards_to_get(cards, today, picked, index.has_card, night["ledger"], room):
            if pt + 5 < c.y < pb - 80:  # 아래 '선택' 막대에 가린 카드는 다음 화면에서
                _front(drawer)
                _click(c.x, c.y)
                guard.mark()
                picked.add((c.name, c.expires))
                chosen.append(c)
                time.sleep(0.3)
        guard.mark()
        if all_expired(cards, today):
            break
        _scroll(pane, -3)
        time.sleep(0.6)
    if not chosen:
        return 0, 0
    l, t, r, b = win32gui.GetWindowRect(drawer)
    before = set(Win32KakaoDriver(search_tab="chats")._kakao_windows())
    files_before = _snapshot(folders)
    _front(drawer)
    _click(r - DOWNLOAD_FROM_RIGHT, b - DOWNLOAD_FROM_BOTTOM)
    res = _close_result(before, log)
    guard.mark()
    time.sleep(1.0)
    dup, kept = remove_duplicates(files_before, _snapshot(folders), index)
    night["dup"] += dup
    failed = res[1] if res else len(chosen)
    if res and res[1] == 0:  # 모두 받았을 때만 기록(실패가 섞이면 어느 것인지 몰라 다음 밤에 다시 - 받은 것은 중복 검사로 지움)
        for c in chosen:
            if c.expires:
                night["ledger"][ledger_key(room, c)] = c.expires.isoformat()
    return len(kept), failed


def run(today: dt.date, state: DrawerState, guard, log, time_up: Callable[[], bool], is_ad_room) -> None:
    """서랍 왼쪽 목록을 위에서부터 끝까지, 방마다 room_files."""
    if sys.platform != "win32":
        return
    import win32gui

    from .kakao_inbox import parse_chat_list
    from .kakao_names import _dpi_aware, _scroll
    d = state.night(today)
    if d["finished"]:
        return
    _dpi_aware()
    drawer = find_drawer()
    if not drawer:
        log("📎 서랍: '채팅방 서랍' 창이 없어 파일 받기를 건너뜁니다. 아무 카톡 방에서 Ctrl+J 로 열어 두세요(최소화해도 됨).")
        d["finished"] = True
        state.save()
        return
    from .file_watch import default_sources
    folders = [f for _label, fs, _dest in default_sources()[:1] for f in fs]  # 카톡 받은 파일 폴더
    roots = [Path(x) for x in os.getenv("KF_DRIVE_INDEX_DIRS", "").split(";") if x.strip()] or [DRIVE_ROOT]
    index = DriveIndex.scan([r for r in roots if r.is_dir()] + folders, log)
    _front(drawer)
    guard.mark()
    lst, _pane = _parts(drawer)
    for _ in range(40):
        _scroll(lst, 15)  # 방 목록 맨 위로
    time.sleep(0.6)
    seen: set[str] = set()
    prev: list[str] = []
    for _page in range(MAX_ROOM_PAGES):
        guard.check()
        lines, (l, t, r, b) = _ocr(lst)
        from .room_names import fix_rows, known_rooms
        rows = fix_rows(parse_chat_list(lines, l, r - l), known_rooms())
        names = [x.room for x in rows]
        if not rows or names == prev:
            d["finished"] = True
            break
        prev = names
        for row in rows:
            if row.room in seen or row.room in d["done"]:
                continue
            seen.add(row.room)
            if row.room.replace(" ", "") in ("전체", "전제") or is_ad_room(row) or not (t + 4 < row.top < b - 20):
                continue
            if time_up():
                state.save()
                return
            _front(drawer)
            _click(l + 120, row.top + max(row.height, 10) / 2)
            time.sleep(1.5)
            guard.mark()
            got, failed = room_files(drawer, today, guard, log, row.room, index, d, folders)
            if got or failed:
                log(f"📎 서랍 '{row.room}': 파일 {got}개 받음" + (f", {failed}개 실패" if failed else ""))
            d["got"] += got
            d["failed"] += failed
            d["done"].append(row.room)
            state.save()
        _scroll(lst, -4)
        time.sleep(0.6)
        guard.mark()
    state.save()
    log(f"📎 서랍 파일 받기 끝: 방 {len(d['done'])}개, 새 파일 {d['got']}개, 실패 {d['failed']}개, "
        f"드라이브에 이미 있어 건너뜀 {d['skipped_have']}개, 받은 뒤 중복이라 지움 {d['dup']}개")
