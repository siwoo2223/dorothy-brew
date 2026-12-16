"""송장방 사진 글자 읽기: 송장방에 올라온 박스·라벨 사진의 글자를 읽어 도로시 앱이 주인 없는 박스를 고객과 맞추게 한다 (2026-12-15).

Leo 요청 요약: 고객은 김포 창고 주소 뒤에 'KF냉동 - TPL'(배송 방법 + 고객 코드)을 적어야 하는데, 주소만 적어 보내는
고객이 많다. 그러면 주인 없는 박스가 생겨 라벨의 송장번호·보내는 분으로 찾거나 사진을 하나하나 비교해야 한다.
한국지사가 송장방에 박스 사진을 올린다(3달에 약 373장). 앱(claude/songjang-routing)이 이 글자로 박스와 고객을 맞춘다.

  1) 받기: 방 사진 받기(room_photo, #278)를 하나 더 돌려 송장방 새 사진을 Leo-Brain raw/카카오톡/_방사진/송장방/ 에 둔다.
     .env KF_SONGJANG_PHOTO_ROOMS(기본 '송장방', 빈 값이면 끔) / _DAYS(기본 매일) / _HOURS(기본 07:00-21:00).
  2) 읽기: 새 사진을 Windows 글자 인식(한국어)으로 읽는다. 라벨이 옆으로·거꾸로 찍히는 일이 많아 0/90/270/180도로 돌려
     송장번호가 가장 많이 나온 방향을 쓴다(첫 방향에서 송장번호와 택배사·보내는 분·라벨 코드가 나오면 거기서 멈춤 - CPU 아낌).
     PC 를 IDLE_NEED 초 넘게 안 쓸 때만, 한 번에 MAX_PER_PASS 장까지. 같은 사진(내용 해시)은 다시 읽지 않는다.
  3) 뽑기(순수 함수, tests/test_songjang_ocr.py): 송장번호(10~14자리, 전화·날짜·사업자번호 제외), 택배사, 보내는 분, KF 라벨 코드.
  4) 보내기: 라벨처럼 보이는 사진만 사이트 kakao_agent.php action=inbox_photos 로 올린다 → 도로시가
     dorothy_kakao_inbox.php 응답의 photos 로 읽는다. 못 보내면 다음에 다시(outbox).
전화번호는 원문(ocr_text)에만 남고 사이트(회사 시스템)에만 간다. agent.log 에는 장수·개수만 적는다.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT / "logs" / "songjang_ocr.json"
PHOTO_STATE_FILE = ROOT / "logs" / "songjang_photo.json"
ENV = "KF_SONGJANG_PHOTO"
DEFAULT_ROOMS = "송장방"
DEFAULT_DAYS = "매일"
DEFAULT_HOURS = "07:00-21:00"
PHOTO_EVERY = 1200  # 서랍에서 새 사진 받기(20분마다 - 하루 몇 장 수준)
PHOTO_FIRST_MAX = 10  # 처음 켤 때 받을 최근 사진 수
EVERY = 60  # 글자 읽기 확인 간격(초)
IDLE_NEED = 90  # PC 를 이만큼(초) 안 쓸 때만 읽는다(CPU)
MAX_PER_PASS = 3  # 한 번에 읽을 사진 수
MAX_AGE_DAYS = 3  # 이보다 오래된 사진은 읽지 않는다(앱은 최근 72시간만 본다)
DONE_KEEP = 3000  # 읽은 사진 기억 수
OUTBOX_KEEP = 100  # 못 보낸 것 보관 수
TEXT_MAX = 1000  # 앱 요청: 사진 한 장 원문 1,000자 이하
MAX_SIDE = 2600  # 큰 사진은 줄여 읽는다(Windows OCR 한도 10000, CPU)
MIN_SIDE = 1100  # 작은 사진은 2배로 키운다
ANGLES = (0, 90, 270, 180)


# ───────────────────────── 순수 함수: 글자에서 뽑기 ─────────────────────────
_CONFUSE = str.maketrans({"O": "0", "o": "0", "I": "1", "l": "1", "|": "1"})
_SPAN_RE = re.compile(r"(?<![0-9A-Za-z+])[0-9OoIl|](?:[0-9OoIl|]|[-–— ](?=[0-9OoIl|])){8,60}(?![0-9A-Za-z])")
TRACK_KEY_RE = re.compile(r"운\s*송\s*장|송\s*장\s*번\s*호|등\s*기\s*번\s*호|TRACKING|Tracking|tracking|WAYBILL|Waybill")
_DATE_RE = re.compile(r"^20\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])")


def _digits_ok(raw: str) -> bool:
    """혼동 글자(O, l 등)보다 진짜 숫자가 훨씬 많아야 숫자 묶음으로 본다."""
    real = sum(c.isdigit() for c in raw)
    fake = sum(c in "OoIl|" for c in raw)
    return real >= 8 and fake <= 2


def _valid_number(d: str, groups: list[str]) -> bool:
    if not 10 <= len(d) <= 14 or len(set(d)) == 1:
        return False
    if d.startswith("0") and len(d) <= 11:
        return False  # 전화번호(010-…, 02-…, 031-…, 070-…, 0505-…)
    if [len(g) for g in groups] == [3, 2, 5]:
        return False  # 사업자등록번호 123-45-67890
    if len(d) in (12, 14) and _DATE_RE.match(d):
        return False  # 날짜+시각 202612151040
    return True


def _groups(part: str) -> list[str]:
    return [g for g in re.split(r"[-–—]", part) if g]


def _candidates(text: str) -> list[tuple[int, str, bool]]:
    """[(위치, 숫자만, 하이픈·띄어쓰기 묶음인지)]"""
    out: list[tuple[int, str, bool]] = []
    for m in _SPAN_RE.finditer(text):
        raw = m.group(0)
        if not _digits_ok(raw):
            continue
        parts = raw.translate(_CONFUSE).split(" ")
        starts, pos = [], m.start()
        for p in parts:
            starts.append(pos)
            pos += len(p) + 1
        # 띄어쓰기로 나뉜 덩어리: 4-4-4 / 3-4-4 / 6-7 처럼 짧은 덩어리끼리만 잇는다(가장 길게 맞는 것부터)
        i = 0
        while i < len(parts):
            took = False
            for k in range(i + 1, min(len(parts), i + 3) + 1):  # 전화번호(02 123 4567)로 시작하면 그만큼 건너뛴다
                d = "".join(re.sub(r"\D", "", c) for c in parts[i:k])
                if d.startswith("0") and 9 <= len(d) <= 11:
                    i, took = k, True
                    break
            if took:
                continue
            for j in range(min(len(parts), i + 4), i, -1):
                chunk = parts[i:j]
                if j - i > 1 and not all(3 <= len(re.sub(r"\D", "", c)) <= 7 for c in chunk):
                    continue
                groups = [g for c in chunk for g in _groups(c)]
                d = "".join(groups)
                if _valid_number(d, groups):
                    out.append((starts[i], d, len(groups) > 1))
                    i, took = j, True
                    break
            if not took:
                i += 1
    return out


def extract_tracking_numbers(text: str) -> list[str]:
    """라벨 글자에서 송장번호(숫자만, 10~14자리). '운송장/송장번호' 가까이 있는 것, 하이픈 묶음, 그 밖의 순서."""
    if not text:
        return []
    keys = [m.end() for m in TRACK_KEY_RE.finditer(text)]
    ranked = []
    for pos, d, grouped in _candidates(text):
        near = any(0 <= pos - k <= 40 for k in keys)
        ranked.append((0 if near else 1 if grouped else 2, pos, d))
    out: list[str] = []
    for _rank, _pos, d in sorted(ranked):
        if d not in out:
            out.append(d)
    return out[:5]


COURIERS: list[tuple[str, re.Pattern]] = [
    ("CJ대한통운", re.compile(r"CJ\s*대\s*한\s*통\s*운|대한\s*통운|CJ\s*Logistics|CJ\s*LOGISTICS|CJ\s*대한", re.I)),
    ("롯데택배", re.compile(r"롯데\s*택배|롯데\s*글로벌|롯데\s*로지스|LOTTE\s*(GLOBAL|택배|LOGIS)", re.I)),
    ("한진택배", re.compile(r"한진\s*택배|한진|HANJIN", re.I)),
    ("우체국택배", re.compile(r"우체국|ePOST|우편\s*물|등기\s*소포", re.I)),
    ("로젠택배", re.compile(r"로젠|LOGEN", re.I)),
    ("경동택배", re.compile(r"경동\s*(택배|화물|합동)|KD\s*택배", re.I)),
    ("대신택배", re.compile(r"대신\s*(택배|화물)")),
    ("일양로지스", re.compile(r"일양\s*(로지스|택배)|ILYANG", re.I)),
    ("합동택배", re.compile(r"합동\s*택배")),
    ("건영택배", re.compile(r"건영\s*택배")),
    ("천일택배", re.compile(r"천일\s*택배")),
    ("CU편의점택배", re.compile(r"CU\s*(편의점|POST)", re.I)),
    ("GS편의점택배", re.compile(r"GS\s*(Postbox|포스트박스|편의점|25)", re.I)),
    ("쿠팡", re.compile(r"쿠팡|COUPANG", re.I)),
]


def find_courier(text: str) -> str | None:
    """가장 많이(같으면 먼저) 나온 택배사 이름."""
    best: tuple[int, int, str] | None = None
    for name, rx in COURIERS:
        hits = list(rx.finditer(text or ""))
        if hits:
            key = (-len(hits), hits[0].start(), name)
            if best is None or key < best:
                best = key
    return best[2] if best else None


SENDER_KEY_RE = re.compile(r"(보\s*내\s*는\s*(?:분|사\s*람|곳|이)|보\s*낸\s*(?:이|사람|분)|발\s*송\s*(?:인|자|처)|송\s*하\s*인|"
                           r"\bFROM\b|\bFrom\b|\bSENDER\b|\bSender\b)\s*[:：.\-)\]]?\s*")
RECEIVER_KEY_RE = re.compile(r"받\s*는\s*(?:분|사\s*람|곳|이)|수\s*하\s*인|수\s*령\s*인|\bTO\b|\bTo\b")
_SEP = r"[\s\-.)•·~_]*"  # OCR 이 '-' 를 '•' 로 읽기도 한다
PHONE_RE = re.compile(r"(?:\+?82" + _SEP + r")?0\d{1,3}" + _SEP + r"[\d*xX]{3,4}" + _SEP + r"[\d*xX]{4}|\b1[5-8]\d\d" + _SEP + r"\d{4}\b")
_ADDR_HINT_RE = re.compile(r"(시|도|구|군|읍|면|동|로|길)\s*\d|\d+\s*(번지|층|호)|특별시|광역시|경기도")


def _clean_name(s: str) -> str:
    s = PHONE_RE.split(s)[0]  # 이름 뒤의 전화번호부터는 버린다(전화는 원문에만)
    for i, c in enumerate(s):  # 뒤에 숫자가 7개 넘게 남으면 거기부터 전화번호로 본다(+82 10 …)
        if c.isdigit() and sum(ch.isdigit() for ch in s[i:]) >= 7:
            s = s[:i]
            break
    s = re.split(r"\d{3,}|(?<![0-9])0\d", s)[0]  # 못 알아본 전화 모양(숫자 3개 이상·0으로 시작)부터도 버린다
    s = re.split(r"\s{2,}|[|/]|주\s*소|TEL|Tel|연락처|전화", s)[0]
    s = s.strip(" :：.-_,[]+•·").rstrip("(")
    if not s or not re.search(r"[가-힣A-Za-z]", s) or _ADDR_HINT_RE.search(s):
        return ""
    return s[:30].strip()


def find_sender(text: str) -> str | None:
    """'보내는 분/발송인/송하인/From' 다음의 이름(같은 줄, 없으면 다음 줄). 전화번호는 빼고."""
    lines = [ln.strip() for ln in (text or "").splitlines()]
    for i, ln in enumerate(lines):
        m = SENDER_KEY_RE.search(ln)
        if not m:
            continue
        name = _clean_name(ln[m.end():])
        if not name:
            for nxt in lines[i + 1:i + 3]:
                if not nxt or RECEIVER_KEY_RE.search(nxt) or SENDER_KEY_RE.search(nxt):
                    break
                name = _clean_name(nxt)
                if name:
                    break
        if name and not RECEIVER_KEY_RE.match(name):
            return name
    return None


METHODS = {"냉동": "냉동", "냉장": "냉장", "드라이": "드라이", "항공": "항공", "DRY": "드라이", "AIR": "항공", "FROZEN": "냉동"}
_METHOD_RX = r"[냉넹낼냥랭녱][동둥돔똥퉁장잠쟝]|드\s*[라리러]\s*[이0o01l]?|[항향할함]\s*[공궁곰콩]|DRY|AIR|FROZEN"
LABEL_RE = re.compile(r"(?<![A-Za-z])[Kk]\s*[Ff]\s*[\-_.:]?\s*(?P<m>" + _METHOD_RX + r")"
                      r"(?P<sep>\s*[-–—/_~:·.,|>]\s*|\s+)?"
                      r"(?P<code>[A-Za-z0-9][A-Za-z0-9&._]{0,19}|[가-힣]{2,10})?", re.I)


def _method(raw: str) -> str:
    s = re.sub(r"\s+", "", raw)
    up = s.upper()
    if up in METHODS:
        return METHODS[up]
    if s[:1] in "냉넹낼냥랭녱":  # OCR 이 '냉동'을 '넹동'·'냉둥' 으로 읽는 일이 있다
        return "냉장" if s[1:2] in "장잠쟝" else "냉동"
    if s[:1] == "드":
        return "드라이"
    return "항공"


def find_label_code(text: str) -> str | None:
    """'KF냉동 - TPL', 'KF 드라이/ABC', 'KF항공-xyz' → 'KF냉동-TPL' / 'KF드라이-ABC' / 'KF항공-XYZ'. 코드가 없으면 'KF냉동'."""
    for m in LABEL_RE.finditer(text or ""):
        method = _method(m.group("m"))
        code = (m.group("code") or "").strip(" ._")
        sep = m.group("sep") or ""
        if code and re.fullmatch(r"[가-힣]+", code) and not sep.strip():
            code = ""  # 띄어쓰기만 있고 한글이면 주소·이름일 수 있어 코드로 보지 않는다
        if code and re.fullmatch(r"[A-Za-z0-9&._]+", code):
            code = code.upper()
        return f"KF{method}-{code}" if code else f"KF{method}"
    return None


LABEL_WORDS_RE = re.compile(r"받\s*는\s*분|보\s*내\s*는\s*분|운\s*송\s*장|택\s*배|송\s*하\s*인|수\s*하\s*인|김\s*포")


def parse_label(text: str) -> dict:
    """{tracking_nos, courier, supplier, label_code} - 못 찾은 칸은 None(송장번호는 빈 목록)."""
    return {"tracking_nos": extract_tracking_numbers(text), "courier": find_courier(text),
            "supplier": find_sender(text), "label_code": find_label_code(text)}


def looks_like_label(fields: dict, text: str) -> bool:
    """사이트로 보낼 만한지(박스 수량 사진 등 라벨이 아닌 사진은 보내지 않음)."""
    return bool(fields.get("tracking_nos") or fields.get("label_code")
                or ((fields.get("courier") or fields.get("supplier")) and LABEL_WORDS_RE.search(text or "")))


def score(fields: dict, text: str) -> tuple:
    """방향 고르기: 송장번호 수 → 라벨 코드 → 택배사·보내는 분 → 읽힌 글자(한글·숫자) 수."""
    chars = len(re.findall(r"[가-힣0-9]", text or ""))
    return (len(fields.get("tracking_nos") or []), bool(fields.get("label_code")),
            bool(fields.get("courier")) + bool(fields.get("supplier")), chars)


def good_enough(fields: dict) -> bool:
    return bool(fields.get("tracking_nos")) and bool(fields.get("courier") or fields.get("supplier") or fields.get("label_code"))


@dataclass
class Reading:
    angle: int
    text: str
    fields: dict = field(default_factory=dict)
    tried: list[int] = field(default_factory=list)


def read_best(image: Any, ocr: Callable[[Any], str], rotate: Callable[[Any, int], Any] | None = None,
              angles: tuple[int, ...] = ANGLES, stop: Callable[[], None] | None = None) -> Reading:
    """image 를 angles 순서로 돌려 읽고 score 가 가장 높은 것. good_enough 면 바로 멈춘다.
    stop(): 사람이 PC 를 쓰기 시작하면 예외를 던져 멈추게 하는 함수(없어도 됨)."""
    rotate = rotate or (lambda img, a: img if a == 0 else img.rotate(a, expand=True))
    best: Reading | None = None
    tried: list[int] = []
    for a in angles:
        if stop and tried:
            stop()
        text = ocr(rotate(image, a)) or ""
        tried.append(a)
        f = parse_label(text)
        if best is None or score(f, text) > score(best.fields, best.text):
            best = Reading(a, text, f)
        if good_enough(f):
            break
    assert best is not None
    best.tried = tried
    return best


# ───────────────────────── 순수 함수: 사진·보낼 값 ─────────────────────────
NAME_TIME_RE = re.compile(r"(?:KakaoTalk_)?(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})")


def photo_time(path: Path) -> str | None:
    """KakaoTalk_20261215_104012345.jpg → '2026-12-15 10:40:12' (보낸 시각, 이 PC 시계). 못 읽으면 None."""
    m = NAME_TIME_RE.search(path.stem)
    if not m:
        return None
    try:
        t = dt.datetime(*(int(x) for x in m.groups()))
    except ValueError:
        return None
    return t.strftime("%Y-%m-%d %H:%M:%S")


def file_hash(path: Path) -> str:
    h = hashlib.sha1()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build_item(room: str, path: Path, reading: Reading, seen_at: str, poster: str | None = None) -> dict:
    """사이트 action=inbox_photos 한 줄. 앱 계약(SONGJANG_DATA_FLOW.md)의 이름을 그대로 쓴다."""
    f = reading.fields
    item = {"room": room, "id": path.stem[:100], "seen_at": seen_at, "sent_at": photo_time(path) or "",
            "ocr_text": (reading.text or "").strip()[:TEXT_MAX], "tracking_nos": list(f.get("tracking_nos") or [])[:5],
            "courier": f.get("courier") or "", "supplier": f.get("supplier") or "", "label_code": f.get("label_code") or "",
            "angle": reading.angle}
    if poster:
        item["sender"] = poster[:60]
    return item


def pending_photos(folders: dict[str, Path], done: dict, now: dt.datetime, max_age_days: int = MAX_AGE_DAYS,
                   is_photo: Callable[[Path], bool] | None = None) -> list[tuple[str, Path]]:
    """[(방, 사진)] 아직 안 읽은 최근 사진, 새것부터. done 은 파일 이름(stem)으로도 본다(해시는 읽을 때)."""
    from .room_photo import is_photo as _is_photo
    is_photo = is_photo or _is_photo
    names = set(done.values())
    since = now - dt.timedelta(days=max_age_days)
    out: list[tuple[float, str, Path]] = []
    for room, folder in folders.items():
        if not folder.is_dir():
            continue
        for p in folder.iterdir():
            if not p.is_file() or not is_photo(p) or p.stem in names:
                continue
            t = photo_time(p)
            when = dt.datetime.strptime(t, "%Y-%m-%d %H:%M:%S") if t else dt.datetime.fromtimestamp(p.stat().st_mtime)
            if when < since:
                continue
            out.append((when.timestamp(), room, p))
    out.sort(key=lambda x: -x[0])
    return [(room, p) for _t, room, p in out]


# ───────────────────────── Windows 글자 인식 ─────────────────────────
def prepare(img):
    """사진 방향(EXIF) 바로잡기 → 회색 → 대비 늘리기 → 크기 맞추기(너무 크면 줄이고 작으면 2배)."""
    from PIL import Image, ImageOps
    img = ImageOps.exif_transpose(img)
    g = ImageOps.autocontrast(ImageOps.grayscale(img), cutoff=1)
    side = max(g.size)
    if side > MAX_SIDE:
        r = MAX_SIDE / side
        g = g.resize((max(1, int(g.width * r)), max(1, int(g.height * r))), Image.LANCZOS)
    elif side < MIN_SIDE:
        g = g.resize((g.width * 2, g.height * 2), Image.LANCZOS)
    return g


def windows_ocr(img) -> str:
    """Windows.Media.Ocr(한국어) 로 그림의 글자를 줄마다 읽는다. 못 쓰는 PC 면 ImportError/RuntimeError."""
    import asyncio

    from winrt.windows.graphics.imaging import BitmapPixelFormat, SoftwareBitmap
    from winrt.windows.storage.streams import DataWriter

    from .kakao_names import _korean_ocr_engine

    engine = _korean_ocr_engine()
    rgba = img.convert("RGBA")

    async def recognize():
        writer = DataWriter()
        writer.write_bytes(rgba.tobytes())
        bitmap = SoftwareBitmap.create_copy_from_buffer(writer.detach_buffer(), BitmapPixelFormat.RGBA8, rgba.width, rgba.height)
        return await engine.recognize_async(bitmap)

    result = asyncio.run(recognize())
    return "\n".join(line.text for line in result.lines)


def ocr_probe() -> None:
    """글자 인식을 쓸 수 있는지(못 쓰면 ImportError/RuntimeError). 예전에 '_winrt' 를 못 불러온 PC 가 있었다."""
    from winrt.windows.graphics.imaging import SoftwareBitmap  # noqa: F401

    from .kakao_names import _korean_ocr_engine
    _korean_ocr_engine()


def read_photo(path: Path, ocr: Callable[[Any], str] = windows_ocr, stop: Callable[[], None] | None = None) -> Reading:
    from PIL import Image
    with Image.open(path) as im:
        img = prepare(im)
    return read_best(img, ocr, stop=stop)


# ───────────────────────── 상태·실행 ─────────────────────────
class State:
    def __init__(self, path: Path = STATE_FILE):
        self.path = path
        try:
            self.data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}
        self.done: dict[str, str] = dict(self.data.get("done") or {})  # 내용 해시 → 사진 이름(stem)
        self.outbox: list[dict] = list(self.data.get("outbox") or [])

    def mark(self, digest: str, stem: str) -> None:
        self.done.pop(digest, None)
        self.done[digest] = stem
        while len(self.done) > DONE_KEEP:
            self.done.pop(next(iter(self.done)))

    def queue(self, item: dict) -> None:
        if not any(x.get("id") == item.get("id") for x in self.outbox):
            self.outbox.append(item)
        del self.outbox[:-OUTBOX_KEEP]

    def save(self) -> None:
        self.data["done"] = self.done
        self.data["outbox"] = self.outbox
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding="utf-8")


class Busy(Exception):
    """사람이 PC 를 쓰기 시작함 - 이번엔 여기까지."""


class SongjangOcr:
    """agent.py 가 쉬는 틈마다 maybe_run() 을 부른다. photos = 송장방용 room_photo.RoomPhotoWatcher(없으면 받기는 안 함)."""

    label = "송장방 사진"  # 기록에 쓰는 이름(고객방 사진은 customer_photos 가 바꿈)

    def __init__(self, api, log: Callable[[str], None], idle_seconds: Callable[[], float], photos=None,
                 state_path: Path = STATE_FILE, raw_dir: Path | None = None, rooms: list[str] | None = None,
                 reader: Callable[..., Reading] = read_photo, probe: Callable[[], Any] | None = None, now: Callable[[], dt.datetime] = dt.datetime.now,
                 clock: Callable[[], float] = time.time, accept: Callable[[dict, str], bool] | None = None):
        self.api = api
        self.accept = accept or looks_like_label  # 2026-12-16 고객방 사진은 송장번호가 나온 것만
        self.log = log
        self.idle_seconds = idle_seconds
        self.photos = photos
        self.state = State(state_path)
        self.raw_dir = raw_dir
        self.rooms = rooms if rooms is not None else (photos.rooms if photos is not None else [DEFAULT_ROOMS])
        self.reader = reader
        self.probe = probe or ocr_probe
        self.now = now
        self.clock = clock
        self.next_at = clock() + 150
        self.ocr_off_until = 0.0
        self.send_warned = False

    def _raw(self) -> Path:
        if self.raw_dir is not None:
            return self.raw_dir
        from .file_watch import BRAIN_RAW
        env = os.getenv("KF_BRAIN_RAW_DIR")
        return Path(env) if env else BRAIN_RAW

    def pending(self) -> list[tuple[str, Path]]:
        """[(방, 사진)] 읽을 차례(새것부터). 2026-12-16 photo_backfill 이 방이 섞인 폴더용으로 바꿔 쓴다."""
        return pending_photos(self.folders(), self.state.done, self.now())

    def folders(self) -> dict[str, Path]:
        from .room_photo import dest_for
        return {room: dest_for(self._raw(), room) for room in self.rooms}

    def maybe_run(self) -> int:
        """반환: 이번에 읽은 사진 수. 어떤 오류도 도우미를 멈추지 않는다."""
        if not self.rooms:
            return 0
        if self.photos is not None:
            self.photos.maybe_run()  # 서랍에서 새 사진 받기(자기 시간표·쉬는 중 확인은 room_photo 가 한다)
        if self.clock() < self.next_at:
            return 0
        self.next_at = self.clock() + EVERY
        try:
            n = self.run_once()
        except Exception as exc:
            self.log(f"📦 {self.label} 읽기 실패(다음에 다시): {type(exc).__name__}")
            n = 0
        try:
            self.flush()
        finally:
            self.state.save()
        return n

    def _stop(self) -> None:
        if self.idle_seconds() < IDLE_NEED:
            raise Busy()

    def run_once(self) -> int:
        if self.clock() < self.ocr_off_until or self.idle_seconds() < IDLE_NEED:
            return 0
        todo = self.pending()
        if not todo:
            return 0
        try:
            self.probe()
        except Exception as exc:  # 글자 인식을 못 쓰는 PC(_winrt 없음·한국어 OCR 없음) - 사진은 그대로 두고 1시간 뒤 다시
            self.ocr_off_until = self.clock() + 3600
            self.log(f"📦 {self.label}: 글자 인식을 쓸 수 없어 1시간 뒤 다시 합니다({type(exc).__name__}: {str(exc)[:120]}).")
            return 0
        fails = self.state.data.setdefault("fails", {})
        read = sent = codes = nums = 0
        for room, path in todo[:MAX_PER_PASS]:
            try:
                self._stop()
                digest = file_hash(path)
            except Busy:
                break
            except OSError:
                continue  # 아직 옮기는 중 등 - 다음에
            if digest in self.state.done:
                self.state.mark(digest, path.stem)  # 같은 사진을 다른 이름으로 또 받음
                continue
            try:
                reading = self.reader(path, stop=self._stop)
            except Busy:
                break
            except Exception as exc:  # 깨진 사진 등 - 두 번 실패하면 건너뛴다
                fails[path.stem] = int(fails.get(path.stem, 0)) + 1
                if fails[path.stem] >= 2:
                    fails.pop(path.stem, None)
                    self.state.mark(digest, path.stem)
                    self.log(f"📦 {self.label} '{path.name}' 을 읽지 못해 건너뜁니다: {type(exc).__name__}")
                continue
            fails.pop(path.stem, None)
            self.state.mark(digest, path.stem)
            read += 1
            if self.accept(reading.fields, reading.text):
                self.state.queue(build_item(room, path, reading, self.now().strftime("%Y-%m-%d %H:%M:%S")))
                sent += 1
                nums += len(reading.fields["tracking_nos"])
                codes += bool(reading.fields["label_code"])
        if read:  # 장수·개수만 적는다(이름·전화·번호는 기록에 남기지 않음)
            self.log(f"📦 {self.label} {read}장 읽음: 라벨 {sent}장, 송장번호 {nums}개, 라벨 코드 {codes}개")
        return read

    def flush(self) -> int:
        """못 보낸 것까지 사이트로. 반환: 보낸 수."""
        if not self.state.outbox:
            return 0
        fn = getattr(self.api, "inbox_photos", None)
        if fn is None:
            return 0
        items = self.state.outbox[:20]
        try:
            fn(items)
        except Exception as exc:  # 사이트가 아직 모르는 기능(예전 서버)이거나 연결 문제 - 다음에 다시
            if not self.send_warned:
                self.log(f"📦 {self.label} 글자를 사이트에 올리지 못했습니다(다음에 다시): {str(exc)[:150]}")
                self.send_warned = True
            return 0
        self.send_warned = False
        sent_ids = {x.get("id") for x in items}
        self.state.outbox = [x for x in self.state.outbox if x.get("id") not in sent_ids]
        return len(items)


def make_photo_watcher(log, idle_seconds, input_tick, state_path: Path = PHOTO_STATE_FILE):
    """송장방용 방 사진 받기(room_photo 를 다른 .env 이름·기본값으로)."""
    from .room_photo import RoomPhotoWatcher
    return RoomPhotoWatcher(log, idle_seconds, input_tick, state_path=state_path, env=ENV, default_rooms=DEFAULT_ROOMS,
                            default_days=DEFAULT_DAYS, default_hours=DEFAULT_HOURS, every=PHOTO_EVERY,
                            first_max=PHOTO_FIRST_MAX)
