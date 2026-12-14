"""포워더 인보이스(receivables/forwarder_invoice.py) 순수 함수·흐름 테스트. 번호·금액·이름은 모두 지어낸 값."""
import datetime as dt
import os
from pathlib import Path

import pytest

from receivables import forwarder_invoice as fi

MARKS = ["TEST FORWARDER", "시험포워더"]

# 실제 인보이스 PDF 에서 글자를 뽑았을 때의 줄 순서를 그대로 흉내 낸 것(값은 가짜)
SAMPLE = """INVOICE
TEST FORWARDER CO.,LTD
1, Test-ro, Test-si, Republic of Korea
거래처 : 시험 주식회사
B/L NO : KR00012345
INVOICE NO : KR00012345-02
출력일자
MRN
MSN/HSN :
:
: 2026-11-20
0000 / 0000
Page : Page 1 of 1
11,354.230
65.000
341 GTS
운임내역 CURR 단가 외화금액 환율 원화금액 부가세
VESSEL/VOY 
P.O.D.    
M.B/L NO
ONBOARD/ARRIVAL
PKG'S   
TEST SHIP / 2608S
MANILA, PHILIPPINES
KGS
CBM
KR00012345
CY/CY
2026-11-21 / 2026-11-24
BUSAN, KOREAP.O.L.
해상운송비 (OCEAN FREIGHT) USD 500.00 500.00 1,433.4000 716,700
터미널핸들링 (THC) KRW 210,000 210,000
1,987,066TOTAL 100,270500.00
KRW  2,087,336: 청구금액시험담당자
예금주 : 시험
"""


def quad(text: str) -> str:
    """글자가 4번씩 겹쳐 나오는 PDF 흉내: 줄마다 공백으로 나뉜 덩어리를 4번 되풀이."""
    out = []
    for ln in text.splitlines():
        if " : " in ln:
            a, b = ln.split(" : ", 1)
            out.append(a * 4 + " : " + b * 4)
        else:
            out.append(ln * 4)
    return "\n".join(out)


def test_parse_list():
    assert fi.parse_list(None, "기나대표방") == ["기나대표방"]
    assert fi.parse_list("", "기나대표방") == []
    assert fi.parse_list(" A ; B;", "x") == ["A", "B"]


def test_parse_sample():
    f = fi.parse_invoice_text(SAMPLE)
    assert f["bl_nos"] == ["KR00012345"]
    assert f["invoice_no"] == "KR00012345-02"
    assert f["invoice_date"] == "2026-11-20"
    assert (f["onboard_date"], f["arrival_date"]) == ("2026-11-21", "2026-11-24")
    assert (f["currency"], f["amount"]) == ("KRW", 2087336.0)
    assert f["vessel"] == "TEST SHIP / 2608S"
    assert f["bill_to"] == "시험 주식회사"


def test_parse_quadrupled_text():
    text = quad(SAMPLE)
    assert fi.repeat_factor(text) == 4
    assert fi.repeat_factor(SAMPLE) == 1
    assert fi.parse_invoice_text(text) == fi.parse_invoice_text(SAMPLE)


def test_dedupe():
    assert fi.dedupe("KR1KR1KR1KR1", 4) == "KR1"
    assert fi.dedupe("2,779,0912,779,0912,779,0912,779,091: 청구", 4) == "2,779,091: 청구"
    assert fi.dedupe("0000 / 0000", 4) == "0000 / 0000"
    assert fi.dedupe("ABAB", 1) == "ABAB"


def test_mbl_differs_and_no_arrival():
    text = SAMPLE.replace("\nKR00012345\nCY/CY", "\nSELA00099900\nCY/CY").replace("2026-11-21 / 2026-11-24", "2026-11-21 / --")
    f = fi.parse_invoice_text(text)
    assert f["bl_nos"] == ["KR00012345", "SELA00099900"]
    assert (f["onboard_date"], f["arrival_date"]) == ("2026-11-21", None)
    assert f["invoice_date"] == "2026-11-20"


def test_bl_formats():
    for bl in ("KR00012345", "SELA00012300", "SELGB0001200"):
        assert fi.parse_invoice_text(f"INVOICE\nB/L NO : {bl}\n")["bl_nos"] == [bl]
    assert fi.parse_invoice_text("B/L NO. SELA-0001 2300")["bl_nos"] == []  # 띄어 쓴 번호는 읽지 않는다(틀리게 맞추지 않게)
    assert fi.parse_invoice_text("BL번호: sela00012300")["bl_nos"] == ["SELA00012300"]
    assert fi.parse_invoice_text("M.B/L NO : KR00012345")["bl_nos"] == []  # 마스터 BL 표시만 있는 줄은 대표 BL 로 쓰지 않는다
    assert fi.parse_invoice_text("B/L NO : INVOICE")["bl_nos"] == []
    assert fi.parse_invoice_text("아무 글자 KR00012345 가 있어도")["bl_nos"] == []  # 표시 없이는 읽지 않는다


def test_other_amount_labels_and_bad_dates():
    f = fi.parse_invoice_text("INVOICE\nB/L NO: KR00012345\nINVOICE NO: A-2026-77\nDate 2026-13-45\nTOTAL AMOUNT DUE USD 1,250.50")
    assert (f["currency"], f["amount"], f["invoice_no"]) == ("USD", 1250.5, "A-2026-77")
    assert f["invoice_date"] is None
    assert fi.parse_invoice_text("B/L NO: KR00012345")["amount"] is None


def test_bl_from_name():
    assert fi.bl_from_name("Invoice_KR00012345.pdf") == "KR00012345"
    assert fi.bl_from_name("Invoice - KR00012345 (R1).pdf") == "KR00012345"
    assert fi.bl_from_name("Inv_sela00012300.pdf") == "SELA00012300"
    assert fi.bl_from_name("INVOICE_SELGB0001200.pdf") == "SELGB0001200"
    assert fi.bl_from_name("시험_M20261026_1_SELA00012300.pdf") is None
    assert fi.bl_from_name("Invoice, Fish cake.xlsx") is None


def test_accept_rules():
    ok = fi.parse_file_text("Invoice_KR00012345.pdf", SAMPLE, "pdf", MARKS)
    assert ok.issuer == "TEST FORWARDER" and ok.invoice_word and ok.source == "pdf"
    assert fi.accept(ok, from_room=False)
    other = fi.parse_file_text("Invoice_KR00012345.pdf", SAMPLE.replace("TEST FORWARDER", "OTHER CO"), "pdf", MARKS)
    assert not fi.accept(other, from_room=False)  # 보낸 곳 표시가 없으면 다른 방 파일일 수 있다
    assert fi.accept(other, from_room=True)  # 그 방 서랍에서 받은 파일이면 받는다
    no_bl = fi.parse_file_text("notice.pdf", "TEST FORWARDER INVOICE 안내", "pdf", MARKS)
    assert not fi.accept(no_bl, from_room=True)
    not_invoice = fi.parse_file_text("BL_draft.pdf", "TEST FORWARDER\nB/L NO : KR00012345", "pdf", MARKS)
    assert not fi.accept(not_invoice, from_room=True)  # 인보이스 글자가 없으면(BL 초안 등) 올리지 않는다
    assert not fi.accept(None, from_room=True)


def test_name_fallback_when_text_unreadable():
    p = fi.parse_file_text("Inv_SELA00012300.pdf", "", "pdf", MARKS)
    assert p.source == "name" and p.fields["bl_nos"] == ["SELA00012300"] and p.fields["amount"] is None
    assert not fi.accept(p, from_room=False) and fi.accept(p, from_room=True)
    # 사진 글자에서 BL 은 못 읽었지만 금액은 읽은 경우: 이름의 BL + 읽은 금액
    p2 = fi.parse_file_text("Invoice_KR00012345.png", "시험포워더 INVOICE\nKRW 1,000: 청구금액", "image", MARKS)
    assert p2.source == "name" and p2.fields["bl_nos"] == ["KR00012345"] and p2.fields["amount"] == 1000.0 and p2.issuer == "시험포워더"


def test_build_item_has_no_text_or_path(tmp_path: Path):
    p = fi.parse_file_text("Invoice_KR00012345.pdf", SAMPLE, "pdf", MARKS)
    item = fi.build_item("기나대표방", tmp_path / "Invoice_KR00012345.pdf", p, "a" * 40, 123, dt.datetime(2026, 12, 1, 10, 0).timestamp())
    assert item["room"] == "기나대표방" and item["file_name"] == "Invoice_KR00012345.pdf" and item["sent_at"] == "2026-12-01 10:00:00"
    assert item["bl_nos"] == ["KR00012345"] and item["amount"] == 2087336.0 and item["issuer"] == "TEST FORWARDER"
    assert set(item) == {"room", "file_name", "file_sha1", "file_size", "source", "issuer", "bill_to", "bl_nos", "invoice_no",
                         "invoice_date", "onboard_date", "arrival_date", "vessel", "currency", "amount", "sent_at"}
    assert "예금주" not in str(item)  # 인보이스 원문(계좌 줄 등)은 값에 넣지 않는다


def _touch(p: Path, data: bytes, age: float, now: float) -> None:
    p.write_bytes(data)
    os.utime(p, (now - age, now - age))


def test_candidates(tmp_path: Path):
    now = 1_800_000_000.0
    _touch(tmp_path / "Invoice_A.pdf", b"x", 100, now)
    _touch(tmp_path / "old.pdf", b"x", 30 * 86400, now)
    _touch(tmp_path / "downloading.pdf", b"x", 5, now)
    _touch(tmp_path / "empty.pdf", b"", 100, now)
    _touch(tmp_path / "list.xlsx", b"x", 200, now)
    _touch(tmp_path / "KakaoTalk_20261201.png", b"x", 100, now)
    _touch(tmp_path / "Invoice_B.jpg", b"x", 50, now)
    _touch(tmp_path / "memo.txt", b"x", 100, now)
    got = [p.name for p, _ in fi.candidates([tmp_path, tmp_path / "none"], {}, now)]
    assert got == ["list.xlsx", "Invoice_A.pdf", "Invoice_B.jpg"]
    photo = tmp_path / "KakaoTalk_20261201.png"
    got = [p.name for p, _ in fi.candidates([tmp_path], {}, now, {str(photo): "기나대표방"})]
    assert "KakaoTalk_20261201.png" in got  # 그 방에서 받은 사진은 읽는다
    seen = {fi.seen_key(p, st): 1 for p, st in fi.candidates([tmp_path], {}, now)}
    assert fi.candidates([tmp_path], seen, now) == []


def test_in_hours():
    d = dt.datetime(2026, 12, 15, 9, 0)
    assert fi.in_hours(d, None) and not fi.in_hours(d.replace(hour=20), None) and not fi.in_hours(d.replace(hour=7), None)
    assert fi.in_hours(d.replace(hour=22), "00:00-23:59") and fi.in_hours(d, "bad")


def test_excel_text(tmp_path: Path):
    openpyxl = pytest.importorskip("openpyxl")
    wb = openpyxl.Workbook()
    ws = wb.active
    for row in (["INVOICE"], ["TEST FORWARDER CO.,LTD"], ["B/L NO", ":", "SELA00012300"], ["INVOICE NO", "SELA00012300-01"],
                ["청구금액", "KRW", 1500000]):
        ws.append(row)
    path = tmp_path / "Invoice_SELA00012300.xlsx"
    wb.save(path)
    p = fi.read_file(path, MARKS)
    assert p.source == "excel" and p.fields["bl_nos"] == ["SELA00012300"] and p.fields["invoice_no"] == "SELA00012300-01"
    assert (p.fields["currency"], p.fields["amount"]) == ("KRW", 1500000.0)
    assert fi.accept(p, from_room=False)


class FakeApi:
    def __init__(self, fail: Exception | None = None, matched: bool = True, drop: bool = False):
        self.fail, self.matched, self.drop, self.calls = fail, matched, drop, []

    def forwarder_invoices(self, items):
        self.calls.append(items)
        if self.fail:
            raise self.fail
        if self.drop:
            return {"ok": True, "saved": 0, "results": []}
        return {"ok": True, "saved": 1, "results": [{"file_sha1": items[0]["file_sha1"], "id": 1, "matched": self.matched,
                                                     "voyages": ["DRY30"] if self.matched else [], "file": "file_b64" in items[0]}]}


def make_watcher(tmp_path: Path, api, monkeypatch, texts: dict[str, str], clock: list[float]):
    monkeypatch.setenv("KF_FWD_INVOICE_MARKS", "TEST FORWARDER")
    monkeypatch.setenv("KF_FWD_INVOICE_ROOMS", "기나대표방")
    monkeypatch.setattr(fi, "pdf_text", lambda p: texts.get(p.name, ""))
    logs: list[str] = []
    w = fi.ForwarderInvoiceWatcher(api, logs.append, state_path=tmp_path / "state.json", folders=[tmp_path / "dl"],
                                   now=lambda: clock[0])
    return w, logs


def test_watcher_reads_sends_once_and_logs_counts_only(tmp_path: Path, monkeypatch):
    clock = [1_800_000_000.0]
    dl = tmp_path / "dl"
    dl.mkdir()
    _touch(dl / "Invoice_KR00012345.pdf", b"%PDF-1.4 fake", 100, clock[0])
    _touch(dl / "other.pdf", b"%PDF-1.4 other", 100, clock[0])
    api = FakeApi()
    w, logs = make_watcher(tmp_path, api, monkeypatch, {"Invoice_KR00012345.pdf": SAMPLE, "other.pdf": "회의 자료"}, clock)
    assert w.check() == 1
    assert len(api.calls) == 1
    sent = api.calls[0][0]
    assert sent["bl_nos"] == ["KR00012345"] and sent["room"] == "기나대표방" and "path" not in sent
    assert sent["file_b64"]  # 원본 파일도 같이
    joined = "\n".join(logs)
    assert "새로 읽음 1개" in joined and "항차 연결 1개" in joined
    assert "KR00012345" not in joined and "2,087,336" not in joined and "2087336" not in joined  # 기록에는 개수만
    assert w.check() == 0 and len(api.calls) == 1  # 같은 파일은 다시 올리지 않는다
    # 같은 내용을 다른 이름으로 다시 받아도(복사본) 올리지 않는다
    _touch(dl / "Invoice_KR00012345 (1).pdf", b"%PDF-1.4 fake", 100, clock[0])
    w2, _ = make_watcher(tmp_path, api, monkeypatch, {"Invoice_KR00012345 (1).pdf": SAMPLE}, clock)
    assert w2.check() == 0 and len(api.calls) == 1


def test_watcher_keeps_items_until_site_accepts(tmp_path: Path, monkeypatch):
    clock = [1_800_000_000.0]
    dl = tmp_path / "dl"
    dl.mkdir()
    _touch(dl / "Invoice_KR00012345.pdf", b"%PDF-1.4 fake", 100, clock[0])
    api = FakeApi(fail=RuntimeError("사이트 오류 400: UNKNOWN_ACTION"))  # 사이트가 아직 옛 버전
    w, logs = make_watcher(tmp_path, api, monkeypatch, {"Invoice_KR00012345.pdf": SAMPLE}, clock)
    assert w.check() == 1 and len(w.state.data["outbox"]) == 1
    assert sum("올리지 못했습니다" in x for x in logs) == 1
    clock[0] += 180
    w.check()
    assert len(api.calls) == 1  # 30분 안에는 다시 두드리지 않는다
    # 도우미를 껐다 켜도 남아 있다
    api.fail = None
    api.matched = False
    w2, logs2 = make_watcher(tmp_path, api, monkeypatch, {}, clock)
    assert len(w2.state.data["outbox"]) == 1
    w2.check()
    assert len(api.calls) == 2 and w2.state.data["outbox"] == []
    assert any("연결 안 됨 1개" in x for x in logs2)
    (dl / "Invoice_KR00012345.pdf").unlink()  # 파일이 구글 드라이브로 옮겨져 없어진 뒤여도 값은 이미 올라갔다


def test_watcher_sends_without_file_when_moved_and_drops_rejected(tmp_path: Path, monkeypatch):
    clock = [1_800_000_000.0]
    dl = tmp_path / "dl"
    dl.mkdir()
    _touch(dl / "Invoice_KR00012345.pdf", b"%PDF-1.4 fake", 100, clock[0])
    api = FakeApi(fail=RuntimeError("down"))
    w, _ = make_watcher(tmp_path, api, monkeypatch, {"Invoice_KR00012345.pdf": SAMPLE}, clock)
    w.check()
    (dl / "Invoice_KR00012345.pdf").unlink()
    api.fail = None
    api.drop = True
    clock[0] += fi.RETRY_AFTER_FAIL + 1
    w.check()
    assert "file_b64" not in api.calls[-1][0]  # 파일이 없으면 값만
    assert w.state.data["outbox"] == [] and w.state.data["sent"] == {}  # 사이트가 버린 줄은 다시 보내지 않는다


def test_watcher_off_when_marks_empty(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("KF_FWD_INVOICE_MARKS", "")
    api = FakeApi()
    w = fi.ForwarderInvoiceWatcher(api, lambda _t: None, state_path=tmp_path / "s.json", folders=[tmp_path])
    assert not w.enabled and w.check() == 0 and api.calls == []


def test_room_file_accepted_without_mark(tmp_path: Path, monkeypatch):
    clock = [1_800_000_000.0]
    dl = tmp_path / "dl"
    dl.mkdir()
    f = dl / "Invoice_SELA00012300.pdf"
    _touch(f, b"%PDF-1.4 scan", 100, clock[0])
    api = FakeApi()
    w, _ = make_watcher(tmp_path, api, monkeypatch, {}, clock)  # 글자를 못 읽는 그림 PDF
    w.state.data["room_files"][str(f)] = "기나대표방"
    assert w.check() == 1
    assert api.calls[0][0]["source"] == "name" and api.calls[0][0]["bl_nos"] == ["SELA00012300"]


def test_site_api_posts_action():
    from receivables.site_agent import SiteAPI

    class Resp:
        status_code = 200
        text = "{}"

        def json(self):
            return {"ok": True, "saved": 1, "results": []}

    class Sess:
        def __init__(self):
            self.sent = []

        def request(self, method, url, headers=None, timeout=None, **kw):
            self.sent.append(kw["json"])
            return Resp()

    s = Sess()
    api = SiteAPI("https://example.test", "k", session=s)
    assert api.forwarder_invoices([]) == {} and s.sent == []
    assert api.forwarder_invoices([{"file_sha1": "a"}])["saved"] == 1
    assert s.sent[0] == {"action": "forwarder_invoice", "items": [{"file_sha1": "a"}]}
