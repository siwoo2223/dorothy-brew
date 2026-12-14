"""포워더 인보이스: 카톡 방(기본 '기나대표방')에 올라온 인보이스 파일에서 BL 번호를 읽어 사이트로 올린다 (2026-12-15).

Leo 요청: "기나대표방에 인보이스 파일이 올라오면 BL 번호를 읽어서 해당 컨테이너에 자동으로 연결".
사이트(kf-project, kakao_agent.php action=forwarder_invoice)가 BL 번호를 항차의 BL 번호와 맞춰
'항차 관리 > 포워더 인보이스' 화면에 연결해 보여 준다. 결제·전표는 어디에서도 만들지 않는다(읽어서 올리기만).

2026-12-15 Leo-Brain 의 기나대표방 기록과 실제 파일 17개에서 확인한 것:
  - 전부 PDF 이고 이름은 'Invoice_<BL>.pdf', 'Invoice - <BL>.pdf', 'Inv_<BL>.pdf', 고친 것은 '... (R1).pdf'.
  - PDF 안에 글자가 있다(그림이 아님): 'B/L NO : <BL>', 'INVOICE NO : <BL>-01', '거래처 : …', 'KRW 2,087,336: 청구금액',
    출력일자, 'ONBOARD / ARRIVAL' 날짜, 배 이름. 컨테이너 번호는 없다 → BL 번호로만 맞춘다.
  - BL 번호는 'KR' + 숫자 8자리, 'SELA' + 숫자 8자리, 'SELGB' + 숫자 7자리.
  - 파일 절반은 글자가 4번씩 겹쳐 나온다('B/L NOB/L NOB/L NOB/L NO : KR…KR…KR…KR…') → dedupe() 가 한 번으로 줄인다.

하는 일
  1) check()      화면을 건드리지 않는다. '카카오톡 받은 파일' 폴더에서 아직 안 읽은 PDF·엑셀(·인보이스 이름의 사진)을
                  읽어, 인보이스로 확인된 것만 사이트로 올린다. 못 올린 것은 기억했다가 다음에 다시 올린다
                  (사이트가 아직 이 기능을 모르는 옛 버전이어도 30분마다 다시 시도).
  2) maybe_fetch() PC 를 안 쓸 때만. '채팅방 서랍'에서 정해 둔 방의 파일 탭에 새로 올라온 파일을 받는다
                  (방 창을 열지 않으므로 상대 화면의 '1' 이 지워지지 않는다 - drawer_files 와 같은 방식).
                  밤 전체 받기(night_read)가 어차피 받지만, 낮에 올라온 것을 그날 바로 연결하려는 것.

인보이스로 보는 조건(다른 방 파일을 잘못 올리지 않게): BL 번호를 읽었고, 'INVOICE'(또는 인보이스·청구) 글자가 있고,
보낸 곳 표시(.env KF_FWD_INVOICE_MARKS, 기본 'GINA GLOBAL;기나글로벌')가 글자에 있거나 2)에서 그 방에서 받은 파일일 때.

기록에는 개수만 남긴다(BL 번호·금액·거래처·계좌는 적지 않는다). 원본 파일은 사이트로 올려 직원 로그인 화면에서만 본다.

.env (모두 선택)
  KF_FWD_INVOICE_ROOMS   파일을 받을 방(; 로 여러 개). 기본 '기나대표방'. 빈 값이면 2)만 끔.
  KF_FWD_INVOICE_MARKS   인보이스에 적힌 보낸 곳 이름(; 로 여러 개). 기본 'GINA GLOBAL;기나글로벌'. 빈 값이면 1)·2) 모두 끔.
  KF_FWD_INVOICE_HOURS   2)를 하는 시간(이 PC 시계, HH:MM-HH:MM). 기본 08:00-20:00.
  KF_FWD_INVOICE_DIRS    더 살펴볼 폴더(; 로 여러 개). 기본 없음(카카오톡 받은 파일 폴더만).
순수 함수(dedupe, parse_invoice_text, bl_from_name, accept, build_item, candidates)는 tests/test_forwarder_invoice.py.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT / "logs" / "forwarder_invoice.json"
DEFAULT_ROOMS = "기나대표방"
DEFAULT_MARKS = "GINA GLOBAL;기나글로벌"
DEFAULT_HOURS = "08:00-20:00"
DOC_SUFFIXES = (".pdf", ".xlsx", ".xlsm", ".xls")
IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp")
MAX_AGE_DAYS = 21  # 이보다 오래된 파일은 읽지 않는다(카톡 파일 유효기간이 약 2주)
MAX_READ_BYTES = 20 * 1024 * 1024  # 이보다 큰 파일은 인보이스가 아니다
MAX_UPLOAD_BYTES = 4 * 1024 * 1024  # 이보다 크면 값만 올리고 파일은 올리지 않는다
MAX_PER_CHECK = 15  # 한 번에 읽을 파일 수
SETTLE_SECONDS = 20  # 받는 중인 파일은 다음에
DONE_KEEP = 3000
OUTBOX_KEEP = 200
FETCH_EVERY = 1800  # 서랍에서 받기: 30분마다
IDLE_NEED = 90  # PC 를 이만큼(초) 안 쓰고 있어야 서랍을 만진다
RETRY_AFTER_FAIL = 1800  # 사이트가 받지 못하면 30분 뒤 다시

BL_RE = re.compile(r"^[A-Z]{2,6}\d{6,12}$")  # KR04448943, SELA17009300, SELGB9653700 꼴
BL_LABEL_RE = re.compile(r"(?<![A-Za-z.])(?:B\s*/\s*L|BL)\s*(?:NO\.?|NUMBER|번호)\s*[:：]*\s*([A-Z0-9][A-Z0-9\-]{5,24})", re.I)
INV_NO_RE = re.compile(r"INVOICE\s*(?:NO\.?|NUMBER)\s*[:：]*\s*([A-Z0-9][A-Z0-9\-_/]{3,40})", re.I)
DATE_RE = re.compile(r"(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)")
SAIL_RE = re.compile(r"(\d{4}-\d{2}-\d{2})\s*/\s*(\d{4}-\d{2}-\d{2}|--)")
AMOUNT_RES = (
    re.compile(r"([A-Z]{3})\s+([\d,]+(?:\.\d{1,2})?)\s*[:：]\s*청구\s*금액"),
    re.compile(r"(?:청구\s*금액|TOTAL\s*AMOUNT(?:\s*DUE)?|GRAND\s*TOTAL|AMOUNT\s*DUE)\s*[:：]?\s*([A-Z]{3})?\s*([\d,]+(?:\.\d{1,2})?)", re.I),
)
VESSEL_RE = re.compile(r"^([A-Z][A-Z0-9 .'&\-]{2,40}?) / ([A-Z0-9]{3,8})$")
BILL_TO_RE = re.compile(r"거래처\s*[:：]\s*(.+)")
NAME_BL_RE = re.compile(r"^inv(?:oice)?[\s_\-]+([A-Za-z]{2,6}\d{6,12})(?!\d)", re.I)
INVOICE_NAME_RE = re.compile(r"^inv(?:oice)?[\s_\-]", re.I)
INVOICE_WORD_RE = re.compile(r"INVOICE|인보이스|청구", re.I)


# ───────────────────────── 순수 함수 ─────────────────────────
def parse_list(raw: str | None, default: str) -> list[str]:
    return [x.strip() for x in (default if raw is None else raw).split(";") if x.strip()]


def repeat_factor(text: str) -> int:
    """글자가 몇 번씩 겹쳐 나오는 PDF 인지(굵은 글씨를 겹쳐 찍은 것). 'B/L NO' 가 붙어서 되풀이된 횟수, 아니면 1."""
    m = re.search(r"((?:B/L NO){2,6}|(?:INVOICE NO){2,6})", text)
    if not m:
        return 1
    return len(re.findall(r"B/L NO|INVOICE NO", m.group(1)))


def dedupe(text: str, k: int | None = None) -> str:
    """k 번씩 겹친 글자를 한 번으로. 'KR1KR1KR1KR1' → 'KR1', '2,7912,7912,7912,791' → '2,791'."""
    k = repeat_factor(text) if k is None else k
    if k < 2:
        return text
    return re.sub(r"(.{2,60}?)\1{%d}" % (k - 1), r"\1", text)


def norm_bl(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", s.upper())


def _number(s: str) -> float | None:
    try:
        return float(s.replace(",", ""))
    except ValueError:
        return None


def _valid_date(s: str) -> str | None:
    try:
        dt.date.fromisoformat(s)
    except ValueError:
        return None
    return s


def bl_from_name(name: str) -> str | None:
    """'Invoice - KR04467337 (R1).pdf' → 'KR04467337'. 이름이 인보이스 꼴이 아니면 None."""
    m = NAME_BL_RE.match(Path(name).name)
    return norm_bl(m.group(1)) if m else None


def find_mark(text: str, marks: list[str]) -> str:
    """글자에 있는 보낸 곳 표시(없으면 '')."""
    flat = re.sub(r"\s+", " ", text).upper()
    for mk in marks:
        if re.sub(r"\s+", " ", mk).upper() in flat:
            return mk
    return ""


def parse_invoice_text(text: str) -> dict:
    """인보이스 글자 → 값. 못 읽은 칸은 빈 값. bl_nos 가 비어 있으면 인보이스로 쓰지 못한다."""
    text = dedupe(text)
    bls: list[str] = []

    def add(raw: str) -> None:
        b = norm_bl(raw)
        if BL_RE.match(b) and b not in bls:
            bls.append(b)

    for m in BL_LABEL_RE.finditer(text):
        add(m.group(1))
    lines = [ln.strip() for ln in text.splitlines()]
    if bls:  # 'M.B/L NO' 값은 표시와 떨어져 한 줄로 따로 나온다
        for ln in lines:
            if BL_RE.match(ln):
                add(ln)
    out: dict = {"bl_nos": bls[:5], "invoice_no": "", "invoice_date": None, "onboard_date": None, "arrival_date": None,
                 "vessel": "", "bill_to": "", "currency": "", "amount": None}
    inv = INV_NO_RE.search(text)
    if inv and re.search(r"\d", inv.group(1)):
        out["invoice_no"] = inv.group(1).upper()
    sail = SAIL_RE.search(text)
    if sail:
        out["onboard_date"] = _valid_date(sail.group(1))
        out["arrival_date"] = _valid_date(sail.group(2)) if sail.group(2) != "--" else None
    start = inv.end() if inv else 0
    for m in DATE_RE.finditer(text, start):  # 인보이스 번호 다음에 처음 나오는 날짜 = 출력일자(출항/도착 날짜 쌍은 빼고)
        if sail and sail.start() <= m.start() < sail.end():
            continue
        out["invoice_date"] = _valid_date(m.group(0))
        break
    for i, rx in enumerate(AMOUNT_RES):
        m = rx.search(text)
        if m:
            amount = _number(m.group(2))
            if amount is not None and 0 <= amount < 1e12:
                out["amount"] = amount
                out["currency"] = (m.group(1) or "").upper()
                break
    for ln in lines:
        m = VESSEL_RE.match(ln)
        if m and not DATE_RE.search(ln):
            out["vessel"] = ln[:120]
            break
    bt = BILL_TO_RE.search(text)
    if bt:
        out["bill_to"] = bt.group(1).strip()[:200]
    return out


@dataclass
class Parsed:
    source: str  # pdf | excel | image | name
    fields: dict
    issuer: str = ""
    invoice_word: bool = False


def accept(p: Parsed | None, from_room: bool) -> bool:
    """사이트로 올릴 인보이스인지. from_room = 정해 둔 방의 서랍에서 받은 파일."""
    if p is None or not p.fields.get("bl_nos"):
        return False
    return p.invoice_word and (bool(p.issuer) or from_room)


def parse_file_text(name: str, text: str, source: str, marks: list[str]) -> Parsed:
    """파일 글자(없으면 '')와 이름으로 Parsed 를 만든다. 글자에서 BL 을 못 읽으면 이름에서 읽는다(source='name')."""
    fields = parse_invoice_text(text) if text.strip() else {"bl_nos": []}
    named = bl_from_name(name)
    if not fields.get("bl_nos") and named:
        fields = {**parse_invoice_text(""), **{k: v for k, v in fields.items() if v}, "bl_nos": [named]}
        source = "name"
    word = bool(INVOICE_WORD_RE.search(text)) or bool(INVOICE_NAME_RE.match(Path(name).name))
    return Parsed(source, fields, find_mark(text, marks), word)


def file_sha1(path: Path) -> str:
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build_item(room: str, path: Path, p: Parsed, sha1: str, size: int, mtime: float) -> dict:
    """사이트로 보낼 한 줄(파일 내용은 보낼 때 붙인다)."""
    f = p.fields
    return {
        "room": room, "file_name": path.name, "file_sha1": sha1, "file_size": size, "source": p.source, "issuer": p.issuer,
        "bill_to": f.get("bill_to") or "", "bl_nos": list(f.get("bl_nos") or []), "invoice_no": f.get("invoice_no") or "",
        "invoice_date": f.get("invoice_date"), "onboard_date": f.get("onboard_date"), "arrival_date": f.get("arrival_date"),
        "vessel": f.get("vessel") or "", "currency": f.get("currency") or "", "amount": f.get("amount"),
        "sent_at": dt.datetime.fromtimestamp(mtime).strftime("%Y-%m-%d %H:%M:%S"),
    }


def wanted_suffix(path: Path) -> bool:
    s = path.suffix.lower()
    return s in DOC_SUFFIXES or (s in IMAGE_SUFFIXES and bool(INVOICE_NAME_RE.match(path.name)))


def candidates(folders: list[Path], seen: dict, now: float, room_files: dict | None = None,
               max_age_days: int = MAX_AGE_DAYS) -> list[tuple[Path, os.stat_result]]:
    """아직 안 본 파일(오래된 것부터). seen = {'경로|크기|수정시각': …}. 사진은 인보이스 이름이거나 방에서 받은 것만."""
    room_files = room_files or {}
    out = []
    for folder in folders:
        if not folder.is_dir():
            continue
        for p in folder.iterdir():
            try:
                st = p.stat()
            except OSError:
                continue
            if not p.is_file() or st.st_size == 0 or st.st_size > MAX_READ_BYTES:
                continue
            if not (wanted_suffix(p) or (p.suffix.lower() in IMAGE_SUFFIXES and str(p) in room_files)):
                continue
            if now - st.st_mtime < SETTLE_SECONDS or now - st.st_mtime > max_age_days * 86400:
                continue
            if seen_key(p, st) in seen:
                continue
            out.append((p, st))
    out.sort(key=lambda x: x[1].st_mtime)
    return out


def seen_key(path: Path, st: os.stat_result) -> str:
    return f"{path}|{st.st_size}|{int(st.st_mtime)}"


def in_hours(now: dt.datetime, raw: str | None) -> bool:
    try:
        a, b = (raw or DEFAULT_HOURS).split("-")
        ah, am = (int(x) for x in a.strip().split(":"))
        bh, bm = (int(x) for x in b.strip().split(":"))
        start, end = dt.time(ah, am), dt.time(bh, bm)
    except ValueError:
        start, end = dt.time(8), dt.time(20)
    return start <= now.time() < end


# ───────────────────────── 파일 읽기 ─────────────────────────
def pdf_text(path: Path) -> str:
    from pypdf import PdfReader
    reader = PdfReader(str(path))
    if reader.is_encrypted and not reader.decrypt(""):
        return ""
    return "\n".join((page.extract_text() or "") for page in reader.pages[:5])


def excel_text(path: Path) -> str:
    """시트의 앞 200줄을 한 줄씩 글자로(칸 사이는 공백)."""
    rows: list[str] = []
    if path.suffix.lower() == ".xls":
        import xlrd
        book = xlrd.open_workbook(str(path))
        for sh in book.sheets()[:3]:
            for r in range(min(sh.nrows, 200)):
                rows.append(" ".join(str(v).strip() for v in sh.row_values(r) if str(v).strip()))
        return "\n".join(rows)
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        for ws in wb.worksheets[:3]:
            for i, row in enumerate(ws.iter_rows(values_only=True)):
                if i >= 200:
                    break
                rows.append(" ".join(str(v).strip() for v in row if v is not None and str(v).strip()))
    finally:
        wb.close()
    return "\n".join(rows)


def image_text(path: Path) -> str:
    """Windows 글자 인식(한국어)으로 사진의 글자를 읽는다. 못 쓰는 PC 면 ImportError/RuntimeError."""
    import asyncio

    from PIL import Image, ImageOps
    from winrt.windows.graphics.imaging import BitmapPixelFormat, SoftwareBitmap
    from winrt.windows.storage.streams import DataWriter

    from .kakao_names import _korean_ocr_engine

    with Image.open(path) as im:
        img = ImageOps.exif_transpose(im).convert("RGBA")
    side = max(img.size)
    if side > 2600:
        r = 2600 / side
        img = img.resize((max(1, int(img.width * r)), max(1, int(img.height * r))))
    engine = _korean_ocr_engine()

    async def recognize():
        writer = DataWriter()
        writer.write_bytes(img.tobytes())
        bitmap = SoftwareBitmap.create_copy_from_buffer(writer.detach_buffer(), BitmapPixelFormat.RGBA8, img.width, img.height)
        return await engine.recognize_async(bitmap)

    return "\n".join(line.text for line in asyncio.run(recognize()).lines)


def read_file(path: Path, marks: list[str], ocr: Callable[[Path], str] = image_text) -> Parsed:
    """파일 하나를 읽는다. 글자를 못 읽어도(암호·손상·그림 PDF) 이름으로 BL 을 읽어 본다."""
    suffix = path.suffix.lower()
    text, source = "", "name"
    try:
        if suffix == ".pdf":
            text, source = pdf_text(path), "pdf"
        elif suffix in (".xlsx", ".xlsm", ".xls"):
            text, source = excel_text(path), "excel"
        elif suffix in IMAGE_SUFFIXES:
            text, source = ocr(path), "image"
    except Exception:  # 읽지 못한 파일 - 이름만으로 본다
        text = ""
    return parse_file_text(path.name, text, source, marks)


# ───────────────────────── 상태·실행 ─────────────────────────
@dataclass
class State:
    path: Path = STATE_FILE
    data: dict = field(default_factory=dict)

    def __post_init__(self) -> None:
        try:
            self.data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}
        self.data.setdefault("seen", {})  # '경로|크기|수정시각' → 1 (읽어 본 파일)
        self.data.setdefault("sent", {})  # sha1 → 1 (사이트가 받은 파일)
        self.data.setdefault("outbox", [])  # 아직 못 올린 줄 [{…, "path": 원본 위치}]
        self.data.setdefault("room_files", {})  # 서랍에서 받은 파일 경로 → 방
        self.data.setdefault("fetch", {"ledger": {}, "skipped_have": 0, "dup": 0})

    def trim(self) -> None:
        for key, keep in (("seen", DONE_KEEP), ("sent", DONE_KEEP), ("room_files", 500)):
            d = self.data[key]
            for k in list(d)[: max(0, len(d) - keep)]:
                del d[k]
        del self.data["outbox"][:-OUTBOX_KEEP]
        today = dt.date.today().isoformat()
        ledger = self.data["fetch"].setdefault("ledger", {})
        for k in [k for k, exp in ledger.items() if str(exp) < today]:  # 유효기간이 지난 카드는 잊는다
            del ledger[k]

    def save(self) -> None:
        self.trim()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding="utf-8")


class ForwarderInvoiceWatcher:
    """agent.py 가 3분마다 check(), 쉬는 틈마다 maybe_fetch() 를 부른다."""

    def __init__(self, api, log: Callable[[str], None], idle_seconds: Callable[[], float] | None = None,
                 input_tick: Callable[[], int] | None = None, state_path: Path = STATE_FILE,
                 folders: list[Path] | None = None, now: Callable[[], float] = time.time,
                 ocr: Callable[[Path], str] = image_text):
        self.api = api
        self.log = log
        self.idle_seconds = idle_seconds
        self.input_tick = input_tick
        self.now = now
        self.ocr = ocr
        self.state = State(state_path)
        self.rooms = parse_list(os.getenv("KF_FWD_INVOICE_ROOMS"), DEFAULT_ROOMS)
        self.marks = parse_list(os.getenv("KF_FWD_INVOICE_MARKS"), DEFAULT_MARKS)
        self.hours = os.getenv("KF_FWD_INVOICE_HOURS")
        self.folders = folders if folders is not None else self._default_folders()
        self.next_fetch = self.now() + 300
        self.next_send = 0.0
        self.send_warned = False
        self.fetch_warned = False

    @staticmethod
    def _default_folders() -> list[Path]:
        from .file_watch import default_sources
        folders = [f for _label, fs, _dest in default_sources()[:1] for f in fs]  # 카카오톡 받은 파일
        folders += [Path(p) for p in parse_list(os.getenv("KF_FWD_INVOICE_DIRS"), "")]
        return folders

    @property
    def enabled(self) -> bool:
        return bool(self.marks)

    # ── 1) 받은 파일 읽기(화면 안 건드림) ──
    def check(self) -> int:
        """새 파일을 읽어 인보이스면 올릴 줄에 넣고, 올린다. 반환: 이번에 인보이스로 읽은 파일 수."""
        if not self.enabled:
            return 0
        found = 0
        s = self.state.data
        room_default = self.rooms[0] if self.rooms else (self.marks[0] if self.marks else "")
        for path, st in candidates(self.folders, s["seen"], self.now(), s["room_files"])[:MAX_PER_CHECK]:
            s["seen"][seen_key(path, st)] = 1
            try:
                sha = file_sha1(path)
            except OSError:
                continue
            if sha in s["sent"] or any(x.get("file_sha1") == sha for x in s["outbox"]):
                continue
            room = s["room_files"].get(str(path))
            parsed = read_file(path, self.marks, self.ocr)
            if not accept(parsed, from_room=room is not None):
                continue
            item = build_item(room or room_default, path, parsed, sha, st.st_size, st.st_mtime)
            item["path"] = str(path)
            s["outbox"].append(item)
            found += 1
        sent, matched = self.flush()
        if found or sent:  # 개수만 적는다(BL 번호·금액은 기록에 남기지 않음)
            self.log(f"🧾 포워더 인보이스: 새로 읽음 {found}개, 사이트로 올림 {sent}개(항차 연결 {matched}개, "
                     f"연결 안 됨 {sent - matched}개), 올릴 것 남음 {len(s['outbox'])}개")
        self.state.save()
        return found

    def flush(self) -> tuple[int, int]:
        """못 올린 것까지 사이트로(파일 하나씩). 반환: (올린 수, 그중 항차에 연결된 수)."""
        s = self.state.data
        fn = getattr(self.api, "forwarder_invoices", None)
        if fn is None or not s["outbox"] or self.now() < self.next_send:
            return 0, 0
        sent = matched = 0
        for item in list(s["outbox"]):
            payload = {k: v for k, v in item.items() if k != "path"}
            try:
                src = Path(item.get("path") or "")
                if src.is_file() and src.stat().st_size <= MAX_UPLOAD_BYTES and file_sha1(src) == item["file_sha1"]:
                    payload["file_b64"] = base64.b64encode(src.read_bytes()).decode("ascii")
            except OSError:
                pass
            try:
                res = fn([payload])
            except Exception as exc:  # 사이트가 아직 이 기능을 모르거나(옛 버전) 연결 문제 - 남겨 두고 나중에 다시
                self.next_send = self.now() + RETRY_AFTER_FAIL
                if not self.send_warned:
                    self.log(f"🧾 포워더 인보이스를 사이트에 올리지 못했습니다(30분 뒤 다시): {type(exc).__name__}: {str(exc)[:120]}")
                    self.send_warned = True
                break
            self.send_warned = False
            result = next(iter((res or {}).get("results") or []), None)
            s["outbox"].remove(item)
            if result is None:  # 사이트가 이 줄을 버림(값이 맞지 않음) - 다시 보내지 않는다
                continue
            s["sent"][item["file_sha1"]] = 1
            sent += 1
            matched += 1 if result.get("matched") else 0
        return sent, matched

    # ── 2) 서랍에서 새 파일 받기(PC 를 안 쓸 때만) ──
    def maybe_fetch(self, now: dt.datetime | None = None) -> None:
        if sys.platform != "win32" or not self.enabled or not self.rooms or self.idle_seconds is None \
                or self.input_tick is None or self.now() < self.next_fetch:
            return
        if not in_hours(now or dt.datetime.now(), self.hours):
            self.next_fetch = self.now() + 600
            return
        if self.idle_seconds() < IDLE_NEED:
            self.next_fetch = self.now() + 60
            return
        self.next_fetch = self.now() + FETCH_EVERY
        try:
            self.fetch_once()
        except Exception as exc:  # 도우미를 멈추지 않는다
            from .night_read import Stopped
            if isinstance(exc, Stopped):
                self.next_fetch = self.now() + 60
            else:
                self.log(f"🧾 포워더 인보이스 파일 받기 실패(다음에 다시): {type(exc).__name__}: {exc}")
        finally:
            self.state.save()

    def fetch_once(self) -> int:
        from . import drawer_files as dfz
        from .kakao_names import _dpi_aware
        from .night_read import Guard
        from .room_photo import select_room

        _dpi_aware()
        guard = Guard(self.input_tick)
        drawer = dfz.find_drawer() or dfz.open_drawer(guard, self.log)
        if not drawer:
            if not self.fetch_warned:
                self.log("🧾 포워더 인보이스: '채팅방 서랍' 창을 열지 못했습니다. 아무 카톡 방에서 Ctrl+J 로 열어 두면 다음에 씁니다"
                         "(밤 전체 받기로 받은 파일은 그대로 읽습니다).")
                self.fetch_warned = True
            return 0
        folders = [f for f in self.folders if f.is_dir()]
        index = dfz.DriveIndex.scan(folders)  # 이미 받아 둔 파일은 다시 받지 않는다
        total = 0
        for room in self.rooms:
            guard.check()
            if not select_room(drawer, room, guard):
                if not self.fetch_warned:
                    self.log(f"🧾 포워더 인보이스: 서랍 목록에서 '{room}' 방을 찾지 못했습니다.")
                    self.fetch_warned = True
                continue
            before = dfz._snapshot(folders)
            got, failed = dfz.room_files(drawer, dt.date.today(), guard, self.log, room, index, self.state.data["fetch"], folders)
            for p in dfz._snapshot(folders):
                if p not in before:
                    self.state.data["room_files"][str(p)] = room
            total += got
            if got or failed:
                self.log(f"🧾 포워더 인보이스 '{room}': 새 파일 {got}개 받음" + (f" (실패 {failed})" if failed else ""))
        return total
