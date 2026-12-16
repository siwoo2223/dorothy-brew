"""사진을 사이트(Claude)로 보내 읽기(receivables/photo_vision.py)."""
from receivables import photo_vision as pv


def _mk(tmp_path, names):
    d = tmp_path / "p"
    d.mkdir()
    out = []
    for n in names:
        p = d / n
        p.write_bytes(n.encode())
        out.append(("KF - 밀크스파", p))
    return out


def test_sends_and_remembers(tmp_path):
    todo = _mk(tmp_path, ["KakaoTalk_20261210_164100123.jpg", "KakaoTalk_20261210_170000000.jpg"])
    sent = []

    class Api:
        def photo_read(self, item):
            sent.append(item)
            return {"ok": True, "added": 1, "tracking": 1}

    logs = []
    v = pv.PhotoVision(Api(), logs.append, lambda: 999, lambda done: [x for x in todo if x[1].stem not in done],
                       tmp_path / "s.json", "고객방 사진", encode=lambda p: ("QUJD", "image/jpeg"))
    assert v.run_once() == 2
    assert sent[0]["room"] == "KF - 밀크스파" and sent[0]["sent_at"] == "2026-12-10 16:41:00" and sent[0]["image"] == "QUJD"
    assert "송장번호 2개" in logs[-1]
    v2 = pv.PhotoVision(Api(), logs.append, lambda: 999, lambda done: [x for x in todo if x[1].stem not in done],
                        tmp_path / "s.json", "고객방 사진", encode=lambda p: ("QUJD", "image/jpeg"))
    assert v2.run_once() == 0  # 기억함


def test_quota_pauses(tmp_path):
    todo = _mk(tmp_path, ["a.jpg", "b.jpg"])
    now = [1000.0]

    class Api:
        def photo_read(self, item):
            return {"ok": True, "skipped": "quota"}

    v = pv.PhotoVision(Api(), lambda m: None, lambda: 999, lambda done: todo, tmp_path / "s.json", "x",
                       encode=lambda p: ("QUJD", "image/jpeg"), clock=lambda: now[0])
    assert v.run_once() == 0
    assert v.pause_until > now[0]


def test_busy_pc_skips(tmp_path):
    todo = _mk(tmp_path, ["a.jpg"])

    class Api:
        def photo_read(self, item):
            raise AssertionError("PC 를 쓰는 중에는 보내면 안 됨")

    now = [10_000.0]
    v = pv.PhotoVision(Api(), lambda m: None, lambda: 5, lambda done: todo, tmp_path / "s.json", "x",
                       encode=lambda p: ("QUJD", "image/jpeg"), clock=lambda: now[0])
    assert v.maybe_run() == 0
