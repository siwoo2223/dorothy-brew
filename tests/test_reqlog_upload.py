"""밤 전체 읽기 대화 → 요청·송장 장부 올리기(receivables/reqlog_upload.py)."""
import datetime as dt
import os
import time

from receivables import reqlog_upload as ru

DAY_FILE = """# 카카오톡 대화 전체 2026-12-15

발송 도우미가 새벽에 어제 대화가 있던 방을 열어 모은 대화 전체(방별).

## KF - 밀크스파, 국가대패 (앙헬레스)

```
[밀크스파 사장] [오후 3:12] 항공으로 부탁드립니다
CJ 6891 2345 6789 입니다
[KF 손팀장] [오후 3:20] 네 확인했습니다
```

## 김철수

```
[김철수] [오전 9:01] 개인 대화
```

## KF 한국지사

```
[KF 한국지사] [오전 12:05] 입고 목록 올립니다
```
"""


def test_parse_day_file():
    rooms = ru.parse_day_file(DAY_FILE)
    assert [t for t, _ in rooms] == ["KF - 밀크스파, 국가대패 (앙헬레스)", "김철수", "KF 한국지사"]


def test_parse_messages_and_kf_only():
    msgs = ru.day_messages(DAY_FILE, dt.date(2026, 12, 15))
    assert [m["room"] for m in msgs] == ["KF - 밀크스파, 국가대패 (앙헬레스)"] * 2 + ["KF 한국지사"]
    first = msgs[0]
    assert first["sender"] == "밀크스파 사장" and first["at"] == "2026-12-15 15:12:00"
    assert first["text"] == "항공으로 부탁드립니다\nCJ 6891 2345 6789 입니다"  # 이어진 줄
    assert msgs[2]["at"] == "2026-12-15 00:05:00"  # 오전 12시 = 0시


def test_uploader(tmp_path):
    d = tmp_path / "_대화"
    d.mkdir()
    (d / "2026-12-15.md").write_text(DAY_FILE, encoding="utf-8")
    (d / "2026-10-01.md").write_text(DAY_FILE, encoding="utf-8")  # 30일보다 오래됨
    sent = []

    class Api:
        def reqlog_messages(self, items):
            sent.append(items)
            return {"added": 2}

    logs = []
    u = ru.ReqlogUploader(Api(), logs.append, d, tmp_path / "s.json", today=lambda: dt.date(2026, 12, 16))
    assert u.run_once() == 3
    assert len(sent) == 1 and len(sent[0]) == 3
    assert u.run_once() == 0  # 이미 올림
    p = d / "2026-12-15.md"
    p.write_text(DAY_FILE + "\n", encoding="utf-8")
    os.utime(p, (time.time() + 5, time.time() + 5))
    assert u.run_once() == 3  # 파일이 바뀌면 다시


def test_uploader_stops_on_error(tmp_path):
    d = tmp_path / "_대화"
    d.mkdir()
    (d / "2026-12-15.md").write_text(DAY_FILE, encoding="utf-8")

    class Api:
        def reqlog_messages(self, items):
            raise RuntimeError("서버 오류")

    logs = []
    u = ru.ReqlogUploader(Api(), logs.append, d, tmp_path / "s.json", today=lambda: dt.date(2026, 12, 16))
    assert u.run_once() == 0
    assert "실패" in logs[-1]
    assert u.pending()  # 다음에 다시
