"""바이버 첨부 → Leo-Brain (viber_files) 테스트. 이름·숫자는 모두 만든 값."""
import datetime as dt
import os
import sqlite3
import time
from pathlib import Path

import openpyxl

from receivables import viber_files as vf


def make_xlsx(path: Path, rows, title="Report"):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = title
    for r in rows:
        ws.append(r)
    wb.save(path)


def old_mtime(path: Path, minutes=10):
    t = time.time() - minutes * 60
    os.utime(path, (t, t))


SALES = [["Sales Activity Report"], [], ["Client", "Visits", "Amount", "Phone"],
         ["Client A", 2, 1500.5, 9171234567], ["Client B", 3, 2000, 9170000000], ["TOTAL", 5, 3500.5, None]]


def test_xlsx_to_markdown_and_totals(tmp_path):
    p = tmp_path / "report.xlsx"
    make_xlsx(p, SALES)
    ex = vf.extract(p)
    assert not ex.error and len(ex.sheets) == 1
    s = ex.sheets[0]
    assert s.header == ["Client", "Visits", "Amount", "Phone"]
    assert s.totals == {"Visits": 5, "Amount": 3500.5}  # TOTAL 줄은 빼고, 전화번호는 더하지 않음
    assert s.numeric_no_sum == ["Phone"] and s.skipped_total_rows == 1
    md = vf.sheet_markdown(s)
    assert md.splitlines()[0] == "| Client | Visits | Amount | Phone |"
    assert "| Client A | 2 | 1500.5 | 9171234567 |" in md


def test_markdown_truncates_long_sheet(tmp_path):
    p = tmp_path / "big.xlsx"
    make_xlsx(p, [["Name", "Qty"]] + [[f"item{i}", i] for i in range(vf.MAX_MD_ROWS + 50)])
    s = vf.extract(p).sheets[0]
    md = vf.sheet_markdown(s)
    assert "앞 200줄만 옮김" in md and "item249" not in md
    assert s.totals["Qty"] == sum(range(vf.MAX_MD_ROWS + 50))  # 합계는 전체 줄


def test_mixed_column_is_not_summed(tmp_path):
    p = tmp_path / "mixed.xlsx"
    make_xlsx(p, [["Client", "Result"], ["A", 5], ["B", "pending"]])
    assert vf.extract(p).sheets[0].totals == {}


def test_csv_and_unreadable(tmp_path):
    c = tmp_path / "data.csv"
    c.write_text("Name,Qty\nA,\"1,200\"\nB,30\n", encoding="utf-8")
    assert vf.extract(c).sheets[0].totals == {"Qty": 1230}
    bad = tmp_path / "locked.xlsx"
    bad.write_bytes(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\0" * 100)
    assert "암호" in vf.extract(bad).error
    broken = tmp_path / "broken.pdf"
    broken.write_bytes(b"not a pdf")
    assert vf.extract(broken).error


def synthetic_viber_db(path: Path, payload: str, ts_ms: int):
    con = sqlite3.connect(path)
    con.executescript("""
        CREATE TABLE Events (EventID INTEGER PRIMARY KEY, TimeStamp INTEGER, Direction INTEGER, Type INTEGER,
                             ChatID INTEGER, ContactID INTEGER);
        CREATE TABLE Messages (EventID INTEGER, Type INTEGER, Body TEXT, PayloadPath TEXT, Info TEXT);
        CREATE TABLE Contact (ContactID INTEGER PRIMARY KEY, Name TEXT, ClientName TEXT, Number TEXT);
        CREATE TABLE ChatInfo (ChatID INTEGER PRIMARY KEY, Name TEXT);
    """)
    con.execute("INSERT INTO Contact VALUES (7, '', 'Staff One', '+630000000')")
    con.execute("INSERT INTO ChatInfo VALUES (3, 'MARKETING UPDATE')")
    con.execute("INSERT INTO Events VALUES (1, ?, 0, 10, 3, 7)", (ts_ms,))
    con.execute("INSERT INTO Messages VALUES (1, 10, NULL, ?, NULL)", (payload,))
    con.execute("INSERT INTO Events VALUES (2, ?, 1, 10, 3, 0)", (ts_ms + 1000,))
    con.execute("INSERT INTO Messages VALUES (2, 10, NULL, NULL, ?)", ('{"fileInfo": {"FileName": "mine.pdf"}}',))
    con.commit()
    con.close()


def test_synthetic_viber_db_probe(tmp_path):
    ts = int(dt.datetime(2026, 12, 7, 9, 30).timestamp() * 1000)
    db = tmp_path / "viber.db"
    synthetic_viber_db(db, r"C:\Users\x\Documents\ViberDownloads\report.xlsx", ts)
    meta = vf.read_viber_db(db)
    m = vf.lookup(meta, Path(r"C:\Users\x\Documents\ViberDownloads\report.xlsx"))
    assert (m.chat, m.sender, m.sent_at) == ("MARKETING UPDATE", "Staff One", dt.datetime(2026, 12, 7, 9, 30))
    assert vf.lookup(meta, Path("report (1).xlsx")).sender == "Staff One"  # 바이버가 붙인 (1)
    assert vf.lookup(meta, Path("mine.pdf")).sender == "나"
    assert vf.lookup(meta, Path("other.xlsx")) == vf.FileMeta()


def test_unknown_schema_falls_back(tmp_path):
    db = tmp_path / "viber.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE Something (a TEXT)")
    con.commit()
    con.close()
    assert vf.read_viber_db(db) == {}
    junk = tmp_path / "junk.db"
    junk.write_bytes(b"garbage" * 100)
    logs = []
    assert vf.read_viber_db(junk, logs.append) == {} and logs
    assert vf.read_viber_db(tmp_path / "missing.db") == {}


def watcher(tmp_path, db=None):
    down, brain = tmp_path / "ViberDownloads", tmp_path / "raw" / "바이버" / "첨부"
    down.mkdir(exist_ok=True)
    brain.parent.mkdir(parents=True, exist_ok=True)
    logs = []
    w = vf.ViberFilesWatcher(logs.append, tmp_path / "state.json", down, brain, db_path=db,
                             events_path=tmp_path / "events.jsonl", days=30)
    return w, down, brain, logs


def test_watcher_writes_brain_and_dedupes(tmp_path):
    w, down, brain, logs = watcher(tmp_path)
    f = down / "report.xlsx"
    make_xlsx(f, SALES)
    old_mtime(f)
    fresh = down / "downloading.xlsx"
    make_xlsx(fresh, SALES)  # 방금 생긴 파일은 다음에
    assert w.check() == 1
    day = dt.datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d")
    folder = brain / day
    md = folder / "바이버__보낸사람모름__report.md"
    assert md.is_file() and (folder / "바이버__보낸사람모름__report.xlsx").is_file()
    text = md.read_text(encoding="utf-8")
    assert "보낸 사람: 보낸사람모름" in text and "| Client A |" in text
    assert "report.xlsx" in (folder / "_요약.md").read_text(encoding="utf-8")
    # 다시 돌려도 같은 파일은 넣지 않는다(새 감시자 = 도우미 다시 켬)
    w2, *_ = watcher(tmp_path)
    assert w2.check() == 0
    # 내용이 바뀌면(크기·시각) 새 파일로 본다
    make_xlsx(f, SALES + [["Client C", 1, 10, None]])
    old_mtime(f, 5)
    assert w2.check() == 1
    assert (folder / "바이버__보낸사람모름__report (2).md").is_file()
    assert (tmp_path / "events.jsonl").read_text(encoding="utf-8").count("viber_file") == 2


def test_summary_groups_by_sender(tmp_path):
    ts = int((dt.datetime.now() - dt.timedelta(hours=1)).timestamp() * 1000)
    db = tmp_path / "viber.db"
    w, down, brain, _ = watcher(tmp_path, db)
    synthetic_viber_db(db, str(down / "a.xlsx"), ts)
    make_xlsx(down / "a.xlsx", SALES)
    make_xlsx(down / "a (1).xlsx", [["Client", "Visits"], ["X", 4]])
    bad = down / "secret.pdf"
    bad.write_bytes(b"broken")
    for p in down.iterdir():
        old_mtime(p)
    assert w.check() == 3
    day = dt.datetime.fromtimestamp(ts / 1000).strftime("%Y-%m-%d")
    folder = brain / day if (brain / day).is_dir() else None
    assert folder
    summary = (folder / "_요약.md").read_text(encoding="utf-8")
    assert "## Staff One (파일 2개)" in summary
    assert "Visits 5, Amount 3,500.50" in summary
    assert "같은 이름 열 합계**: Visits 9, Amount 3,500.50" in summary
    assert "숫자 열(더하지 않음): Phone" in summary
    assert (folder / "MARKETING UPDATE__Staff One__a.md").is_file()
    unread = list(brain.rglob("*secret.md"))
    assert unread and "파일을 열 수 없어요:" in unread[0].read_text(encoding="utf-8")


def test_chat_filter_only_skips_known_other_chats(tmp_path):
    ts = int((dt.datetime.now() - dt.timedelta(hours=1)).timestamp() * 1000)
    db = tmp_path / "viber.db"
    w, down, brain, _ = watcher(tmp_path, db)
    synthetic_viber_db(db, str(down / "a.xlsx"), ts)
    w.chats = {"other room"}
    make_xlsx(down / "a.xlsx", SALES)
    make_xlsx(down / "unknown.xlsx", SALES)
    for p in down.iterdir():
        old_mtime(p)
    assert w.check() == 1
    assert not list(brain.rglob("*__a.md")) and list(brain.rglob("*unknown.md"))


def test_missing_folders_warn_once(tmp_path):
    logs = []
    w = vf.ViberFilesWatcher(logs.append, tmp_path / "s.json", tmp_path / "nope", tmp_path / "raw" / "첨부", days=1)
    assert w.check() == 0 and w.check() == 0
    assert len(logs) == 1


def test_docs_dir_only_takes_files_known_to_viber(tmp_path):
    # 2026-12-08 - 바이버 문서는 Downloads 에 저장된다(설정). 다른 다운로드는 넣지 않는다.
    ts = int(dt.datetime(2026, 12, 7, 9, 30).timestamp() * 1000)
    docs = tmp_path / "Downloads"
    docs.mkdir()
    db = tmp_path / "viber.db"
    synthetic_viber_db(db, str(docs / "report.xlsx"), ts)
    down, brain = tmp_path / "ViberDownloads", tmp_path / "raw" / "바이버" / "첨부"
    down.mkdir()
    brain.parent.mkdir(parents=True)
    w = vf.ViberFilesWatcher(lambda m: None, tmp_path / "s.json", down, brain, db_path=db, days=30, docs_dir=docs)
    for name in ("report.xlsx", "bank_statement.xlsx"):
        make_xlsx(docs / name, SALES)
        old_mtime(docs / name)
    assert w.check() == 1
    day = "2026-12-07"
    assert (brain / day / "MARKETING UPDATE__Staff One__report.xlsx").is_file()
    assert not list(brain.rglob("bank_statement*"))
    assert w.check() == 0  # 바이버 파일이 아닌 것은 다시 보지도 않는다
