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
