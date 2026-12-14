import datetime as dt
import json
import os
from pathlib import Path

import pytest

from receivables import room_photo as rp
from receivables import songjang_ocr as so

LABEL = """CJ대한통운
운송장번호 6123-4567-8901
보내는분 (주)한국식품 010-1234-5678
경기도 김포시 대곶면 대곶로 123 KF넹동 - tpl
받는분 KF로지스틱스 031-987-6543
사업자 123-45-67890 2026-12-15 10:40"""


# ───────────── 송장번호 ─────────────
def test_tracking_numbers_basic_and_noise():
    assert so.extract_tracking_numbers(LABEL) == ["612345678901"]
    assert so.extract_tracking_numbers("6O12 3456 7890") == ["601234567890"]  # O → 0, 4-4-4 띄어쓰기
    assert so.extract_tracking_numbers("우체국 600123-1234567") == ["6001231234567"]
    assert so.extract_tracking_numbers("로젠 321-1234-5678") == ["32112345678"]
    assert so.extract_tracking_numbers("한진 512345678901") == ["512345678901"]


def test_tracking_numbers_skip_phones_dates_bizno():
    for t in ["010-1234-5678", "tel 010 1234 5678", "+82 10 1234 5678", "02-123-4567", "031-987-6543",
              "0505-123-4567", "1588-1234", "123-45-67890", "20261215104012", "202612151040", "2026-12-15",
              "우편번호 10123", "0000000000000", "abc1234567890"]:
        assert so.extract_tracking_numbers(t) == [], t


def test_tracking_numbers_keyword_first_and_split_glued():
    text = "주문 7123456789012\n운송장 5123-4567-8901"
    assert so.extract_tracking_numbers(text) == ["512345678901", "7123456789012"]
    # 띄어 쓴 뒤 짧은 숫자(수량 등)가 붙어도 따로 본다
    assert so.extract_tracking_numbers("1234567890 12") == ["1234567890"]
    # 붙어 읽힌 두 번호, 4덩어리, 앞에 전화번호가 붙은 경우
    assert so.extract_tracking_numbers("6123-4567-8901 5123-4567-8901") == ["612345678901", "512345678901"]
    assert so.extract_tracking_numbers("6123 4567 8901 2345") == ["612345678901"]
    assert so.extract_tracking_numbers("010 1234 5678 6123 4567 8901") == ["612345678901"]
    assert so.extract_tracking_numbers("02 123 4567 5123 4567 8901") == ["512345678901"]


# ───────────── 택배사·보내는 분·라벨 코드 ─────────────
def test_courier():
    assert so.find_courier(LABEL) == "CJ대한통운"
    assert so.find_courier("롯데택배 LOTTE GLOBAL") == "롯데택배"
    assert so.find_courier("우체국 택배 ePOST") == "우체국택배"
    assert so.find_courier("iLOGEN 로젠택배") == "로젠택배"
    assert so.find_courier("경동택배 영업소") == "경동택배"
    assert so.find_courier("배송 메모 없음") is None


def test_sender_never_keeps_phone():
    assert so.find_sender(LABEL) == "(주)한국식품"
    assert so.find_sender("보내는 분\n홍길동 010-****-1234\n받는 분 KF") == "홍길동"
    assert so.find_sender("발송인: 맛있는농장 / 경기도 이천시 123") == "맛있는농장"
    assert so.find_sender("보내는분 맛있는농장 010•0000•0000") == "맛있는농장"  # OCR 이 '-' 를 '•' 로
    assert so.find_sender("보내는 분: 홍길동 01O 1234 5678") == "홍길동"
    assert so.find_sender("From ABC Foods +82 10 1234 5678") == "ABC Foods"
    assert so.find_sender("보내는분 경기도 이천시 부발읍 12") is None  # 주소는 이름이 아님
    assert so.find_sender("받는분 KF로지스틱스") is None


@pytest.mark.parametrize("text,want", [
    ("김포시 대곶로 123 KF냉동 - TPL", "KF냉동-TPL"),
    ("KF 드라이/ABC", "KF드라이-ABC"),
    ("KF항공-xyz", "KF항공-XYZ"),
    ("KF넹동-tpl", "KF냉동-TPL"),
    ("KF냉둥 TPL", "KF냉동-TPL"),
    ("K F 냉장 _ A12", "KF냉장-A12"),
    ("kf 드라이 TPL", "KF드라이-TPL"),
    ("KF항공-홍길동", "KF항공-홍길동"),
    ("KF냉동 김포시", "KF냉동"),  # 띄어쓰기 뒤 한글은 코드로 보지 않음
    ("KF 한국지사", None),
    ("KFC 치킨", None),
    ("", None),
])
def test_label_code(text, want):
    assert so.find_label_code(text) == want


def test_parse_and_looks_like_label():
    f = so.parse_label(LABEL)
    assert f == {"tracking_nos": ["612345678901"], "courier": "CJ대한통운", "supplier": "(주)한국식품",
                 "label_code": "KF냉동-TPL"}
    assert so.looks_like_label(f, LABEL)
    box_count = "허닭 박스 수량 이상 없습니다"
    assert not so.looks_like_label(so.parse_label(box_count), box_count)


# ───────────── 방향 고르기(가짜 OCR) ─────────────
def test_read_best_picks_most_tracking_hits():
    texts = {0: "ㅁㅁ 글자 깨짐", 90: "운송장 6123-4567-8901", 270: "운송장 6123-4567-8901 5123-4567-8901", 180: "xx"}
    calls = []

    def ocr(a):
        calls.append(a)
        return texts[a]
    r = so.read_best("img", ocr, rotate=lambda img, a: a)
    assert r.angle == 270 and len(r.fields["tracking_nos"]) == 2
    assert calls == [0, 90, 270, 180]  # 충분하지 않으면 네 방향 다 본다


def test_read_best_stops_early_when_good_enough():
    calls = []

    def ocr(a):
        calls.append(a)
        return LABEL if a == 90 else ""
    r = so.read_best("img", ocr, rotate=lambda img, a: a)
    assert r.angle == 90 and r.tried == [0, 90] and calls == [0, 90]


def test_read_best_tie_breaks_on_label_then_text():
    texts = {0: "6123-4567-8901", 90: "6123-4567-8901 KF냉동-TPL", 270: "", 180: ""}
    r = so.read_best("img", lambda a: texts[a], rotate=lambda img, a: a)
    assert r.angle == 90


def test_read_best_stop_hook():
    class Stop(Exception):
        pass

    def stop():
        raise Stop()
    with pytest.raises(Stop):
        so.read_best("img", lambda a: "", rotate=lambda img, a: a, stop=stop)


# ───────────── 사진 시각·보낼 값 ─────────────
def test_photo_time_and_build_item(tmp_path: Path):
    p = tmp_path / "KakaoTalk_20261215_104012345.jpg"
    assert so.photo_time(p) == "2026-12-15 10:40:12"
    assert so.photo_time(tmp_path / "x.jpg") is None
    reading = so.Reading(90, LABEL + "\n" + "가" * 2000, so.parse_label(LABEL))
    item = so.build_item("송장방", p, reading, "2026-12-15 10:45:00")
    assert item["room"] == "송장방" and item["id"] == "KakaoTalk_20261215_104012345"
    assert item["sent_at"] == "2026-12-15 10:40:12" and item["seen_at"] == "2026-12-15 10:45:00"
    assert item["tracking_nos"] == ["612345678901"] and item["courier"] == "CJ대한통운"
    assert item["supplier"] == "(주)한국식품" and item["label_code"] == "KF냉동-TPL" and item["angle"] == 90
    assert len(item["ocr_text"]) == so.TEXT_MAX and "sender" not in item
    assert "010" not in item["supplier"]
    json.dumps(item, ensure_ascii=False)  # 그대로 JSON 으로 보낼 수 있음


# ───────────── 실행(가짜 OCR·가짜 사이트) ─────────────
class FakeAPI:
    def __init__(self, fail=False):
        self.sent: list[list[dict]] = []
        self.fail = fail

    def inbox_photos(self, items):
        if self.fail:
            raise RuntimeError("사이트 오류 400: UNKNOWN_ACTION")
        self.sent.append(list(items))
        return {"ok": True, "saved": len(items)}


def _setup(tmp_path: Path, names: list[str], content: dict | None = None):
    raw = tmp_path / "raw"
    folder = rp.dest_for(raw, "송장방")
    folder.mkdir(parents=True)
    for n in names:
        (folder / n).write_bytes((content or {}).get(n, n.encode()))
    return raw, folder


def _ocr_by_name(texts: dict):
    calls = []

    def reader(path, stop=None):
        calls.append(path.name)
        t = texts.get(path.name, "")
        return so.Reading(0, t, so.parse_label(t))
    return reader, calls


NOW = dt.datetime(2026, 12, 15, 12, 0)


def ticking():
    """부를 때마다 1000초씩 가는 시계(매번 maybe_run 이 할 때가 됨)."""
    t = [0.0]

    def clock():
        t[0] += 1000
        return t[0]
    return clock


def _ocr(tmp_path, api, reader, raw, idle=lambda: 999):
    logs = []
    w = so.SongjangOcr(api, logs.append, idle, raw_dir=raw, rooms=["송장방"], state_path=tmp_path / "s.json",
                       reader=reader, probe=lambda: None, now=lambda: NOW, clock=ticking())
    return w, logs


def test_run_reads_new_sends_labels_and_dedupes(tmp_path: Path):
    a, b, c = "KakaoTalk_20261215_101000001.jpg", "KakaoTalk_20261215_102000001.jpg", "KakaoTalk_20261215_103000001.jpg"
    old = "KakaoTalk_20261201_090000001.jpg"  # MAX_AGE_DAYS 보다 오래됨
    raw, folder = _setup(tmp_path, [a, b, c, old], {c: a.encode()})  # c 는 a 와 내용이 같은 사진
    reader, calls = _ocr_by_name({a: LABEL, c: LABEL, b: "박스 수량 이상 없습니다"})
    api = FakeAPI()
    w, logs = _ocr(tmp_path, api, reader, raw)
    assert w.maybe_run() == 2
    assert calls == [c, b]  # 새것부터, 한 번에 3장까지, 오래된 사진은 안 읽음
    assert len(api.sent) == 1 and [x["id"] for x in api.sent[0]] == [Path(c).stem]  # 라벨만 보냄
    assert w.maybe_run() == 0  # a 는 c 와 내용이 같아 읽지 않음
    assert calls == [c, b] and len(api.sent) == 1
    # 기록에는 개수만(이름·전화·송장번호 없음)
    joined = "\n".join(logs)
    assert "한국식품" not in joined and "010" not in joined and "612345678901" not in joined
    # 상태가 파일로 남아 다시 켜도 다시 읽지 않는다
    w2, _ = _ocr(tmp_path, api, reader, raw)
    assert w2.maybe_run() == 0


def test_run_caps_per_pass_and_waits_when_busy(tmp_path: Path):
    names = [f"KakaoTalk_20261215_10{i}000001.jpg" for i in range(5)]
    raw, _ = _setup(tmp_path, names)
    reader, calls = _ocr_by_name({})
    w, _ = _ocr(tmp_path, FakeAPI(), reader, raw, idle=lambda: 5)  # 사람이 PC 를 쓰는 중
    assert w.maybe_run() == 0 and calls == []
    w, _ = _ocr(tmp_path, FakeAPI(), reader, raw)
    assert w.maybe_run() == so.MAX_PER_PASS


def test_user_returns_mid_photo_keeps_it_for_later(tmp_path: Path):
    raw, _ = _setup(tmp_path, ["KakaoTalk_20261215_101000001.jpg"])

    def reader(path, stop=None):
        raise so.Busy()
    w, _ = _ocr(tmp_path, FakeAPI(), reader, raw)
    assert w.maybe_run() == 0 and not w.state.done


def test_outbox_kept_until_site_accepts(tmp_path: Path):
    a = "KakaoTalk_20261215_101000001.jpg"
    raw, _ = _setup(tmp_path, [a])
    reader, _ = _ocr_by_name({a: LABEL})
    bad = FakeAPI(fail=True)
    w, logs = _ocr(tmp_path, bad, reader, raw)
    w.maybe_run()
    assert len(w.state.outbox) == 1 and any("올리지 못했습니다" in x for x in logs)
    w.api = good = FakeAPI()
    w.maybe_run()
    assert w.state.outbox == [] and len(good.sent) == 1


def test_ocr_unavailable_is_graceful(tmp_path: Path):
    raw, _ = _setup(tmp_path, ["KakaoTalk_20261215_101000001.jpg"])
    logs = []

    def probe():
        raise ImportError("DLL load failed while importing _winrt")
    w = so.SongjangOcr(FakeAPI(), logs.append, lambda: 999, raw_dir=raw, rooms=["송장방"], state_path=tmp_path / "s.json",
                       reader=lambda p, stop=None: pytest.fail("읽으면 안 됨"), probe=probe, now=lambda: NOW,
                       clock=ticking())
    assert w.maybe_run() == 0 and not w.state.done
    assert any("글자 인식을 쓸 수 없어" in x for x in logs)


def test_broken_photo_skipped_after_two_tries(tmp_path: Path):
    raw, _ = _setup(tmp_path, ["KakaoTalk_20261215_101000001.jpg"])

    def reader(path, stop=None):
        raise ValueError("cannot identify image")
    w, _ = _ocr(tmp_path, FakeAPI(), reader, raw)
    w.maybe_run()
    assert not w.state.done
    w.next_at = 0
    w.maybe_run()
    assert list(w.state.done.values()) == ["KakaoTalk_20261215_101000001"]


def test_photo_watcher_defaults_and_env(monkeypatch, tmp_path: Path):
    for k in ("ROOMS", "DAYS", "HOURS"):
        monkeypatch.delenv(f"{so.ENV}_{k}", raising=False)
    monkeypatch.delenv("KF_ROOM_PHOTO_ROOMS", raising=False)
    w = so.make_photo_watcher(print, lambda: 999, lambda: 0, state_path=tmp_path / "p.json")
    assert w.rooms == ["송장방"] and w.every == so.PHOTO_EVERY and w.first_max == so.PHOTO_FIRST_MAX
    assert w.due(dt.datetime(2026, 12, 16, 15)) and not w.due(dt.datetime(2026, 12, 16, 22))  # 매일 07-21시
    monkeypatch.setenv(f"{so.ENV}_ROOMS", "")
    assert so.make_photo_watcher(print, lambda: 999, lambda: 0, state_path=tmp_path / "p.json").rooms == []  # 끔
    # 기존 방 사진 받기는 그대로
    old = rp.RoomPhotoWatcher(print, lambda: 999, lambda: 0, state_path=tmp_path / "r.json")
    assert old.rooms == ["KF - KINGS FOOD"] and old.every == rp.EVERY and old.first_max == rp.FIRST_MAX


def test_site_api_inbox_photos_payload():
    from receivables.site_agent import SiteAPI

    class Resp:
        status_code = 200
        text = '{"ok":true,"saved":1}'

        def json(self):
            return {"ok": True, "saved": 1}

    class Session:
        def __init__(self):
            self.calls = []

        def request(self, method, url, headers=None, timeout=None, **kw):
            self.calls.append((method, url, headers, kw))
            return Resp()
    s = Session()
    api = SiteAPI("https://example.com", "a" * 32, session=s)
    item = so.build_item("송장방", Path("KakaoTalk_20261215_104012345.jpg"), so.Reading(0, LABEL, so.parse_label(LABEL)),
                         "2026-12-15 10:45:00")
    assert api.inbox_photos([item] * 25) == {"ok": True, "saved": 1}
    method, url, headers, kw = s.calls[0]
    assert method == "POST" and url.endswith("/backend/api/kakao_agent.php") and headers["X-KF-Token"] == "a" * 32
    body = kw["json"]
    assert body["action"] == "inbox_photos" and len(body["items"]) == 20
    assert set(body["items"][0]) == {"room", "id", "seen_at", "sent_at", "ocr_text", "tracking_nos", "courier",
                                     "supplier", "label_code", "angle"}
    assert api.inbox_photos([]) == {} and len(s.calls) == 1


@pytest.mark.skipif(os.name != "nt", reason="Windows 글자 인식")
def test_windows_ocr_on_synthetic_rotated_label(tmp_path: Path):
    """진짜 Windows OCR 로 옆으로 찍힌 가짜 라벨을 읽는다(한국어 OCR 이 없는 PC 면 건너뜀)."""
    try:
        so.ocr_probe()
        from PIL import Image, ImageDraw, ImageFont
        font = ImageFont.truetype(r"C:/Windows/Fonts/malgun.ttf", 36)
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"OCR 없음: {exc}")
    im = Image.new("RGB", (1300, 500), "white")
    d = ImageDraw.Draw(im)
    for i, line in enumerate(["CJ대한통운", "운송장번호 6123-4567-8901", "보내는분 맛있는농장", "김포시 대곶로 1 KF냉동 - TPL"]):
        d.text((60, 40 + i * 100), line, font=font, fill="black")
    path = tmp_path / "KakaoTalk_20261215_101000001.jpg"
    im.rotate(90, expand=True).save(path)
    r = so.read_photo(path)
    assert r.angle == 270
    assert r.fields["tracking_nos"] == ["612345678901"] and r.fields["label_code"] == "KF냉동-TPL"
