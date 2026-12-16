"""고객방 사진 송장 읽기(receivables/customer_photos.py) 순수 부분."""
import os
import time
from pathlib import Path

from receivables import customer_photos as cp
from receivables.kakao_inbox import ChatRow


def test_photo_preview():
    for t in ["사진", "사진 3장", "[사진]", "Photo", "photos", "이미지", "Sent a photo"]:
        assert cp.is_photo_preview(t), t
    for t in ["사진 보내 주세요", "송장 사진은 내일요", "6891 2345 6789", "", "동영상"]:
        assert not cp.is_photo_preview(t), t


def test_want_room():
    skip = cp.parse_skip("KF - ABC 거래처;  ")
    assert cp.want_room("KF - 다래정", 2, skip) and cp.want_room("KF-보리마카티", 2, skip)
    assert not cp.want_room("송장방", 5, skip)
    assert not cp.want_room("한국 송장방", 5, skip)
    assert not cp.want_room("MANILA OFFICE", 9, skip)
    assert not cp.want_room("manila office", 9, skip)
    assert not cp.want_room("KF - KINGS FOOD", 3, skip)
    assert not cp.want_room("KF - ABC 거래처", 2, skip)
    assert not cp.want_room("[바이버] Juan", 0, skip)
    assert not cp.want_room("필리핀 교민 장터", 650, skip)
    assert cp.want_room("KF - 하나식품", 3, skip)
    assert not cp.want_room("김철수", 2, skip)  # 이름에 KF 없음
    assert not cp.want_room("KF x Bigblue", 2, skip) and not cp.want_room("KF 손팀장", 2, skip)
    assert not cp.want_room("Jacob KIM, KF 손팀장, KF 마진석부장", 9, skip)


def test_queue(tmp_path):
    now = [1000.0]
    q = cp.RoomQueue(tmp_path / "q.json", clock=lambda: now[0])
    rows = [ChatRow(room="KF - 다래정", preview="사진 2장"), ChatRow(room="KF - 다래정", preview="사진"),
            ChatRow(room="송장방", preview="사진"), ChatRow(room="KF - 조선치킨", preview="주소 바꿔 주세요"),
            ChatRow(room="KF - 하나", preview="Photo")]
    assert cp.note_rows(q, rows, cp.parse_skip(None)) == 3
    assert q.take(5) == ["KF - 다래정", "KF - 하나"]
    q.done("KF - 다래정")
    q.save()
    assert q.take(5) == ["KF - 하나"]
    assert q.recent_rooms() == ["KF - 다래정"]
    q2 = cp.RoomQueue(tmp_path / "q.json", clock=lambda: now[0])  # 저장 → 다시 읽기
    assert q2.take(5) == ["KF - 하나"]
    now[0] += cp.QUEUE_HOURS * 3600 + 1
    assert q.take(5) == []  # 하루 넘게 못 받은 방은 버림
    now[0] += cp.KEEP_DAYS * 86400
    assert q.recent_rooms() == []


def test_prune_local(tmp_path):
    old = tmp_path / "방" / "a.jpg"
    new = tmp_path / "방" / "b.jpg"
    old.parent.mkdir()
    old.write_bytes(b"x")
    new.write_bytes(b"y")
    t = time.time()
    os.utime(old, (t - 4 * 86400, t - 4 * 86400))
    assert cp.prune_local(tmp_path, t) == 1
    assert not old.exists() and new.exists()
    assert cp.prune_local(tmp_path / "없음", t) == 0


def test_inbox_on_new_called(tmp_path):
    from receivables.kakao_inbox import InboxWatcher

    class Api:
        def __init__(self):
            self.items = []

        def inbox(self, items):
            self.items += items

        def inbox_ping(self, source):
            return True

    seen = []
    rows = [[ChatRow(room="방A", preview="안녕", time_label="오전 9:00")],
            [ChatRow(room="방A", preview="사진", time_label="오전 9:05", unread=1)]]
    w = InboxWatcher(Api(), lambda m: None, tmp_path / "s.json", None, reader=lambda busy, log: rows.pop(0),
                     on_new=lambda new: seen.extend(r.room for r in new))
    w.check(False)  # 첫 번은 기준 잡기
    w.check(False)
    assert seen == ["방A"]


def test_accept_only_tracking(tmp_path):
    """고객방 사진은 송장번호가 나온 것만 보낸다(물건·주문표 사진은 안 보냄)."""
    from receivables import songjang_ocr as so

    acc = lambda f, _t: bool(f.get("tracking_nos"))  # noqa: E731 - customer_photos.make 와 같은 규칙
    assert acc({"tracking_nos": ["689123456789"]}, "")
    assert not acc({"tracking_nos": [], "courier": "CJ대한통운"}, "보내는 분")
    o = so.SongjangOcr(None, lambda m: None, lambda: 999, state_path=tmp_path / "s.json", raw_dir=tmp_path, rooms=["x"], accept=acc)
    assert o.accept is acc and o.label == "송장방 사진"
