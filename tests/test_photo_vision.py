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
            return {"ok": True, "added": 1, "tracking": 1, "kind": "배송조회화면", "summary": "CJ 배송조회 화면",
                    "tracking_nos": ["585723685505"], "courier": "CJ대한통운", "items": "티셔츠"}

    logs = []
    v = pv.PhotoVision(Api(), logs.append, lambda: 999, lambda done: [x for x in todo if x[1].stem not in done],
                       tmp_path / "s.json", "고객방 사진", encode=lambda p: ("QUJD", "image/jpeg"), brain_dir=lambda: tmp_path / "_사진")
    assert v.run_once() == 2
    md = (tmp_path / "_사진" / "2026-12-10.md").read_text(encoding="utf-8")
    assert md.startswith("# 카카오톡 KF 방 사진 2026-12-10") and md.count("**KF - 밀크스파**") == 2
    assert sent[0]["room"] == "KF - 밀크스파" and sent[0]["sent_at"] == "2026-12-10 16:41:00" and sent[0]["image"] == "QUJD"
    assert "송장번호 2개" in logs[-1]
    v2 = pv.PhotoVision(Api(), logs.append, lambda: 999, lambda done: [x for x in todo if x[1].stem not in done],
                        tmp_path / "s.json", "고객방 사진", encode=lambda p: ("QUJD", "image/jpeg"), brain_dir=lambda: None)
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


def test_busy_pc_still_reads(tmp_path):
    """사진 읽기는 화면을 안 만지므로 PC 를 쓰는 중에도 한다(2026-12-16)."""
    todo = _mk(tmp_path, ["a.jpg"])
    sent = []

    class Api:
        def photo_read(self, item):
            sent.append(item["id"])
            return {"ok": True, "tracking": 0, "kind": "기타", "summary": ""}

    now = [10_000.0]
    v = pv.PhotoVision(Api(), lambda m: None, lambda: 5, lambda done: todo, tmp_path / "s.json", "x",
                       encode=lambda p: ("QUJD", "image/jpeg"), clock=lambda: now[0], brain_dir=lambda: tmp_path / "brain")
    now[0] += 10_000
    assert v.maybe_run() == 1 and sent == ["a"]


def test_brain_line():
    line = pv.brain_line("KF - 밀크스파", "2026-12-10 16:41:00", "KakaoTalk_1.jpg",
                         {"kind": "배송조회화면", "summary": "CJ 배송조회 화면 - 티셔츠 외 2건", "tracking_nos": ["585723685505"],
                          "courier": "CJ대한통운", "items": "티셔츠"})
    assert line == "- 16:41 **KF - 밀크스파** 📷 배송조회화면 · CJ 배송조회 화면 - 티셔츠 외 2건 · 송장 585723685505(CJ대한통운) (KakaoTalk_1.jpg)"


def test_duplicate_photos_do_not_loop(tmp_path):
    """같은 사진이 두 폴더에 있어도 번갈아 다시 나오지 않고, 그 뒤 사진까지 간다(2026-12-16 멈춤 버그)."""
    a = tmp_path / "f1" / "KakaoTalk_20261214_100000000.jpg"
    b = tmp_path / "f2" / "KakaoTalk_20261214_100000001.jpg"
    c = tmp_path / "f2" / "KakaoTalk_20261210_090000000.jpg"
    for p, data in ((a, b"same"), (b, b"same"), (c, b"other")):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    sent = []

    class Api:
        def photo_read(self, item):
            sent.append(item["id"])
            return {"ok": True, "tracking": 0, "kind": "기타", "summary": ""}

    def pending(done):
        return [("KF - 청담", p) for p in (a, b, c) if p.stem not in done]

    now = [10_000.0]
    v = pv.PhotoVision(Api(), lambda m: None, lambda: 999, pending, tmp_path / "s.json", "x",
                       encode=lambda p: ("QUJD", "image/jpeg"), clock=lambda: now[0],
                       brain_dir=lambda: tmp_path / "brain", per_pass=1)
    for _ in range(5):
        v.run_once()
    assert sent == [a.stem, c.stem]
    assert pending(v.done_names()) == []
    v2 = pv.PhotoVision(Api(), lambda m: None, lambda: 999, pending, tmp_path / "s.json", "x")
    assert pending(v2.done_names()) == []  # 다시 켜도 기억
