import datetime as dt

from receivables.kakao_inbox import ChatRow
from receivables.night_read import (Guard, NightReader, Stopped, append_room, day_section, merge_pages, past_recent,
                                    recent_label, separator_date, viber_day_lines)

EXPORT = """KF - 우리우리(세부) 님과 카카오톡 대화
저장한 날짜 : 2026-12-06 01:12:04

--------------- 2026년 12월 4일 금요일 ---------------
[우리우리] [오후 12:36] 예전 말
--------------- 2026년 12월 5일 토요일 ---------------
[우리우리] [오후 2:16] 20kg 예약할게요.
입고는 수요일쯤
[KF 양대리] [오후 2:20] 사진
[KF 양대리] [오후 2:21] 네 예약 도와드리겠습니다.
--------------- 2026년 12월 6일 일요일 ---------------
[우리우리] [오전 12:30] 감사합니다
"""


def test_day_section_only_that_day_with_multiline():
    lines = day_section(EXPORT, dt.date(2026, 12, 5))
    assert lines[0] == "[우리우리] [오후 2:16] 20kg 예약할게요."
    assert "입고는 수요일쯤" in lines and "[KF 양대리] [오후 2:20] 사진" in lines
    assert all("예전 말" not in x and "감사합니다" not in x for x in lines)
    assert day_section(EXPORT, dt.date(2026, 12, 1)) == []


def test_recent_label():
    assert recent_label("오후 3:08") and recent_label("어제") and recent_label("3:08 PM") and recent_label("Yesterday")
    assert not recent_label("12월 4일") and not recent_label("2026-12-01") and not recent_label("")


def test_separator_date():
    today = dt.date(2026, 12, 6)
    assert separator_date("Yesterday", today) == dt.date(2026, 12, 5)
    assert separator_date("어제", today) == dt.date(2026, 12, 5)
    assert separator_date("December 4", today) == dt.date(2026, 12, 4)
    assert separator_date("Friday, December 4", today) == dt.date(2026, 12, 4)
    assert separator_date("12월 4일 (금)", today) == dt.date(2026, 12, 4)
    assert separator_date("2026년 12월 4일 금요일", today) == dt.date(2026, 12, 4)
    assert separator_date("Dec 28", today) == dt.date(2025, 12, 28)  # 앞으로 날짜면 작년
    assert separator_date("3:08 PM", today) is None
    assert separator_date("ok po", today) is None


def test_merge_pages_drops_overlap():
    pages = [["a", "b", "c", "d"], ["c", "d", "e", "f"], ["e", "f", "g"]]
    assert merge_pages(pages) == list("abcdefg")
    assert merge_pages([["a", "b"], ["x", "y"]]) == ["a", "b", "x", "y"]


def test_viber_day_lines():
    today = dt.date(2026, 12, 6)
    lines = ["December 4", "old", "Yesterday", "Sir arrived na po  10:42 AM", "ok  10:45 AM", "Today", "new"]
    assert viber_day_lines(lines, dt.date(2026, 12, 5), today) == ["Sir arrived na po  10:42 AM", "ok  10:45 AM"]


def test_past_recent_needs_second_page():
    rows = [ChatRow("고정방", time_label="11월 2일"), ChatRow("A", time_label="오후 3:00"), ChatRow("B", time_label="12월 1일")]
    assert not past_recent(rows, 0)  # 첫 쪽은 한 쪽 더 본다
    assert past_recent(rows, 1)
    assert not past_recent(rows[:2], 1)


def test_append_room_skips_empty(tmp_path):
    append_room(tmp_path, dt.date(2026, 12, 5), "빈 방", [], "카톡")
    assert not (tmp_path / "2026-12-05.md").exists()
    append_room(tmp_path, dt.date(2026, 12, 5), "KF - 우리우리(세부)", ["[a] [오후 1:00] hi"], "카톡")
    text = (tmp_path / "2026-12-05.md").read_text(encoding="utf-8")
    assert text.startswith("# 카톡 대화 전체 2026-12-05") and "## KF - 우리우리(세부)" in text


def test_guard_ignores_own_input_but_stops_on_person():
    ticks = [100]
    g = Guard(lambda: ticks[0])
    ticks[0] = 150  # 도우미가 클릭
    g.mark()
    g.check()
    ticks[0] = 200  # 사람이 마우스를 움직임
    try:
        g.check()
        raise AssertionError("멈춰야 함")
    except Stopped:
        pass


def test_due_window(tmp_path, monkeypatch):
    import receivables.night_read as nr
    monkeypatch.setattr(nr, "STATE_FILE", tmp_path / "s.json")
    monkeypatch.setenv("KF_NIGHT_READ_AT", "01:10")
    now = [dt.datetime(2026, 12, 6, 0, 50)]
    r = NightReader(lambda t: None, now=lambda: now[0])
    r.state = nr.NightState(tmp_path / "s.json")
    assert r.due() is None
    now[0] = dt.datetime(2026, 12, 6, 1, 20)
    assert r.due() == dt.date(2026, 12, 5)
    d = r.state.day(dt.date(2026, 12, 5))
    d["kakao_done"] = d["viber_done"] = True
    assert r.due() is None
    now[0] = dt.datetime(2026, 12, 6, 6, 0)
    assert r.due() is None


# ── 2026-12-10 전체 방 백업 ──
def test_room_members_from_list_line():
    from receivables.kakao_inbox import room_members
    assert room_members("기나글로벌 15") == 15
    assert room_members("필리핀 교민 장터 1203") == 1203
    assert room_members("KF - 우리우리(세부)") == 0
    assert room_members("") == 0


def test_save_full_never_overwrites(tmp_path):
    from receivables.night_read import save_full
    a = save_full(tmp_path, "KF - 우리우리(세부)", "첫 번째", dt.date(2026, 12, 11))
    b = save_full(tmp_path, "KF - 우리우리(세부)", "두 번째", dt.date(2026, 12, 12))
    assert a != b and a.read_text(encoding="utf-8") == "첫 번째" and b.name.endswith("2026-12-12.txt")


def test_default_window_is_midnight_to_six(tmp_path, monkeypatch):
    import receivables.night_read as nr
    monkeypatch.delenv("KF_NIGHT_READ_AT", raising=False)
    monkeypatch.delenv("KF_NIGHT_READ_END", raising=False)
    now = [dt.datetime(2026, 12, 11, 0, 0)]
    r = NightReader(lambda t: None, now=lambda: now[0])
    r.backfill = nr.BackfillState(tmp_path / "b.json")
    assert r.in_window() and r.backfill_due()
    now[0] = dt.datetime(2026, 12, 11, 5, 59)
    assert r.in_window()
    now[0] = dt.datetime(2026, 12, 11, 6, 0)
    assert not r.in_window() and not r.backfill_due()
    now[0] = dt.datetime(2026, 12, 11, 3, 0)
    r.backfill.data["finished"] = True
    assert not r.backfill_due()


def test_is_ad_room():
    from receivables.night_read import is_ad_room
    assert is_ad_room(ChatRow(room="필리핀 교민 장터", members=600))
    assert is_ad_room(ChatRow(room="마닐라 맛집 광고", members=1450))
    assert not is_ad_room(ChatRow(room="기나글로벌", members=15))
    assert not is_ad_room(ChatRow(room="KF - 우리우리(세부)", members=0))
    assert not is_ad_room(ChatRow(room="KF - 우리우리(세부)", members=1500))  # 인원수를 잘못 읽어도 거래처 방은 연다
    assert not is_ad_room(ChatRow(room="필리핀 교민 장터", members=599))


def test_is_folder_row():
    from receivables.kakao_inbox import ChatRow
    from receivables.night_read import is_folder_row
    assert is_folder_row(ChatRow(room="조용한 채팅방", preview="4개의 채팅방"))
    assert is_folder_row(ChatRow(room="조용한 채팅빙", preview="12개의 채팅방"))  # 이름 OCR 이 틀려도
    assert is_folder_row(ChatRow(room="조용한 재팅방", preview=""))  # 낮 OCR 에서 실제로 나온 이름
    assert not is_folder_row(ChatRow(room="KF - KINGS FOOD", preview="네 채팅방 만들었어요"))


def test_wait_loaded_and_find_open_chat(monkeypatch):
    import sys
    import types

    from receivables import night_read
    monkeypatch.setitem(sys.modules, "win32gui", types.SimpleNamespace(IsWindowVisible=lambda h: True))
    seq = [{1: "대화내용을 불러오는 중 입니다.", 2: "KF - KINGS FOOD"}] * 3 + [{2: "KF - KINGS FOOD"}]

    class Drv:
        n = 0

        def _kakao_windows(self):
            w = seq[min(self.n, len(seq) - 1)]
            self.n += 1
            return w
    t = [0.0]
    assert night_read._wait_loaded(Drv(), 20, sleep=lambda s: t.__setitem__(0, t[0] + s), clock=lambda: t[0])
    stuck = type("D", (), {"_kakao_windows": lambda self: {1: "대화내용을 불러오는 중 입니다."}})()
    t[0] = 0.0
    assert not night_read._wait_loaded(stuck, 2, sleep=lambda s: t.__setitem__(0, t[0] + s), clock=lambda: t[0])
    assert night_read._find_open_chat(Drv(), "KF - KINGS FOOD (이름 확인 필요)") == 2
    assert night_read._find_open_chat(Drv(), "없는 방") == 0


# ── 2026-12-14 0개 방이어도 결과 한 줄 남기기 ──
def test_write_status_creates_file_even_with_zero_rooms(tmp_path):
    from receivables.night_read import status_text, write_status
    day = dt.date(2026, 12, 13)
    write_status(tmp_path, day, "바이버", status_text("viber", 0, {"rows": 12}), dt.datetime(2026, 12, 14, 0, 45))
    text = (tmp_path / "2026-12-13.md").read_text(encoding="utf-8")
    assert text.startswith("# 바이버 대화 전체 2026-12-13")
    assert "밤 읽기 결과 (12-14 00:45 PC 시각): 바이버 0개 방 저장 - 목록 12줄을 봤고" in text


def test_write_status_goes_after_rooms(tmp_path):
    from receivables.night_read import status_text, write_status
    day = dt.date(2026, 12, 13)
    append_room(tmp_path, day, "KF21", ["[a] hi"], "바이버")
    write_status(tmp_path, day, "바이버", status_text("viber", 1), dt.datetime(2026, 12, 14, 0, 45))
    text = (tmp_path / "2026-12-13.md").read_text(encoding="utf-8")
    assert text.count("# 바이버 대화 전체") == 1
    assert text.index("## KF21") < text.index("밤 읽기 결과") and "바이버 1개 방 저장" in text


def test_status_text_tells_causes_apart():
    from receivables.night_read import status_text
    assert "시간 글자를 못 읽음" in status_text("viber", 0, {"rows": 10, "no_time": 7})
    assert "그날 날짜 대화가 없음" in status_text("viber", 0, {"rows": 10, "recent": 2})
    assert status_text("kakao", 0) == "카톡 0개 방 저장 - 그날 대화가 있던 방이 없음"


def test_run_writes_status_for_skip_and_error(tmp_path, monkeypatch):
    import receivables.night_read as nr
    raw = tmp_path / "raw"
    raw.mkdir()
    monkeypatch.setenv("KF_BRAIN_RAW_DIR", str(raw))
    monkeypatch.setattr(nr, "STATE_FILE", tmp_path / "s.json")

    def kakao(*a, **k):
        raise RuntimeError("창 없음")

    def viber(*a, **k):
        raise nr.NotOpen("바이버 창을 찾지 못함")

    monkeypatch.setattr(nr, "kakao_read", kakao)
    monkeypatch.setattr(nr, "viber_read", viber)
    r = NightReader(lambda t: None, now=lambda: dt.datetime(2026, 12, 14, 0, 40))
    r.state = nr.NightState(tmp_path / "s.json")
    r.rooms = nr.RoomState(tmp_path / "rooms.json")
    r.run(dt.date(2026, 12, 13), tick=lambda: 0)
    k = (raw / "카카오톡" / "_대화" / "2026-12-13.md").read_text(encoding="utf-8")
    v = (raw / "바이버" / "_대화" / "2026-12-13.md").read_text(encoding="utf-8")
    assert "카톡 실패 - RuntimeError: 창 없음" in k
    assert "바이버 건너뜀 - 바이버 창을 찾지 못함" in v
