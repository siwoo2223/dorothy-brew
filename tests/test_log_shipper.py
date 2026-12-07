"""도우미 기록 → 사이트 기록 보관소(log_shipper) 테스트: 가짜 API 로 위치 기억·묶음·재시도 확인."""
import datetime as dt
import json

from receivables import log_shipper as ls
from receivables.site_agent import SiteAPI, SiteError

NOW = dt.datetime(2026, 12, 7, 12, 0, tzinfo=dt.timezone(dt.timedelta(hours=8)))


class FakeAPI:
    def __init__(self):
        self.calls, self.fail = [], False

    def log_append(self, entries):
        if self.fail:
            raise SiteError("사이트에 연결하지 못했습니다")
        assert len(entries) <= 200
        self.calls.append(list(entries))
        return {"ok": True}


def shipper(tmp_path, api, *sources):
    return ls.LogShipper(api, tmp_path / "ship.json", list(sources), now=lambda: NOW)


def write(path, lines):
    with path.open("a", encoding="utf-8") as f:
        for ln in lines:
            f.write(ln + "\n")


def test_offset_batching_and_no_duplicates(tmp_path):
    log = tmp_path / "agent.log"
    write(log, [f"[12-07 10:{i // 60:02d}:{i % 60:02d}] 줄 {i}" for i in range(450)])
    api = FakeAPI()
    s = shipper(tmp_path, api, ls.Source(log, "agent"))
    assert s.ship() == 450
    assert [len(c) for c in api.calls] == [200, 200, 50]
    e = api.calls[0][0]
    assert e == {"at": "2026-12-07T10:00:00+08:00", "source": "pc", "kind": "agent", "level": "info", "message": "줄 0"}
    # 같은 줄은 다시 보내지 않고, 새 줄만 (도우미를 다시 켜도)
    with log.open("a", encoding="utf-8") as f:
        f.write("[12-07 11:00:00] ❌ 실패\n[12-07 11:00:01] 쓰는 중")  # 마지막 줄은 아직 줄바꿈 없음
    s2 = shipper(tmp_path, api, ls.Source(log, "agent"))
    assert s2.ship() == 1
    assert api.calls[-1][0]["message"] == "❌ 실패" and api.calls[-1][0]["level"] == "error"
    write(log, [""])
    assert s2.ship() == 1 and api.calls[-1][0]["message"] == "쓰는 중"


def test_failure_keeps_offset_and_retries(tmp_path):
    log = tmp_path / "agent.log"
    write(log, ["[12-07 10:00:00] 하나", "[12-07 10:00:01] 둘"])
    api = FakeAPI()
    logs = []
    s = ls.LogShipper(api, tmp_path / "ship.json", [ls.Source(log, "agent")], log=logs.append, now=lambda: NOW)
    api.fail = True
    assert s.ship() == 0 and logs  # 예외 없이 기록만
    api.fail = False
    assert s.ship() == 2 and [e["message"] for e in api.calls[0]] == ["하나", "둘"]


def test_first_run_only_sends_tail_and_rotation(tmp_path, monkeypatch):
    monkeypatch.setattr(ls, "FIRST_TAIL_BYTES", 100)
    log = tmp_path / "trace.log"
    write(log, [f"[12-07 09:00:00] old line {i:03d}" for i in range(50)])
    api = FakeAPI()
    s = shipper(tmp_path, api, ls.Source(log, "kakao_trace"))
    sent = s.ship()
    assert 0 < sent < 5 and api.calls[0][-1]["message"] == "old line 049"
    log.replace(tmp_path / "trace.old")  # 2MB 넘어 .old 로 넘김 → 새 파일은 처음부터
    write(log, ["[12-07 09:10:00] new"])
    assert s.ship() == 1 and api.calls[-1][0]["message"] == "new"


def test_redaction_and_jsonl(tmp_path):
    log = tmp_path / "agent.log"
    write(log, ["[12-07 10:00:00] token=abcdef0123456789abcdef0123456789 password: hunter2 key " + "a1" * 20])
    ev = tmp_path / "events.jsonl"
    write(ev, [json.dumps({"at": "2026-12-07T10:00:00+08:00", "kind": "viber_file", "level": "warn",
                           "message": "바이버 첨부 열 수 없음: a.pdf", "data": {"file": "a.pdf", "api_token": "x"}})])
    api = FakeAPI()
    s = shipper(tmp_path, api, ls.Source(log, "agent"), ls.Source(ev, "viber_file", jsonl=True))
    assert s.ship() == 2
    msg = api.calls[0][0]["message"]
    assert "abcdef0123" not in msg and "hunter2" not in msg and "a1a1a1" not in msg and "[숨김]" in msg
    j = api.calls[1][0]
    assert j["kind"] == "viber_file" and j["level"] == "warn" and j["data"] == {"file": "a.pdf", "api_token": "[숨김]"}


def test_year_rollover():
    t = ls.parse_time(12, 31, 23, 0, 0, dt.datetime(2027, 1, 1, 0, 5))
    assert t.year == 2026


def test_site_api_log_append_uses_same_token(tmp_path):
    class Resp:
        status_code, text = 200, "{}"

        def json(self):
            return {"ok": True}

    class Sess:
        def __init__(self):
            self.calls = []

        def request(self, method, url, **kw):
            self.calls.append((method, url, kw))
            return Resp()

    sess = Sess()
    SiteAPI("https://example.com", "tok", session=sess).log_append([{"message": "x"}])
    method, url, kw = sess.calls[0]
    assert method == "POST" and url == "https://example.com/backend/api/dorothy_log.php"
    assert kw["params"] == {"action": "append"} and kw["headers"] == {"X-KF-Token": "tok"}
    assert kw["json"] == {"entries": [{"message": "x"}]}
