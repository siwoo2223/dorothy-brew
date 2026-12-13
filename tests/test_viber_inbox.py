from receivables.kakao_inbox import ChatRow
from receivables.viber_inbox import _junk_room, _lost_colon_time, fix_rows


def test_lost_colon_time():
    assert _lost_colon_time(520) == "5:20"
    assert _lost_colon_time(905) == "9:05"
    assert _lost_colon_time(99) == ""      # 두 자리는 진짜 안 읽은 수
    assert _lost_colon_time(575) == ""     # 75분은 없음
    assert _lost_colon_time(1205) == ""    # 네 자리는 BADGE 로 안 들어옴


def test_junk_room():
    assert _junk_room("十")
    assert _junk_room("+")
    assert _junk_room("")
    assert not _junk_room("A")
    assert not _junk_room("김")
    assert not _junk_room("MARKETING")


def test_fix_rows_time_back_from_unread_and_members():
    rows = [
        ChatRow(room="MARKETING", preview="report", unread=520),
        ChatRow(room="CEBU", preview="ok", members=742),
        ChatRow(room="Jen", preview="hi", time_label="Yesterday", unread=3),
    ]
    out = fix_rows(rows)
    assert (out[0].time_label, out[0].unread) == ("5:20", 0)
    assert (out[1].time_label, out[1].members) == ("7:42", 0)
    assert (out[2].time_label, out[2].unread) == ("Yesterday", 3)


def test_fix_rows_keeps_big_unread_when_time_known():
    out = fix_rows([ChatRow(room="A grp", time_label="10:01 AM", unread=150)])
    assert out[0].unread == 150


def test_fix_rows_drops_junk_and_duplicates():
    rows = [ChatRow(room="十"), ChatRow(room="KF Manila", preview="a"), ChatRow(room="KF Manila", preview="b")]
    out = fix_rows(rows)
    assert [r.room for r in out] == ["KF Manila"]
    assert out[0].preview == "a"
