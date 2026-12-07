"""PC 원격 조작(pc_remote) 테스트: Windows 부분은 가짜 backend·가짜 API 로 바꾼다. 값은 모두 예시."""
import json

import pytest

from receivables import pc_remote
from receivables.pc_remote import PcRemote, block_terms, match_block, parse_keys, scale_point, shot_size


class FakeBackend:
    def __init__(self, title="메모장", proc="notepad.exe", password=False, size=(3200, 1800)):
        self.title, self.proc, self.password, self.size = title, proc, password, size
        self.calls = []

    def foreground(self):
        return self.title, self.proc

    def focused_is_password(self):
        return self.password

    def screen_size(self):
        return self.size

    def screenshot(self):
        w, h = shot_size(*self.size)
        return b"\xff\xd8fakejpeg", w, h, self.size[0], self.size[1]

    def click(self, x, y, button="left", double=False):
        self.calls.append(("click", x, y, button, double))

    def move(self, x, y):
        self.calls.append(("move", x, y))

    def drag(self, x, y, x2, y2):
        self.calls.append(("drag", x, y, x2, y2))

    def scroll(self, x, y, dy):
        self.calls.append(("scroll", x, y, dy))

    def send_keys(self, keys):
        self.calls.append(("keys", keys))

    def type_text(self, text):
        self.calls.append(("type", text))

    def open(self, target):
        self.calls.append(("open", target))


class FakeAPI:
    def __init__(self, pulls=None):
        self.pulls = list(pulls or [])
        self.reports = []

    def pc_pull(self):
        return self.pulls.pop(0) if self.pulls else {"ok": True, "enabled": True, "stop": False, "cmds": []}

    def pc_report(self, **kw):
        self.reports.append(kw)


def make(backend=None, api=None, tmp_path=None, **kw):
    logs = []
    pc = PcRemote(api or FakeAPI(), backend or FakeBackend(), log=logs.append,
                  events_path=(tmp_path / "pc_events.jsonl") if tmp_path else None,
                  sleep=lambda s: None, extra_terms=kw.pop("extra", ""), **kw)
    return pc, logs


# ── 막을 화면 ──
@pytest.mark.parametrize("title", [
    "BDO Online Banking - Google Chrome", "bpi - 로그인", "METROBANK", "GCash", "Binance Futures", "Upbit 거래소",
    "KB국민은행 인터넷뱅킹", "신한 SOL", "우리은행", "카카오뱅크", "토스", "농협 인터넷뱅킹", "송금하기", "계좌이체", "인증번호 입력",
    "Enter OTP", "Change Password", "비밀번호 변경", "공인인증서 로그인", "MetaMask Notification", "Ledger Live",
    "Coins.ph Wallet", "EastWestBank", "Security Bank Online", "Example Wise transfer",
])
def test_block_titles(title):
    assert match_block(title, block_terms("")) is not None


@pytest.mark.parametrize("title", [
    "메모장", "제목 없음 - Windows 메모장", "KakaoTalk", "카카오톡", "Microsoft Excel - 견적서.xlsx", "Otherwise notes",
    "Photoshop", "Notepad++", "",
])
def test_not_blocked(title):
    assert match_block(title, block_terms("")) is None


def test_case_insensitive():
    terms = block_terms("")
    assert match_block("binance", terms) == "Binance"
    assert match_block("bInAnCe", terms) == "Binance"
    assert match_block("otp code", terms) == "OTP"


def test_extra_terms_and_removal():
    terms = block_terms("급여, Payroll ,,-Maya,-password")
    assert match_block("급여 명세", terms) == "급여"
    assert match_block("PAYROLL system", terms) == "Payroll"
    assert match_block("Maya", terms) is None  # 기본 목록에서 뺌
    assert match_block("password", terms) == "password"  # 핵심 단어는 못 뺌


def test_extra_from_env(monkeypatch):
    monkeypatch.setenv("KF_PC_BLOCK_EXTRA", "ExampleCorp Treasury")
    assert match_block("examplecorp treasury portal", block_terms()) is not None


# ── 키 ──
@pytest.mark.parametrize("combo,expected", [
    ("ctrl+c", "^c"), ("ctrl+v", "^v"), ("alt+tab", "%{TAB}"), ("enter", "{ENTER}"), ("tab", "{TAB}"),
    ("esc", "{ESC}"), ("backspace", "{BACKSPACE}"), ("win", "{LWIN}"), ("f5", "{F5}"), ("ctrl+shift+esc", "^+{ESC}"),
    ("win+r", "{LWIN down}r{LWIN up}"), ("Ctrl+A", "^a"), ("shift+tab", "+{TAB}"), ("ctrl+plus", "^{+}"),
    ("ctrl+alt+delete", "^%{DELETE}"), ("pagedown", "{PGDN}"),
])
def test_parse_keys(combo, expected):
    assert parse_keys(combo) == expected


@pytest.mark.parametrize("combo", ["", "ctrl+", "ctrl", "hyper+x", "nosuchkey", "ctrl+win"])
def test_parse_keys_bad(combo):
    with pytest.raises(ValueError):
        parse_keys(combo)


def test_escape_send_keys():
    assert pc_remote.escape_send_keys("a+b {x} 50%") == "a{+}b {{}x{}} 50{%}"


# ── 좌표 ──
def test_shot_size():
    assert shot_size(3200, 1800) == (1600, 900)
    assert shot_size(1920, 1080) == (1600, 900)
    assert shot_size(1366, 768) == (1366, 768)


def test_scale_point():
    assert scale_point(800, 450, 1600, 900, 3200, 1800) == (1600, 900)
    assert scale_point(0, 0, 1600, 900, 1920, 1080) == (0, 0)
    assert scale_point(1600, 900, 1600, 900, 1920, 1080) == (1919, 1079)  # 화면 밖 → 가장자리
    assert scale_point(-5, 99999, 1600, 900, 1920, 1080) == (0, 1079)


def test_click_scaled_before_and_after_screenshot():
    be = FakeBackend(size=(1920, 1080))
    pc, _ = make(be)
    pc.run_one({"id": 1, "kind": "click", "args": {"x": 800, "y": 450}})
    assert be.calls[0] == ("click", 960, 540, "left", False)
    # 마지막 사진 크기를 기준으로
    pc.last_shot = (960, 540)
    pc.run_one({"id": 2, "kind": "click", "args": {"x": 480, "y": 270, "button": "right", "double": True}})
    assert be.calls[1] == ("click", 960, 540, "right", True)


# ── 실행·알림 ──
def test_screen_report_payload():
    api = FakeAPI()
    pc, _ = make(FakeBackend(title="메모장"), api)
    pc.run_one({"id": 7, "kind": "screen", "args": {}})
    r = api.reports[0]
    assert r["id"] == 7 and r["status"] == "done" and r["window_title"] == "메모장"
    assert r["w"] == 1600 and r["h"] == 900 and r["screen_b64"]


def test_screen_not_blocked_on_bank_title():
    api = FakeAPI()
    pc, _ = make(FakeBackend(title="BDO Online"), api)
    pc.run_one({"id": 1, "kind": "screen", "args": {}})
    assert api.reports[0]["status"] == "done"


def test_type_korean_and_key(tmp_path):
    api, be = FakeAPI(), FakeBackend()
    pc, _ = make(be, api, tmp_path)
    pc.run_batch([{"id": 1, "kind": "type", "args": {"text": "안녕하세요 예시 문구"}},
                  {"id": 2, "kind": "key", "args": {"keys": "enter"}}])
    assert be.calls == [("type", "안녕하세요 예시 문구"), ("keys", "{ENTER}")]
    assert [r["status"] for r in api.reports] == ["done", "done"]
    events = [json.loads(x) for x in (tmp_path / "pc_events.jsonl").read_text(encoding="utf-8").splitlines()]
    assert events[0]["kind"] == "pc" and "안녕하세요" in events[0]["message"]
    assert events[1]["data"]["args_summary"] == "enter"


def test_blocked_bank_window_no_action_no_text_logged(tmp_path):
    api, be = FakeAPI(), FakeBackend(title="Example Bank - Online Banking")
    pc, logs = make(be, api, tmp_path)
    pc.run_one({"id": 3, "kind": "type", "args": {"text": "SECRET-PLACEHOLDER"}})
    assert be.calls == []
    r = api.reports[0]
    assert r["status"] == "blocked" and "막힘" in r["note"] and not r["screen_b64"]
    log_text = (tmp_path / "pc_events.jsonl").read_text(encoding="utf-8") + "\n".join(logs)
    assert "SECRET-PLACEHOLDER" not in log_text


def test_blocked_by_process_name():
    api, be = FakeAPI(), FakeBackend(title="Main", proc="Binance.exe")
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "click", "args": {"x": 1, "y": 1}})
    assert be.calls == [] and api.reports[0]["status"] == "blocked"


def test_password_field_blocks_type_and_key_not_click():
    api, be = FakeAPI(), FakeBackend(password=True)
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "type", "args": {"text": "placeholder"}})
    pc.run_one({"id": 2, "kind": "key", "args": {"keys": "ctrl+v"}})
    pc.run_one({"id": 3, "kind": "click", "args": {"x": 10, "y": 10}})
    assert [r["status"] for r in api.reports] == ["blocked", "blocked", "done"]
    assert "비밀번호" in api.reports[0]["note"]
    assert [c[0] for c in be.calls] == ["click"]


def test_open_target_blocked_and_allowed():
    api, be = FakeAPI(), FakeBackend()
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "open", "args": {"target": "https://www.upbit.example/exchange"}})
    pc.run_one({"id": 2, "kind": "open", "args": {"target": "notepad"}})
    assert [r["status"] for r in api.reports] == ["blocked", "done"]
    assert be.calls == [("open", "notepad")]


def test_failed_reports():
    api, be = FakeAPI(), FakeBackend()
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "key", "args": {"keys": "nosuchkey"}})
    pc.run_one({"id": 2, "kind": "type", "args": {"text": "x" * 2001}})
    pc.run_one({"id": 3, "kind": "format_disk", "args": {}})
    assert [r["status"] for r in api.reports] == ["failed", "failed", "failed"]
    assert be.calls == []


def test_stale_command_not_run():
    t = [1000.0]
    api, be = FakeAPI(), FakeBackend()
    pc, _ = make(be, api, clock=lambda: t[0])
    pulled = 1000.0
    t[0] = 1000.0 + 121
    pc.run_one({"id": 1, "kind": "click", "args": {"x": 1, "y": 1}}, pulled_at=pulled)
    assert be.calls == [] and api.reports[0]["status"] == "failed" and "오래" in api.reports[0]["note"]


def test_server_stop_aborts_rest_of_batch():
    api, be = FakeAPI(pulls=[{"ok": True, "enabled": False, "stop": True, "cmds": []}]), FakeBackend()
    pc, _ = make(be, api)
    out = pc.run_batch([{"id": 1, "kind": "key", "args": {"keys": "a"}},
                        {"id": 2, "kind": "key", "args": {"keys": "b"}},
                        {"id": 3, "kind": "key", "args": {"keys": "c"}}], stop_check=api.pc_pull)
    assert be.calls == [("keys", "a")]
    assert [r["id"] for r in out] == [1]


def test_local_esc_stop_aborts_all():
    api, be = FakeAPI(), FakeBackend()
    pc, _ = make(be, api, local_stop=lambda: True)
    pc.run_batch([{"id": 1, "kind": "key", "args": {"keys": "a"}}, {"id": 2, "kind": "key", "args": {"keys": "b"}}])
    assert be.calls == []
    assert [r["status"] for r in api.reports] == ["failed", "failed"]


def test_poll_once_runs_new_cmds_from_stop_check():
    api, be = FakeAPI(pulls=[
        {"ok": True, "enabled": True, "stop": False, "cmds": [{"id": 1, "kind": "key", "args": {"keys": "a"}},
                                                               {"id": 2, "kind": "key", "args": {"keys": "b"}}]},
        {"ok": True, "enabled": True, "stop": False, "cmds": [{"id": 3, "kind": "key", "args": {"keys": "c"}}]},
    ]), FakeBackend()
    pc, _ = make(be, api)
    assert pc.poll_once() == 3
    assert be.calls == [("keys", "a"), ("keys", "b"), ("keys", "c")]


def test_poll_once_stopped_runs_nothing():
    api, be = FakeAPI(pulls=[{"ok": True, "enabled": True, "stop": True,
                              "cmds": [{"id": 1, "kind": "key", "args": {"keys": "a"}}]}]), FakeBackend()
    pc, _ = make(be, api)
    assert pc.poll_once() == 0 and be.calls == []


def test_active_window_and_step_never_raises():
    t = [5000.0]

    class BrokenAPI(FakeAPI):
        def pc_pull(self):
            raise RuntimeError("network down")

    pc, logs = make(FakeBackend(), BrokenAPI(), clock=lambda: t[0])
    assert pc.step(False) is False  # 원격 조작 중 아님 → 사이트에 묻지 않음
    assert pc.step(True) is True  # 오류여도 예외 없이
    assert any("PC 원격 확인 오류" in x for x in logs)
    pc.last_cmd_at = t[0]
    t[0] += 299
    assert pc.active(False) is True
    t[0] += 2
    assert pc.active(False) is False


def test_drag_scroll_move_scaled():
    be = FakeBackend(size=(3200, 1800))
    pc, _ = make(be)
    pc.run_one({"id": 1, "kind": "drag", "args": {"x": 10, "y": 10, "x2": 100, "y2": 50}})
    pc.run_one({"id": 2, "kind": "scroll", "args": {"x": 100, "y": 100, "dy": -3}})
    pc.run_one({"id": 3, "kind": "move", "args": {"x": 5, "y": 5}})
    assert be.calls == [("drag", 20, 20, 200, 100), ("scroll", 200, 200, -3), ("move", 10, 10)]


def test_site_api_pc_methods():
    from receivables.site_agent import SiteAPI

    api = SiteAPI("https://example.invalid", "0" * 32)
    sent = []
    api._post = lambda payload: sent.append(payload) or {"ok": True}
    api.pc_pull()
    api.pc_report(5, "done", "", "메모장", "QUJD", 1600, 900)
    api.pc_report(6, "blocked", "막힘", "")
    assert sent[0] == {"action": "pc_pull"}
    assert sent[1] == {"action": "pc_report", "id": 5, "status": "done", "note": "", "window_title": "메모장",
                       "w": 1600, "h": 900, "screen_b64": "QUJD"}
    assert "screen_b64" not in sent[2]
