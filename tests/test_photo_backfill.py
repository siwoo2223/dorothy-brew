"""지난 KF 고객방 사진 → 요청·송장 장부(receivables/photo_backfill.py)."""
import datetime as dt

from receivables import photo_backfill as pb

DAY = """## KF - 밀크스파 (앙헬레스)

```
[밀크스파 사장] [오후 3:12] 사진
[밀크스파 사장] [오후 3:13] 송장 보냈어요
```

## KF - 한우촌 (앙헬레스)

```
[빅초이] [오후 3:12] 사진 2장
[빅초이] [오후 4:40] 사진
```

## 김철수

```
[김철수] [오후 5:00] 사진
```

## KF - 다래정

```
[다래정] [오후 6:00] 사진
```
"""


def test_photo_minutes_kf_only():
    m = pb.photo_minutes(DAY, dt.date(2026, 12, 10))
    assert m["2026-12-10 15:12"] == {"KF - 밀크스파 (앙헬레스)", "KF - 한우촌 (앙헬레스)"}
    assert m["2026-12-10 16:40"] == {"KF - 한우촌 (앙헬레스)"}
    assert "2026-12-10 17:00" not in m  # KF 아닌 방


def test_match_room_only_when_one():
    m = pb.photo_minutes(DAY, dt.date(2026, 12, 10))
    assert pb.match_room("2026-12-10 15:12:30", m) is None  # 두 방 - 애매
    assert pb.match_room("2026-12-10 16:41:05", m) == "KF - 한우촌 (앙헬레스)"  # 1분 차이
    assert pb.match_room("2026-12-10 18:00:10", m) == "KF - 다래정"
    assert pb.match_room("2026-12-10 19:00:00", m) is None


def test_backfill_todo(tmp_path):
    talk = tmp_path / "카카오톡" / "_대화"
    files = tmp_path / "카카오톡" / "_파일" / "2026-12-11"
    talk.mkdir(parents=True)
    files.mkdir(parents=True)
    (talk / "2026-12-10.md").write_text(DAY, encoding="utf-8")
    for name in ["KakaoTalk_20261210_164100123.jpg", "KakaoTalk_20261210_151200000.png",
                 "KakaoTalk_20261210_180000000.jpg", "메모.txt", "KakaoTalk_20261001_180000000.jpg"]:
        (files / name).write_bytes(b"x")
    todo = pb.backfill_todo(tmp_path, set(), dt.date(2026, 12, 16))
    assert [(r, p.name) for r, p in todo] == [("KF - 다래정", "KakaoTalk_20261210_180000000.jpg"),
                                              ("KF - 한우촌 (앙헬레스)", "KakaoTalk_20261210_164100123.jpg")]
    done = {"KakaoTalk_20261210_180000000"}
    assert len(pb.backfill_todo(tmp_path, done, dt.date(2026, 12, 16))) == 1


def test_backfill_stats(tmp_path):
    files = tmp_path / "카카오톡" / "_파일" / "2026-12-15"
    files.mkdir(parents=True)
    (files / "KakaoTalk_20261214_190034816.jpg").write_bytes(b"x")
    (files / "KakaoTalk_20261212_120515123.jpg").write_bytes(b"x")
    talk = tmp_path / "카카오톡" / "_대화"
    talk.mkdir(parents=True)
    (talk / "2026-12-14.md").write_text("## KF - HARRY\n\n```\n[HARRY] [오후 7:00] 사진\n```\n", encoding="utf-8")
    stats = {}
    todo = pb.backfill_todo(tmp_path, set(), dt.date(2026, 12, 16), stats=stats)
    assert len(todo) == 1
    assert stats["12-14"]["읽을것"] == 1 and stats["12-12"]["대화파일없음"] == 1
    s = pb.summarize(stats, tmp_path)
    assert s.startswith("12-14 사진1") and "12-12 사진1 대화파일없음1" in s
