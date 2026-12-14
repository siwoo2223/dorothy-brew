import datetime as dt
from pathlib import Path

from receivables import room_photo as rp


def test_parse_rooms_default_and_list():
    assert rp.parse_rooms(None) == ["KF - KINGS FOOD"]
    assert rp.parse_rooms("") == []
    assert rp.parse_rooms("KF - KINGS FOOD; 서울우유-김포대리점 ;") == ["KF - KINGS FOOD", "서울우유-김포대리점"]


def test_parse_days():
    assert rp.parse_days(None) == {0}
    assert rp.parse_days("월목") == {0, 3}
    assert rp.parse_days("매일") == set(range(7))
    assert rp.parse_days("xx") == {0}


def test_in_hours():
    mon = dt.datetime(2026, 12, 14, 9, 30)
    assert rp.in_hours(mon, None)
    assert rp.in_hours(mon.replace(hour=8, minute=0), None)
    assert not rp.in_hours(mon.replace(hour=7, minute=59), None)
    assert not rp.in_hours(mon.replace(hour=11, minute=0), None)  # 11시 정각부터는 안 봄
    assert rp.in_hours(mon.replace(hour=15), "07:00-20:00")
    assert not rp.in_hours(mon.replace(hour=12), "bad")


def test_dest_for_and_move(tmp_path: Path):
    d = rp.dest_for(tmp_path, "KF - KINGS FOOD")
    assert d == tmp_path / "카카오톡" / "_방사진" / "KF - KINGS FOOD"
    src = tmp_path / "dl"
    src.mkdir()
    a = src / "KakaoTalk_20261214_091500123.png"
    a.write_bytes(b"x" * 10)
    b = src / "문서.xlsx"
    b.write_bytes(b"y")
    assert rp.move_new([a, b], d, print) == 1
    assert (d / a.name).exists() and not a.exists() and b.exists()
    # 같은 사진을 다시 받으면 받은 사본만 지운다
    a.write_bytes(b"x" * 10)
    assert rp.move_new([a], d, print) == 0
    assert not a.exists()


def test_watcher_due(monkeypatch):
    monkeypatch.delenv("KF_ROOM_PHOTO_ROOMS", raising=False)
    monkeypatch.setenv("KF_ROOM_PHOTO_DAYS", "월")
    w = rp.RoomPhotoWatcher(print, lambda: 999, lambda: 0, state_path=Path("nonexistent_dir_x") / "s.json")
    assert w.due(dt.datetime(2026, 12, 14, 10))
    assert not w.due(dt.datetime(2026, 12, 14, 12))
    assert not w.due(dt.datetime(2026, 12, 15, 10))
