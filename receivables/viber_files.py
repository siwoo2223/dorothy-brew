"""바이버로 받은 첨부(엑셀·PDF 등)를 읽어 Leo-Brain 에 넣는다.

2026-12-07 요청 - 직원들이 바이버 'MARKETING UPDATE' 방에 매일 엑셀(영업 활동 보고·타깃 목록·수집 자료)과 PDF 를 올린다.
"사무실 PC가 읽고 leo-brain에 다 넣어줘" → 도로시가 내용을 읽고 보낸 사람별로 정리할 수 있게 한다.

- 바이버 PC 가 받은 파일을 저장하는 폴더(기본: 문서\\ViberDownloads)만 읽는다. 바이버 화면은 건드리지 않는다.
- 보낸 사람·방 이름·보낸 시각은 바이버 PC 의 기록 파일(viber.db)을 복사해서 읽기 전용으로 찾아본다(best-effort).
  바이버 버전마다 표 구조가 다를 수 있어, 못 찾으면 파일 정보(이름·수정 시각)만 쓴다.
- 결과: Leo-Brain raw\\바이버\\첨부\\YYYY-MM-DD\\<방>__<보낸사람>__<파일>.md (+ 원본 복사) 와 그날의 _요약.md.
- 한 번 넣은 파일은 (경로+크기+수정 시각) 기록으로 다시 넣지 않는다.

.env 설정(모두 선택):
  KF_VIBER_DOWNLOADS        바이버 받은 파일 폴더(빈 값이면 끔)
  KF_VIBER_DB               viber.db 위치(없으면 %APPDATA%\\ViberPC\\<번호>\\viber.db 중 최근 것, 빈 값이면 안 읽음)
  KF_BRAIN_VIBER_FILES_DIR  저장 폴더(기본 Leo-Brain raw\\바이버\\첨부, 빈 값이면 끔)
  KF_VIBER_FILES_DAYS       처음 켤 때 며칠 전 파일까지 넣을지(기본 30)
  KF_VIBER_FILES_CHATS      이 방들(쉼표로 구분)의 파일만 넣기(기본: 전부)
"""
from __future__ import annotations

import csv
import datetime as dt
import glob
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import tempfile
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

SUFFIXES = {".xlsx", ".xlsm", ".xls", ".csv", ".pdf", ".docx"}
MAX_MD_ROWS = 200  # 시트마다 .md 에 옮길 최대 줄 수(합계는 전체 줄로 계산)
MAX_MD_COLS = 30
MAX_READ_ROWS = 50_000
MAX_PDF_CHARS = 60_000
MAX_FILES_PER_RUN = 20
SETTLE_SECONDS = 60  # 받는 중일 수 있는 파일은 다음에
UNKNOWN_CHAT = "바이버"
UNKNOWN_SENDER = "보낸사람모름"
TOTAL_ROW_RE = re.compile(r"^\s*(grand\s*)?(total|sub\s*total|합계|총계|소계|sum)\b", re.I)
# 숫자지만 더하면 의미 없는 열(번호·전화·날짜 등) - 합계 대신 이름만 적는다
NO_SUM_HEADER_RE = re.compile(r"(^#$|^no\.?$|^n°|number|^id$|\bid\b|phone|mobile|contact|tel|date|year|month|day|"
                              r"zip|code|tin|account|번호|전화|연락처|날짜|일자|년|월|코드)", re.I)


# ---------- 설정 ----------

def _env_path(name: str, default: Callable[[], Path | None]) -> Path | None:
    env = os.getenv(name)
    if env is not None:
        return Path(os.path.expandvars(env.strip())) if env.strip() else None
    return default()


def default_downloads_dir() -> Path | None:
    def guess() -> Path | None:
        home = Path(os.environ.get("USERPROFILE") or Path.home())
        for p in (home / "Documents" / "ViberDownloads", home / "OneDrive" / "Documents" / "ViberDownloads",
                  home / "Downloads" / "ViberDownloads"):
            if p.is_dir():
                return p
        return None
    return _env_path("KF_VIBER_DOWNLOADS", guess)


def default_docs_dir() -> Path | None:
    """바이버가 '문서'(엑셀·PDF)를 저장하는 폴더. 바이버 설정 > Media 에서 사진·영상(ViberDownloads)과 따로 정한다.

    2026-12-08 - 사무실 PC 바이버 설정: 사진·영상은 Documents\\ViberDownloads, 문서는 C:\\Users\\LEO pc\\Downloads.
    이 폴더에는 바이버 말고 다른 다운로드도 섞여 있으므로, viber.db 에 바이버 파일로 남은 것만 넣는다.
    """
    def guess() -> Path | None:
        p = Path(os.environ.get("USERPROFILE") or Path.home()) / "Downloads"
        return p if p.is_dir() else None
    return _env_path("KF_VIBER_DOCS_DIR", guess)


def default_brain_dir() -> Path | None:
    def guess() -> Path | None:
        raw = Path(r"G:\내 드라이브\LEO\Leo-Brain\raw")
        return raw / "바이버" / "첨부" if raw.is_dir() else None
    return _env_path("KF_BRAIN_VIBER_FILES_DIR", guess)


def default_viber_db() -> Path | None:
    def guess() -> Path | None:
        appdata = os.environ.get("APPDATA")
        if not appdata:
            return None
        found = [Path(p) for p in glob.glob(os.path.join(appdata, "ViberPC", "*", "viber.db"))]
        return max(found, key=lambda p: p.stat().st_mtime) if found else None
    return _env_path("KF_VIBER_DB", guess)


# ---------- viber.db (best-effort) ----------

@dataclass
class FileMeta:
    chat: str = ""
    sender: str = ""
    sent_at: dt.datetime | None = None


def _cols(con: sqlite3.Connection, table: str) -> dict[str, str]:
    """소문자 열 이름 → 실제 열 이름."""
    return {r[1].lower(): r[1] for r in con.execute(f'PRAGMA table_info("{table}")')}


def _pick(cols: dict[str, str], *names: str) -> str | None:
    for n in names:
        if n.lower() in cols:
            return cols[n.lower()]
    return None


def _to_time(value) -> dt.datetime | None:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v <= 0:
        return None
    if v > 1e14:  # 마이크로초
        v /= 1e6
    elif v > 1e11:  # 밀리초(바이버는 보통 이것)
        v /= 1e3
    try:
        return dt.datetime.fromtimestamp(v)
    except (OverflowError, OSError, ValueError):
        return None


def _name_from_info(info) -> str:
    """Messages.Info(JSON) 안의 파일 이름(바이버 버전에 따라 다름)."""
    if not info or not isinstance(info, str) or not info.lstrip().startswith("{"):
        return ""
    try:
        d = json.loads(info)
    except ValueError:
        return ""
    stack = [d]
    while stack:
        cur = stack.pop()
        if isinstance(cur, dict):
            for k, v in cur.items():
                if k.lower() in ("filename", "file_name", "fn") and isinstance(v, str) and v.strip():
                    return v.strip()
                if isinstance(v, (dict, list)):
                    stack.append(v)
        elif isinstance(cur, list):
            stack.extend(cur)
    return ""


def read_viber_db(db_path: Path | None, log: Callable[[str], None] = lambda _t: None) -> dict[str, FileMeta]:
    """viber.db 에서 파일 메시지의 (방, 보낸 사람, 시각)을 찾는다. 반환 키: 저장 경로(소문자) 와 파일 이름(소문자).

    바이버 PC 의 표 구조를 직접 확인하지 못했다. 알려진 구조(Events·Messages·Contact·ChatInfo,
    Messages.PayloadPath / Info JSON)를 열 이름으로 확인해 보고, 맞지 않으면 빈 결과를 돌려준다.
    바이버가 쓰는 중이라 잠길 수 있으니 임시 폴더로 복사해서 읽기 전용으로 연다.
    """
    if not db_path or not Path(db_path).is_file():
        return {}
    try:
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "viber.db"
            shutil.copyfile(db_path, copy)
            for extra in ("-wal", "-shm"):
                side = Path(str(db_path) + extra)
                if side.is_file():
                    shutil.copyfile(side, Path(str(copy) + extra))
            con = sqlite3.connect(f"file:{copy.as_posix()}?mode=ro", uri=True)
            try:
                return _probe(con)
            finally:
                con.close()
    except Exception as exc:  # 잠김·암호화·구조 다름 - 파일 정보만으로 계속
        log(f"바이버 기록(viber.db)을 읽지 못해 파일 정보만 씁니다: {type(exc).__name__}: {exc}")
        return {}


def _probe(con: sqlite3.Connection) -> dict[str, FileMeta]:
    tables = {r[0].lower(): r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view')")}
    msg_t = tables.get("messages")
    if not msg_t:
        return {}
    mc = _cols(con, msg_t)
    path_c = _pick(mc, "PayloadPath", "FilePath", "LocalPath", "Path")
    info_c = _pick(mc, "Info", "Metadata")
    if not path_c and not info_c:
        return {}
    ev_t = tables.get("events")
    ec = _cols(con, ev_t) if ev_t else {}
    join_c = _pick(mc, "EventID", "EventId", "ID") if ev_t else None
    ev_id = _pick(ec, "EventID", "EventId", "ID") if ev_t else None
    src = ec if (ev_t and join_c and ev_id) else mc
    time_c = _pick(src, "TimeStamp", "Timestamp", "Date", "Time")
    chat_c = _pick(src, "ChatID", "ChatId", "ConversationID")
    contact_c = _pick(src, "ContactID", "ContactId", "SenderID")
    dir_c = _pick(src, "Direction")
    pre_src = "e" if src is ec else "m"

    sel = [f'm."{path_c}"' if path_c else "NULL", f'm."{info_c}"' if info_c else "NULL"]
    sel += [f'{pre_src}."{c}"' if c else "NULL" for c in (time_c, chat_c, contact_c, dir_c)]
    sql = f'SELECT {", ".join(sel)} FROM "{msg_t}" m'
    if src is ec:
        sql += f' JOIN "{ev_t}" e ON e."{ev_id}" = m."{join_c}"'

    contacts: dict = {}
    ct = tables.get("contact") or tables.get("contacts")
    if ct:
        cc = _cols(con, ct)
        cid = _pick(cc, "ContactID", "ContactId", "ID")
        names = [c for c in (_pick(cc, "Name", "DisplayName"), _pick(cc, "ClientName"), _pick(cc, "Number")) if c]
        if cid and names:
            for row in con.execute(f'SELECT "{cid}", {", ".join(chr(34) + n + chr(34) for n in names)} FROM "{ct}"'):
                contacts[row[0]] = next((str(v).strip() for v in row[1:] if v and str(v).strip()), "")
    chats: dict = {}
    cht = tables.get("chatinfo") or tables.get("chats")
    if cht:
        hc = _cols(con, cht)
        hid, hname = _pick(hc, "ChatID", "ChatId", "ID"), _pick(hc, "Name", "Title")
        if hid and hname:
            for row in con.execute(f'SELECT "{hid}", "{hname}" FROM "{cht}"'):
                chats[row[0]] = str(row[1] or "").strip()

    out: dict[str, FileMeta] = {}
    for path, info, ts, chat_id, contact_id, direction in con.execute(sql):
        name = Path(str(path).replace("\\", "/")).name if path else ""
        name = name or _name_from_info(info)
        if not name:
            continue
        outgoing = str(direction) == "1"
        sender = "나" if outgoing else contacts.get(contact_id, "")
        chat = chats.get(chat_id, "") or (sender if not outgoing else "")
        meta = FileMeta(chat=chat, sender=sender, sent_at=_to_time(ts))
        if path:
            out[_norm_path(str(path))] = meta
        out.setdefault(name.lower(), meta)  # 같은 이름이 여러 번이면 먼저 나온 것(보통 이른 것)
    return out


def _norm_path(p: str) -> str:
    return p.replace("/", "\\").rstrip("\\").lower()


def _base_name(name: str) -> str:
    """바이버가 겹치는 이름에 붙이는 ' (1)' 을 뗀 이름."""
    stem, ext = os.path.splitext(name)
    return re.sub(r"\s*\(\d+\)$", "", stem) + ext


def lookup(meta: dict[str, FileMeta], path: Path) -> FileMeta:
    return (meta.get(_norm_path(str(path))) or meta.get(path.name.lower())
            or meta.get(_base_name(path.name).lower()) or FileMeta())


# ---------- 내용 읽기 ----------

@dataclass
class Sheet:
    name: str
    header: list[str]
    rows: list[list]  # 머리줄 뒤 데이터 줄(전체, 최대 MAX_READ_ROWS)
    totals: dict[str, float] = field(default_factory=dict)
    numeric_no_sum: list[str] = field(default_factory=list)
    skipped_total_rows: int = 0
    cut: bool = False  # MAX_READ_ROWS 에서 잘림


@dataclass
class Extracted:
    kind: str
    sheets: list[Sheet] = field(default_factory=list)
    text: str = ""
    pages: int = 0
    error: str = ""


def _clean_rows(rows) -> tuple[list[list], bool]:
    out, cut = [], False
    for r in rows:
        if len(out) >= MAX_READ_ROWS + 1:
            cut = True
            break
        r = ["" if v is None else v for v in r]
        while r and (r[-1] == "" or (isinstance(r[-1], str) and not r[-1].strip())):
            r.pop()
        if r:
            out.append(r)
    return out, cut


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _header_index(rows: list[list]) -> int:
    """앞쪽 몇 줄 중 글자 칸이 가장 많은(2칸 이상) 줄을 머리줄로 본다. 없으면 -1(머리줄 없음)."""
    best, best_n = -1, 1
    for i, r in enumerate(rows[:10]):
        n = sum(1 for v in r if isinstance(v, str) and v.strip() and not TOTAL_ROW_RE.match(v))
        if n > best_n and n >= max(2, len([v for v in r if v != ""]) // 2):
            best, best_n = i, n
    return best


def make_sheet(name: str, raw_rows, cut: bool = False) -> Sheet:
    rows, cut2 = _clean_rows(raw_rows)
    hi = _header_index(rows)
    header = [str(v).strip() for v in rows[hi]] if hi >= 0 else []
    data = rows[hi + 1:] if hi >= 0 else rows
    sheet = Sheet(name=name, header=header, rows=data, cut=cut or cut2)
    _totals(sheet)
    return sheet


def _totals(sheet: Sheet) -> None:
    """머리줄 이름이 있고, 빈칸이 아닌 값이 모두 숫자인 열만 더한다(합계 줄은 빼고). 애매하면 더하지 않는다."""
    if not sheet.header:
        return
    body = []
    for r in sheet.rows:
        if any(isinstance(v, str) and TOTAL_ROW_RE.match(v) for v in r[:3]):
            sheet.skipped_total_rows += 1
            continue
        body.append(r)
    seen: set[str] = set()
    for ci, h in enumerate(sheet.header):
        if not h or h in seen:
            continue
        seen.add(h)
        vals = [r[ci] for r in body if ci < len(r) and not (isinstance(r[ci], str) and not r[ci].strip())]
        if not vals or not all(_is_num(v) for v in vals):
            continue
        if NO_SUM_HEADER_RE.search(h):
            sheet.numeric_no_sum.append(h)
            continue
        total = sum(vals)
        sheet.totals[h] = int(total) if float(total).is_integer() else round(total, 2)


def _cell(v) -> str:
    if isinstance(v, dt.datetime):
        s = v.strftime("%Y-%m-%d %H:%M") if (v.hour or v.minute) else v.strftime("%Y-%m-%d")
    elif isinstance(v, dt.date):
        s = v.isoformat()
    elif isinstance(v, float):
        s = str(int(v)) if v.is_integer() else f"{v:.4f}".rstrip("0").rstrip(".")
    else:
        s = str(v)
    return s.replace("|", "\\|").replace("\r", " ").replace("\n", " ").strip()


def sheet_markdown(sheet: Sheet) -> str:
    """시트 → 마크다운 표(최대 MAX_MD_ROWS 줄, MAX_MD_COLS 칸). 잘렸으면 적는다."""
    rows = sheet.rows
    if not rows and not sheet.header:
        return "(빈 시트)"
    width = max([len(sheet.header)] + [len(r) for r in rows])
    ncol = min(width, MAX_MD_COLS)
    header = (sheet.header + [""] * width)[:ncol]
    header = [_cell(h) or f"열{i + 1}" for i, h in enumerate(header)]
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * ncol]
    for r in rows[:MAX_MD_ROWS]:
        cells = [_cell(v) for v in (list(r) + [""] * ncol)[:ncol]]
        lines.append("| " + " | ".join(cells) + " |")
    notes = []
    if len(rows) > MAX_MD_ROWS or sheet.cut:
        notes.append(f"전체 {len(rows):,}줄{' 이상' if sheet.cut else ''} 중 앞 {min(len(rows), MAX_MD_ROWS)}줄만 옮김")
    if width > MAX_MD_COLS:
        notes.append(f"전체 {width}칸 중 앞 {MAX_MD_COLS}칸만 옮김")
    if notes:
        lines.append("")
        lines.append("> ✂️ " + ", ".join(notes) + " (원본 파일은 옆에 복사해 둠)")
    return "\n".join(lines)


def _is_ole(path: Path) -> bool:
    try:
        with open(path, "rb") as f:
            return f.read(8) == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    except OSError:
        return False


def read_xlsx(path: Path) -> Extracted:
    try:
        import openpyxl
    except ImportError:
        return Extracted("엑셀", error="엑셀 읽기 프로그램(openpyxl)이 아직 설치되지 않았어요")
    if _is_ole(path):  # .xlsx 인데 OLE 파일 = 암호가 걸린 엑셀
        return Extracted("엑셀", error="암호가 걸린 엑셀 파일이에요")
    try:
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    except Exception as exc:
        return Extracted("엑셀", error=f"엑셀 파일이 손상됐거나 형식이 달라요 ({type(exc).__name__})")
    try:
        sheets = []
        for ws in wb.worksheets:
            sheets.append(make_sheet(ws.title, ws.iter_rows(values_only=True)))
        return Extracted("엑셀", sheets=sheets)
    finally:
        wb.close()


def read_xls(path: Path) -> Extracted:
    try:
        import xlrd
    except ImportError:
        return Extracted("엑셀(xls)", error="옛날 엑셀(.xls) 읽기 프로그램(xlrd)이 아직 설치되지 않았어요")
    try:
        book = xlrd.open_workbook(str(path))
    except Exception as exc:
        msg = str(exc).lower()
        why = "암호가 걸린 엑셀 파일이에요" if "encrypt" in msg or "password" in msg else f"엑셀 파일을 읽지 못했어요 ({type(exc).__name__})"
        return Extracted("엑셀(xls)", error=why)
    sheets = []
    for sh in book.sheets():
        def rows(sh=sh):
            for i in range(sh.nrows):
                out = []
                for c in sh.row(i):
                    if c.ctype == xlrd.XL_CELL_DATE:
                        try:
                            out.append(xlrd.xldate_as_datetime(c.value, book.datemode))
                            continue
                        except Exception:
                            pass
                    out.append(c.value if c.ctype not in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK) else None)
                yield out
        sheets.append(make_sheet(sh.name, rows()))
    return Extracted("엑셀(xls)", sheets=sheets)


def _num(s: str):
    t = s.strip().replace(",", "")
    if re.fullmatch(r"-?\d+", t):
        return int(t)
    if re.fullmatch(r"-?\d*\.\d+", t):
        return float(t)
    return s


def read_csv(path: Path) -> Extracted:
    data = path.read_bytes()
    for enc in ("utf-8-sig", "cp949", "latin-1"):
        try:
            text = data.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    rows = ([_num(v) for v in r] for r in csv.reader(io.StringIO(text), dialect))
    return Extracted("CSV", sheets=[make_sheet(path.stem, rows)])


def read_pdf(path: Path) -> Extracted:
    try:
        from pypdf import PdfReader
    except ImportError:
        return Extracted("PDF", error="PDF 읽기 프로그램(pypdf)이 아직 설치되지 않았어요")
    try:
        reader = PdfReader(str(path))
        if reader.is_encrypted:
            try:
                ok = reader.decrypt("")
            except Exception:
                ok = 0
            if not ok:
                return Extracted("PDF", error="암호가 걸린 PDF 예요")
        parts, total = [], 0
        for i, page in enumerate(reader.pages):
            t = (page.extract_text() or "").strip()
            if t:
                parts.append(f"### {i + 1}쪽\n\n{t}")
                total += len(t)
            if total > MAX_PDF_CHARS:
                parts.append(f"> ✂️ 글자가 많아 {i + 1}쪽까지만 옮김(전체 {len(reader.pages)}쪽)")
                break
        text = "\n\n".join(parts)
        if not text:
            text = "(글자를 찾지 못했어요 - 스캔한 그림 PDF 일 수 있어요. 원본 파일을 열어 보세요.)"
        return Extracted("PDF", text=text, pages=len(reader.pages))
    except Exception as exc:
        return Extracted("PDF", error=f"PDF 파일이 손상됐거나 형식이 달라요 ({type(exc).__name__})")


def read_docx(path: Path) -> Extracted:
    if _is_ole(path):
        return Extracted("워드", error="암호가 걸린 워드 파일이에요")
    try:
        with zipfile.ZipFile(path) as z:
            xml = z.read("word/document.xml").decode("utf-8", "replace")
    except Exception as exc:
        return Extracted("워드", error=f"워드 파일이 손상됐거나 형식이 달라요 ({type(exc).__name__})")
    paras = []
    for p in re.findall(r"<w:p[ >].*?</w:p>", xml, flags=re.S):
        t = "".join(re.findall(r"<w:t(?: [^>]*)?>(.*?)</w:t>", p, flags=re.S))
        t = t.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'")
        if t.strip():
            paras.append(t)
    text = "\n\n".join(paras)
    if len(text) > MAX_PDF_CHARS:
        text = text[:MAX_PDF_CHARS] + "\n\n> ✂️ 글자가 많아 앞부분만 옮김"
    return Extracted("워드", text=text or "(글자 없음)")


def extract(path: Path) -> Extracted:
    ext = path.suffix.lower()
    try:
        if ext in (".xlsx", ".xlsm"):
            return read_xlsx(path)
        if ext == ".xls":
            return read_xls(path)
        if ext == ".csv":
            return read_csv(path)
        if ext == ".pdf":
            return read_pdf(path)
        if ext == ".docx":
            return read_docx(path)
    except Exception as exc:
        return Extracted(ext.lstrip(".") or "파일", error=f"{type(exc).__name__}: {exc}"[:200])
    return Extracted(ext.lstrip(".") or "파일", error="읽을 수 없는 종류의 파일이에요")


# ---------- Leo-Brain 에 쓰기 ----------

def safe_name(s: str, limit: int = 60) -> str:
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", str(s)).strip().strip(".")
    s = re.sub(r"\s+", " ", s)
    return s[:limit].rstrip() or "_"


def _fmt_num(v) -> str:
    return f"{v:,}" if isinstance(v, int) else f"{v:,.2f}"


def render_md(rec: dict, ex: Extracted) -> str:
    sent = rec.get("sent_at") or "모름"
    lines = [
        f"# {rec['original']}",
        "",
        f"- 방: {rec['chat']}",
        f"- 보낸 사람: {rec['sender']}",
        f"- 보낸 시각: {sent}" + ("" if rec.get("sent_at") else f" (파일 저장 시각 {rec['file_time']})"),
        f"- 원본 파일: {rec['original']} ({ex.kind}) → 같은 폴더의 [[{rec['copy']}]]",
    ]
    if ex.error:
        lines += ["", f"파일을 열 수 없어요: {ex.error}"]
        return "\n".join(lines) + "\n"
    if ex.sheets:
        lines.append("- 시트: " + ", ".join(f"{s.name}({len(s.rows):,}줄{'+' if s.cut else ''})" for s in ex.sheets))
    if ex.pages:
        lines.append(f"- 쪽수: {ex.pages}")
    lines.append(f"- 읽은 시각: {rec['processed_at']} (사무실 PC 자동)")
    for s in ex.sheets:
        lines += ["", f"## 시트: {s.name}", ""]
        if s.totals:
            lines.append("**열 합계**(빈칸이 아닌 값이 모두 숫자인 열만, 파일 값 그대로 더함"
                         + (f", '합계' 줄 {s.skipped_total_rows}개 뺌" if s.skipped_total_rows else "") + "): "
                         + ", ".join(f"{k} {_fmt_num(v)}" for k, v in s.totals.items()))
            lines.append("")
        lines.append(sheet_markdown(s))
    if ex.text:
        lines += ["", "## 내용", "", ex.text]
    return "\n".join(lines) + "\n"


def render_summary(day: str, recs: list[dict]) -> str:
    by: dict[str, list[dict]] = {}
    for r in sorted(recs, key=lambda r: (r.get("sent_at") or r["file_time"])):
        by.setdefault(r["sender"], []).append(r)
    lines = [f"# 바이버 첨부 요약 - {day}", "",
             f"보낸 사람 {len(by)}명, 파일 {len(recs)}개. 사무실 PC 가 자동으로 만든 목록이에요.",
             "합계는 머리줄 이름이 있고 값이 모두 숫자인 열만 파일 값 그대로 더했어요. 애매한 열은 이름만 적었어요.", ""]
    for sender in sorted(by, key=lambda s: (s == UNKNOWN_SENDER, s.lower())):
        items = by[sender]
        lines += [f"## {sender} (파일 {len(items)}개)", ""]
        sums: dict[str, float] = {}
        for r in items:
            when = (r.get("sent_at") or "")[11:16] or "시각 모름"
            if r.get("error"):
                desc = f"⚠️ 파일을 열 수 없어요: {r['error']}"
            elif r.get("sheets"):
                desc = ", ".join(f"{s['name']} {s['rows']:,}줄" for s in r["sheets"])
            else:
                desc = f"{r['kind']}" + (f" {r['pages']}쪽" if r.get("pages") else "")
            lines.append(f"- {when} [[{r['md']}|{r['original']}]] - {r['chat']} - {desc}")
            for s in r.get("sheets") or []:
                if s.get("totals"):
                    lines.append(f"  - {s['name']} 합계: " + ", ".join(f"{k} {_fmt_num(v)}" for k, v in s["totals"].items()))
                    for k, v in s["totals"].items():
                        sums[k] = sums.get(k, 0) + v
                if s.get("numeric_no_sum"):
                    lines.append(f"  - {s['name']} 숫자 열(더하지 않음): " + ", ".join(s["numeric_no_sum"]))
        if sums and len(items) > 1:
            lines.append("- **이 사람 파일 전체에서 같은 이름 열 합계**: "
                         + ", ".join(f"{k} {_fmt_num(round(v, 2) if isinstance(v, float) else v)}" for k, v in sums.items()))
        lines.append("")
    return "\n".join(lines)


def _unique(folder: Path, name: str) -> Path:
    p = folder / name
    stem, ext = os.path.splitext(name)
    n = 2
    while p.exists():
        p = folder / f"{stem} ({n}){ext}"
        n += 1
    return p


# ---------- 처리 기록 ----------

def file_key(path: Path, st: os.stat_result | None = None) -> str:
    st = st or path.stat()
    return hashlib.sha1(f"{_norm_path(str(path))}|{st.st_size}|{st.st_mtime_ns}".encode("utf-8")).hexdigest()


class FilesState:
    def __init__(self, path: Path):
        self.path = path
        self.done: dict[str, dict] = {}
        try:
            self.done = dict(json.loads(path.read_text(encoding="utf-8")).get("done") or {})
        except (OSError, ValueError):
            pass

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"done": self.done}, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.path)

    def day_records(self, day: str) -> list[dict]:
        return [r for r in self.done.values() if r.get("day") == day and r.get("md")]


# ---------- 전체 흐름 ----------

class ViberFilesWatcher:
    """agent.py 가 몇 분마다 check() 를 부른다. 파일만 읽으므로 PC 를 쓰는 중이어도 된다."""

    def __init__(self, log: Callable[[str], None], state_path: Path, downloads: Path | None, brain_dir: Path | None,
                 db_path: Path | None = None, events_path: Path | None = None, days: int | None = None,
                 chats: list[str] | None = None, now: Callable[[], dt.datetime] = dt.datetime.now,
                 docs_dir: Path | None = None):
        self.log = log
        # 바이버 문서 폴더(다른 다운로드와 섞임) - viber.db 에서 바이버 파일로 확인된 것만 넣는다. 2026-12-08
        self.docs_dir = docs_dir if docs_dir and (not downloads or Path(docs_dir) != Path(downloads)) else None
        self.state = FilesState(state_path)
        self.downloads = downloads
        self.brain_dir = brain_dir
        self.db_path = db_path
        self.events_path = events_path
        if days is None:
            try:
                days = int(os.getenv("KF_VIBER_FILES_DAYS", "30"))
            except ValueError:
                days = 30
        self.days = days
        if chats is None:
            chats = [c.strip() for c in os.getenv("KF_VIBER_FILES_CHATS", "").split(",") if c.strip()]
        self.chats = {c.lower() for c in chats}
        self.now = now
        self.warned = ""

    def _warn_once(self, text: str) -> None:
        if self.warned != text:
            self.warned = text
            self.log(text)

    def candidates(self) -> list[tuple[Path, os.stat_result]]:
        cutoff = (self.now() - dt.timedelta(days=self.days)).timestamp()
        settle = self.now().timestamp() - SETTLE_SECONDS
        out = []
        paths = list(self.downloads.rglob("*"))
        if self.docs_dir and self.docs_dir.is_dir():
            paths += [p for p in self.docs_dir.glob("*")]  # 하위 폴더는 안 본다(다른 프로그램 다운로드)
        for p in paths:
            if p.suffix.lower() not in SUFFIXES or p.name.startswith("~$"):
                continue
            try:
                st = p.stat()
            except OSError:
                continue
            if not p.is_file() or st.st_mtime < cutoff or st.st_mtime > settle:
                continue
            if file_key(p, st) in self.state.done:
                continue
            out.append((p, st))
        out.sort(key=lambda x: x[1].st_mtime)
        return out

    def check(self) -> int:
        """반환: 이번에 Leo-Brain 에 넣은 파일 수."""
        if not self.downloads or not self.brain_dir:
            return 0
        if not self.downloads.is_dir():
            self._warn_once(f"바이버 첨부: 받은 파일 폴더가 없어요({self.downloads}). 바이버 설정 > 미디어 저장 위치를 확인하거나 .env 의 KF_VIBER_DOWNLOADS 를 바꿔 주세요.")
            return 0
        if not self.brain_dir.parent.is_dir():
            self._warn_once(f"바이버 첨부: Leo-Brain 폴더가 안 보여요({self.brain_dir.parent}). 구글 드라이브가 켜져 있는지 확인해 주세요.")
            return 0
        todo = self.candidates()
        if not todo:
            return 0
        meta = read_viber_db(self.db_path, self._warn_once) if self.db_path else {}
        done_names, days_touched, failed = [], set(), 0
        for path, st in todo[:MAX_FILES_PER_RUN]:
            try:
                rec = self._one(path, st, meta)
            except OSError as exc:  # 드라이브 쓰기 실패 등 - 다음에 다시
                failed += 1
                self._event("viber_file", "warn", f"바이버 첨부 저장 실패(다음에 다시): {path.name}",
                            {"file": path.name, "reason": f"{type(exc).__name__}: {exc}"[:200]})
                continue
            if rec is None:
                continue
            days_touched.add(rec["day"])
            done_names.append(rec["original"])
        self.state.save()
        for day in sorted(days_touched):
            try:
                folder = self.brain_dir / day
                (folder / "_요약.md").write_text(render_summary(day, self.state.day_records(day)), encoding="utf-8")
            except OSError as exc:
                self.log(f"바이버 첨부 요약을 쓰지 못함({day}): {exc}")
        if done_names:
            more = f" 외 {len(done_names) - 5}개" if len(done_names) > 5 else ""
            self.log(f"📎 바이버 첨부 {len(done_names)}개를 Leo-Brain 에 넣었습니다: {', '.join(done_names[:5])}{more}")
        if failed:
            self.log(f"바이버 첨부 {failed}개는 저장하지 못해 다음에 다시 시도합니다.")
        return len(done_names)

    def _one(self, path: Path, st: os.stat_result, meta: dict[str, FileMeta]) -> dict | None:
        key = file_key(path, st)
        m = lookup(meta, path)
        if self.docs_dir and path.parent == self.docs_dir and m == FileMeta():
            # 다운로드 폴더의 파일인데 바이버 기록에 없음 → 바이버 파일이 아니다(넣지 않고 다시 보지도 않음)
            self.state.done[key] = {"skipped": "not_viber", "file": path.name}
            return None
        chat = m.chat or UNKNOWN_CHAT
        if self.chats and m.chat and m.chat.lower() not in self.chats:  # 방을 모르면(기록 못 읽음) 넣어 둔다
            self.state.done[key] = {"skipped": "chat", "file": path.name}
            return None
        sender = m.sender or UNKNOWN_SENDER
        when = m.sent_at or dt.datetime.fromtimestamp(st.st_mtime)
        day = when.strftime("%Y-%m-%d")
        folder = self.brain_dir / day
        folder.mkdir(parents=True, exist_ok=True)
        base = f"{safe_name(chat, 40)}__{safe_name(sender, 40)}__{safe_name(path.stem, 80)}"
        copy = _unique(folder, base + path.suffix.lower())
        md = _unique(folder, copy.stem + ".md")
        ex = extract(path)
        rec = {
            "day": day, "chat": chat, "sender": sender, "original": path.name, "kind": ex.kind,
            "sent_at": m.sent_at.strftime("%Y-%m-%d %H:%M:%S") if m.sent_at else "",
            "file_time": dt.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
            "processed_at": self.now().strftime("%Y-%m-%d %H:%M:%S"),
            "md": md.stem, "copy": copy.name, "error": ex.error, "pages": ex.pages,
            "sheets": [{"name": s.name, "rows": len(s.rows), "totals": s.totals, "numeric_no_sum": s.numeric_no_sum}
                       for s in ex.sheets],
        }
        shutil.copy2(path, copy)
        md.write_text(render_md(rec, ex), encoding="utf-8")
        self.state.done[key] = rec
        self._event("viber_file", "warn" if ex.error else "info",
                    f"바이버 첨부 {'열 수 없음' if ex.error else '저장'}: {path.name}",
                    {"chat": chat, "sender": sender, "file": path.name, "kind": ex.kind, "day": day,
                     "sheets": len(ex.sheets), "rows": sum(len(s.rows) for s in ex.sheets), "pages": ex.pages,
                     "reason": ex.error, "meta_from_db": bool(m.sender or m.chat)})
        return rec

    def _event(self, kind: str, level: str, message: str, data: dict) -> None:
        """서버 기록 보관소로 보낼 사건(log_shipper 가 읽음). 파일 내용은 넣지 않는다."""
        if not self.events_path:
            return
        try:
            self.events_path.parent.mkdir(parents=True, exist_ok=True)
            with self.events_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps({"at": self.now().astimezone().isoformat(timespec="seconds"), "kind": kind,
                                    "level": level, "message": message, "data": data}, ensure_ascii=False) + "\n")
        except OSError:
            pass

