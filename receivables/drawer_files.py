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

사진/동영상 탭(2026-12-10 Leo "사진/동영상 탭도 받게 해줘"): 썸네일만 있고 이름·크기·유효기간 글자가 없다.
  - 탭 오른쪽 위 전체 개수('90개')를 방마다 기억(photo_counts)하고, 다음 밤에는 늘어난 만큼만 맨 위(최신)부터 고른다.
    처음 보는 방은 최근 FIRST_PHOTOS_MAX 장까지. 유효기간이 지난 것은 '실패'로만 센다.
  - 썸네일 위치는 그림에서 찾는다: 썸네일은 연회색 테두리(밝기 ~230)가 있는 122px 네모, 배경은 흰색(255).
    내릴 때는 앞 화면과 줄 밝기를 맞춰 얼마나 내려갔는지 재서 같은 썸네일을 두 번 세지 않는다.
  - 받은 이름은 KakaoTalk_YYYYMMDD_HHMMSSmmm.png(보낸 시각) → 받은 뒤 드라이브와 이름·크기로 대조해 중복은 지운다.
  - 탭 글자 '사진/동영상 파일 링크'는 OCR 에서 한 줄로 붙어 나온다 → 줄 시작 x 에서 떨어진 거리로 누른다(tab_point).
순수 함수(parse_cards, cards_to_get, parse_save_result, find_text)는 tests/test_drawer_files.py.
"""
from __future__ import annotations

import datetime as dt
import difflib
import json
import os
import re
import shutil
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
FIRST_PHOTOS_MAX = 200  # 처음 보는 방에서 고를 최근 사진 수(그보다 오래된 것은 대개 유효기간이 지남)
PHOTO_MARGIN = 3  # 늘어난 수보다 더 받을 장수(같은 날 지운 사진이 있으면 개수가 덜 늘어 놓칠 수 있어서 - 2026-12-10)
PHOTO_BATCH = 50  # 한 번에 ↓ 할 사진 수
THUMB_PITCH, THUMB_SIZE = 132, 122  # 사진 칸 간격·크기(이 PC 100% 배율에서 잰 값)
TAB_OFFSETS = {"사진": 35, "파일": 103, "링크": 149}  # 탭 줄 시작 x 에서 각 탭 가운데까지

# 서랍 창 안 위치(창 왼쪽 위 기준, 2026-12-10 이 PC 화면에서 잰 값). 글자 인식으로 못 찾을 때만 쓴다.
DOWNLOAD_FROM_RIGHT, DOWNLOAD_FROM_BOTTOM = 40, 31  # 아래 막대의 ↓
CHECK_ABOVE_NAME = 54  # 카드 이름 첫 줄에서 위로 이만큼 = 선택 동그라미

EXPIRE_RE = re.compile(r"유\s*효\s*기\s*간\D*(\d{4})\s*[-.]\s*(\d{1,2})\s*[-.]\s*(\d{1,2})")
# "저장 완료: 2개 / 실패: 0개". OCR 이 "실패"를 빠뜨리기도 해서("저장 완료: 20개 / : 0개") / 뒤 숫자를 실패 수로 본다.
RESULT_RE = re.compile(r"완료\s*:?\s*(\d+)\s*개?\s*/[^\d]*?(\d+)")
SIZE_RE = re.compile(r"([0-9SOoIl|]+(?:[.,][0-9SOoIl|]+)?)\s*([KMG]?B)\b", re.I)
DRIVE_ROOT = Path(r"G:\내 드라이브")
PHOTOS_ON = os.getenv("KF_NIGHT_DRAWER_PHOTOS", "1").strip() not in ("0", "false", "끔", "")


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


COUNT_RE = re.compile(r"^(\d[\d,]*)\s*개$")


def tab_point(lines, which: str, max_y: float) -> tuple[float, float] | None:
    """'사진/동영상 파일 링크' 한 줄(또는 따로 읽힌 탭 글자)에서 which 탭을 누를 화면 위치."""
    for ln in lines:
        t = ln.text.strip()
        if ln.y >= max_y:
            continue
        if t.startswith("사진") and ("파일" in t or "링크" in t):
            return ln.x + TAB_OFFSETS[which], ln.y + ln.h / 2
    for ln in lines:  # 탭 글자가 따로 읽힌 경우
        if ln.y < max_y and ln.text.strip().startswith(which):
            return ln.x + ln.w / 2, ln.y + ln.h / 2
    return None


def tab_count(lines, max_y: float) -> int | None:
    """탭 줄 오른쪽 끝의 전체 개수('90개')."""
    found = [ln for ln in lines if ln.y < max_y and COUNT_RE.match(ln.text.strip())]
    if not found:
        return None
    ln = max(found, key=lambda x: x.x)
    return int(COUNT_RE.match(ln.text.strip()).group(1).replace(",", ""))


def find_thumbs(gray, size: int = THUMB_SIZE, pitch: int = THUMB_PITCH, cols: int = 3) -> list[tuple[int, int]]:
    """사진 칸 그림(흑백 numpy 배열, 칸 왼쪽 위 = 0,0)에서 다 보이는 썸네일들의 (칸 번호, 위 y). 위→아래, 왼→오른 순."""
    import numpy as np
    h, w = gray.shape
    out: list[tuple[int, int]] = []
    for c in range(cols):
        x0 = c * pitch
        if x0 + size > w:
            break
        # 가운데가 흰 썸네일(영수증 사진 등)도 있어 속 내용이 아니라 왼쪽·오른쪽 테두리 세로줄로 찾는다.
        left = gray[:, x0: x0 + 3].min(axis=1)
        right = gray[:, x0 + size - 3: x0 + size].min(axis=1)
        rows = (left < 250) & (right < 250)
        y = 0
        while y < h:
            if rows[y]:
                start = y
                while y < h and rows[y]:
                    y += 1
                if size - 12 <= y - start <= size + 12 and start > 0 and y < h:  # 위아래가 잘리지 않은 것만
                    out.append((c, start))
            else:
                y += 1
    return sorted(out, key=lambda t: (t[1] // 20, t[0]))


def thumb_selected(gray, col: int, top: int, size: int = THUMB_SIZE, pitch: int = THUMB_PITCH) -> bool:
    """이미 골라진(체크된) 썸네일인지. 골라지면 네 변에 굵은 검은 테두리가 생긴다.
    휴대폰 캡처처럼 좌우만 검은 사진도 있어 네 변이 모두 검을 때만 골라진 것으로 본다."""
    x, t, o, m = col * pitch, top, 1, 5
    sides = [gray[t + m:t + size - m, x + o], gray[t + m:t + size - m, x + size - 1 - o],
             gray[t + o, x + m:x + size - m], gray[t + size - 1 - o, x + m:x + size - m]]
    return all(len(sd) and float((sd < 100).mean()) >= 0.95 for sd in sides)


def measure_shift(prev, new, min_overlap: int = 120) -> int | None:
    """앞 화면(prev)과 내린 뒤 화면(new)의 줄 밝기를 맞춰 몇 px 내려갔는지. 못 맞추면 None."""
    import numpy as np
    a = prev.mean(axis=1)
    b = new.mean(axis=1)
    n = min(len(a), len(b))
    best, best_s = None, None
    for s in range(0, n - min_overlap):
        d = float(np.abs(a[s:n] - b[:n - s]).mean())
        if best is None or d < best:
            best, best_s = d, s
    return best_s if best is not None and best < 2.0 else None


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
                         "dup": 0, "skipped_have": 0, "ledger": ledger,
                         "photo_counts": self.data.get("photo_counts", {}), "photos_got": 0, "photos_failed": 0}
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
            elif "저장 결과" in text or "폴더 열기" in text:
                # 결과 창인데 숫자를 못 읽음 - 그대로 두면 다음 방에서 서랍을 앞으로 못 가져와 멈추므로 닫는다
                win32gui.PostMessage(h, win32con.WM_CLOSE, 0, 0)
                log(f"📎 서랍: '저장 결과' 창 글자를 읽지 못해 그냥 닫았습니다: {text[:60]}")
                return None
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


def _go_tab(drawer: int, which: str, guard) -> int | None:
    """서랍 오른쪽의 which 탭('사진'|'파일')을 누르고, 그 탭의 전체 개수를 돌려준다."""
    import win32gui
    _lst, pane = _parts(drawer)
    pane_top = win32gui.GetWindowRect(pane)[1]
    wl, (l, t, _r, _b) = _ocr(drawer)
    pt = tab_point(wl, which, pane_top) or (l + 284 + TAB_OFFSETS[which], t + 197)  # 못 읽으면 잰 위치
    _front(drawer)
    _click(*pt)
    time.sleep(1.2)
    guard.mark()
    wl, _r2 = _ocr(drawer)
    return tab_count(wl, win32gui.GetWindowRect(_parts(drawer)[1])[1])


def _pane_gray(pane: int):
    import numpy as np
    import win32gui

    from .kakao_inbox import _capture_window
    r = win32gui.GetWindowRect(pane)
    img = _capture_window(pane)
    if img is None:
        from PIL import ImageGrab
        img = ImageGrab.grab(bbox=r, all_screens=True)
    return np.asarray(img.convert("L")).astype(np.int16), r


def room_photos(drawer: int, guard, log, room: str, index: "DriveIndex", night: dict,
                folders: list[Path], first_max: int = FIRST_PHOTOS_MAX) -> tuple[int, int]:
    """사진/동영상 탭에서 새로 늘어난 만큼 맨 위부터 골라 ↓(PHOTO_BATCH 장씩). 반환 (새로 남긴 수, 실패 수).
    first_max: 처음 보는 방에서 고를 최근 장수(방 사진 받기 room_photo 는 몇 장만)."""
    import win32gui

    from .kakao_names import _scroll
    count = _go_tab(drawer, "사진", guard)
    if not count:
        return 0, 0
    counts = night.setdefault("photo_counts", {})
    last = counts.get(room)
    want = (count - last + PHOTO_MARGIN if count > last else 0) if last is not None else min(count, first_max)
    want = min(want, count)
    if want <= 0:
        counts[room] = count  # 지워져서 줄어든 경우도 지금 수로
        return 0, 0
    _lst, pane = _parts(drawer)
    for _ in range(30):
        _scroll(pane, 10)  # 맨 위(최신)로
    time.sleep(0.8)
    kept_total, failed_total, picked, batch = 0, 0, 0, 0
    all_read = True  # 결과 창을 모두 읽었는지(로그용)
    seen: set[tuple[int, int]] = set()  # (칸, 내용 위치 y) - 내린 만큼 더해 같은 썸네일을 다시 세지 않음
    offset = 0
    prev = None
    for _page in range(200):
        guard.check()
        gray, (pl, pt, pr, pb) = _pane_gray(pane)
        if prev is not None:
            s = measure_shift(prev, gray)
            if s is None:  # 부드럽게 내려가는 중에 찍혔을 수 있어 한 번 더
                time.sleep(0.6)
                gray, (pl, pt, pr, pb) = _pane_gray(pane)
                s = measure_shift(prev, gray)
            if s is None or s == 0:
                break  # 더 내려가지 않음(끝) 또는 못 맞춤
            offset += s
        prev = gray
        for c, top in find_thumbs(gray):
            key = (c, (offset + top) // 20)
            if key in seen:
                continue
            seen.add(key)
            if picked >= want:
                break
            if not thumb_selected(gray, c, top):  # 이미 골라진 걸 다시 누르면 선택이 풀린다
                _front(drawer)
                _click(pl + c * THUMB_PITCH + 16, pt + top + 14)
                guard.mark()
            picked += 1
            batch += 1
            time.sleep(0.25)
        if batch >= PHOTO_BATCH or (picked >= want and batch):
            k, f, ok = _download_selected(drawer, guard, log, index, folders, batch)
            kept_total, failed_total, batch, all_read = kept_total + k, failed_total + f, 0, all_read and ok
            _lst, pane = _parts(drawer)
            prev = None  # 받은 뒤 화면이 바뀌었을 수 있으니 다시 잼
            gray, _r = _pane_gray(pane)
            prev = gray
        if picked >= want:
            break
        prev, _r = _pane_gray(pane)  # 누르면 체크·검은 테두리가 생겨 화면이 바뀌므로 내리기 직전 화면으로 비교
        _scroll(pane, -1)  # 한 칸 ≈ 90px. 서랍 창이 작으면 사진 칸이 300px 남짓이라 많이 내리면 앞 화면과 못 맞춘다
        time.sleep(0.7)
    if batch:
        k, f, ok = _download_selected(drawer, guard, log, index, folders, batch)
        kept_total, failed_total, all_read = kept_total + k, failed_total + f, all_read and ok
    # 결과 창을 못 읽었어도 개수는 기억한다. 2026-12-11 첫 밤: 못 읽은 방은 대개 오래돼 유효기간이 지난 사진뿐이라,
    # 기억하지 않으면 밤마다 같은 방에서 최대 200장을 다시 골라 몇 분씩 버린다.
    if not all_read:
        log(f"📎 서랍 '{room}': 결과 창을 다 읽지 못했지만 사진 수 {count}개를 기억합니다(다음 밤엔 늘어난 것만).")
    counts[room] = count
    return kept_total, failed_total


def _download_selected(drawer: int, guard, log, index: "DriveIndex", folders: list[Path], n: int) -> tuple[int, int, bool]:
    """지금 고른 것들을 ↓ 로 받고 결과 창을 닫고 중복을 지운다. 반환 (새로 남긴 수, 실패 수, 결과 창을 읽었는지)."""
    import win32gui

    from .kakao_pc import Win32KakaoDriver
    l, t, r, b = win32gui.GetWindowRect(drawer)
    before = set(Win32KakaoDriver(search_tab="chats")._kakao_windows())
    files_before = _snapshot(folders)
    _front(drawer)
    _click(r - DOWNLOAD_FROM_RIGHT, b - DOWNLOAD_FROM_BOTTOM)
    res = _close_result(before, log)
    guard.mark()
    time.sleep(1.0)
    dup, kept = remove_duplicates(files_before, _snapshot(folders), index)
    log(f"📎 서랍 사진·동영상: {n}개 골라 받음 → 새로 남김 {len(kept)}, 이미 있어 지움 {dup}"
        + (f", 실패 {res[1]}" if res and res[1] else "") + ("" if res else " (결과 창 못 읽음)"))
    return len(kept), (res[1] if res else max(0, n - len(kept) - dup)), res is not None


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
    _go_tab(drawer, "파일", guard)
    _lst, pane = _parts(drawer)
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


def is_all_row(room: str, members: int = 0) -> bool:
    """서랍 목록 맨 위 '전체'(모든 방 합친 것) 줄인지. 이름 바로잡기가 '(이름 확인 필요)'를 붙이거나
    OCR 이 '전제'처럼 읽어도 걸러지게 한다."""
    base = re.sub(r"\s*\(이름 확인 필요\)\s*$", "", room or "").replace(" ", "")
    return base in ("전체", "전제", "전채") or (len(base) == 2 and base[0] == "전" and not members)


DRAWER_OPEN_ROOM = os.getenv("KF_DRAWER_OPEN_ROOM", "KF - KINGS FOOD")  # 열린 방 창이 없을 때 서랍을 열려고 여는 방
SKIP_TITLES = {"", "카카오톡", "통합검색", "채팅방 서랍"}


def open_drawer(guard, log) -> int | None:
    """열린 카톡 방 창의 ≡ 메뉴 → 서랍 → '파일' 로 '채팅방 서랍' 창을 연다.
    카톡은 메뉴 항목에 대한 가짜 클릭(SendInput)을 무시해서, 마지막 항목만 창 메시지(PostMessage)로 누른다."""
    import win32api
    import win32con
    import win32gui

    from .kakao_pc import Win32KakaoDriver
    drv = Win32KakaoDriver(search_tab="chats")
    chats = [h for h, t in drv._kakao_windows().items() if t not in SKIP_TITLES]
    if not chats:
        try:
            drv.open_chat(DRAWER_OPEN_ROOM, tab="chats")
        except Exception as e:  # noqa: BLE001 - 못 열면 아래에서 건너뜀
            log(f"📎 서랍: 서랍을 열려고 '{DRAWER_OPEN_ROOM}' 방을 열지 못했습니다: {e}")
        chats = [h for h, t in drv._kakao_windows().items() if t not in SKIP_TITLES]
    if not chats:
        log("📎 서랍: 열려 있는 카톡 방 창이 없어 서랍을 열지 못했습니다.")
        return None

    def menus() -> set[int]:
        out: set[int] = set()
        win32gui.EnumWindows(lambda h, _: out.add(h) if win32gui.IsWindowVisible(h)
                             and win32gui.GetClassName(h) == "EVA_Menu" else None, None)
        return out

    chat = chats[0]
    guard.check()
    drv._bring_to_front(chat)
    time.sleep(0.6)
    l, t, r, _b = win32gui.GetWindowRect(chat)
    before = menus()
    _click(r - 22, t + 57)  # ≡ 메뉴
    guard.mark()
    time.sleep(1.0)
    first = list(menus() - before)
    if not first:
        log("📎 서랍: 방 창의 ≡ 메뉴가 열리지 않았습니다.")
        return None
    ml, mt, _mr, _mb = win32gui.GetWindowRect(first[0])
    win32api.SetCursorPos((ml + 60, mt + 80))  # '채팅방 서랍' 위에 올리면 하위 메뉴가 열림
    guard.mark()
    time.sleep(1.2)
    sub = list(menus() - before - set(first))
    if not sub:
        # 2026-12-14: 전에는 Esc 를 누르기만 하고 떼지 않았다. 눌린 채 남은 Esc 는 발송 쪽(control.escape_held)이
        # '발송 중지'로 읽는다 - 12-13 15:32 ~ 12-14 09:42 에 보내는 메시지가 모두 대기로 돌아간 원인으로 보인다
        # (로그의 시각이 서랍 열기 실패와 맞는다). 누른 키는 반드시 뗀다.
        win32api.keybd_event(win32con.VK_ESCAPE, 0, 0, 0)
        time.sleep(0.05)
        win32api.keybd_event(win32con.VK_ESCAPE, 0, win32con.KEYEVENTF_KEYUP, 0)
        guard.mark()
        log("📎 서랍: ≡ 메뉴에서 '채팅방 서랍' 하위 메뉴가 열리지 않았습니다.")
        return None
    lp = win32api.MAKELONG(40, 40)  # 하위 메뉴 두 번째 줄 '파일'(창 안 좌표)
    win32gui.PostMessage(sub[0], win32con.WM_MOUSEMOVE, 0, lp)
    time.sleep(0.3)
    win32gui.PostMessage(sub[0], win32con.WM_LBUTTONDOWN, win32con.MK_LBUTTON, lp)
    time.sleep(0.08)
    win32gui.PostMessage(sub[0], win32con.WM_LBUTTONUP, 0, lp)
    guard.mark()
    for _ in range(10):
        time.sleep(0.5)
        h = find_drawer()
        if h:
            return h
    log("📎 서랍: 메뉴의 '파일'을 눌렀지만 '채팅방 서랍' 창이 뜨지 않았습니다.")
    return None


MIN_FREE_GB = float(os.getenv("KF_MIN_FREE_GB", "3") or 3)


def disk_low(paths: list[Path], min_gb: float = MIN_FREE_GB, usage=shutil.disk_usage) -> str | None:
    """받을 곳(카톡 받은 파일 폴더·C 드라이브) 중 남은 공간이 min_gb 보다 적은 곳이 있으면 그 설명을, 없으면 None.
    2026-12-12: 밤사이 사진 1,800장을 받으면서 카톡 캐시가 2GB 넘게 늘어 C 드라이브가 0.3GB까지 줄었다.
    꽉 차면 발송도우미·구글 드라이브·카톡이 함께 멈추므로 그 전에 서랍 받기를 멈춘다."""
    for path in paths:
        try:
            free = usage(str(path)).free / 1024 ** 3
        except OSError:
            continue
        if free < min_gb:
            return f"{path.anchor or path} 남은 공간 {free:.1f}GB"
    return None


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
    drawer = find_drawer() or open_drawer(guard, log)
    if not drawer:
        log("📎 서랍: '채팅방 서랍' 창을 열지 못해 파일 받기를 건너뜁니다. 아무 카톡 방에서 Ctrl+J 로 열어 두면 다음 밤에 씁니다.")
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
            if is_all_row(row.room, row.members) or is_ad_room(row) or not (t + 4 < row.top < b - 20):
                continue
            if time_up():
                state.save()
                return
            low = disk_low(folders + [Path(os.getenv("SystemDrive", "C:") + "\\")])
            if low:
                log(f"📎 서랍: 저장 공간이 부족해 파일 받기를 멈춥니다({low}, 기준 {MIN_FREE_GB:g}GB). 공간을 비우면 다음 밤에 이어서 받습니다.")
                state.save()
                return
            _front(drawer)
            _click(l + 120, row.top + max(row.height, 10) / 2)
            time.sleep(1.5)
            guard.mark()
            got, failed = room_files(drawer, today, guard, log, row.room, index, d, folders)
            if got or failed:
                log(f"📎 서랍 '{row.room}': 파일 {got}개 받음" + (f", {failed}개 실패" if failed else ""))
            if PHOTOS_ON:
                pg, pf = room_photos(drawer, guard, log, row.room, index, d, folders)
                if pg or pf:
                    log(f"📎 서랍 '{row.room}': 사진·동영상 {pg}개 받음" + (f", {pf}개 실패(유효기간 지남 등)" if pf else ""))
                d["photos_got"] = d.get("photos_got", 0) + pg
                d["photos_failed"] = d.get("photos_failed", 0) + pf
            d["got"] += got
            d["failed"] += failed
            d["done"].append(row.room)
            state.save()
        _scroll(lst, -4)
        time.sleep(0.6)
        guard.mark()
    state.save()
    log(f"📎 서랍 파일 받기 끝: 방 {len(d['done'])}개, 새 파일 {d['got']}개, 실패 {d['failed']}개, "
        f"드라이브에 이미 있어 건너뜀 {d['skipped_have']}개, 받은 뒤 중복이라 지움 {d['dup']}개, "
        f"사진·동영상 {d.get('photos_got', 0)}개 받음(실패 {d.get('photos_failed', 0)}개)")
