"""PC 원격 조작(pc_remote) 테스트: Windows 부분은 가짜 backend·가짜 API 로 바꾼다. 값은 모두 예시."""
import json

import pytest

from receivables import pc_remote
from receivables.pc_remote import PcRemote, block_terms, match_block, parse_keys, scale_point, shot_size


class FakeBackend:
    """monitors=None 이면 모니터 목록을 못 읽은 것처럼(주 모니터 하나 = screen_size)."""

    def __init__(self, title="메모장", proc="notepad.exe", password=False, size=(3200, 1800), monitors=None, at=None):
        self.title, self.proc, self.password, self.size = title, proc, password, size
        self.mons = monitors
        self.at = at or {}  # {(x, y): (제목, 프로그램)} — 그 자리 창
        self.calls = []
        self.shots = []

    def monitors(self):
        return self.mons

    def window_at(self, x, y):
        return self.at.get((x, y), ("", ""))

    def foreground(self):
        return self.title, self.proc

    def focused_is_password(self):
        return self.password

    def screen_size(self):
        return self.size

    def screenshot(self, bbox=None, max_w=pc_remote.SHOT_MAX_W, quality=pc_remote.SHOT_QUALITY):
        self.shots.append((bbox, max_w, quality))
        rw, rh = (bbox[2] - bbox[0], bbox[3] - bbox[1]) if bbox else self.size
        w, h = shot_size(rw, rh, max_w)
        return b"\xff\xd8fakejpeg", w, h, rw, rh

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


# ── 여러 모니터 ──
DUAL = [(0, 0, 1920, 1080, True), (1920, 0, 4480, 1440, False)]  # 주 1920x1080 + 오른쪽 2560x1440
LEFT = [(0, 0, 1920, 1080, True), (-2560, -360, 0, 1080, False)]  # 왼쪽 모니터는 x·y 가 음수


def test_order_monitors_primary_first_then_left_to_right():
    raw = [(1920, 0, 3840, 1080, False), (-1920, 0, 0, 1080, False), (0, 0, 1920, 1080, True)]
    assert pc_remote.order_monitors(raw) == [(0, 0, 1920, 1080), (-1920, 0, 0, 1080), (1920, 0, 3840, 1080)]
    # 주 모니터 표시가 없으면 (0, 0) 에서 시작하는 모니터가 주 모니터
    assert pc_remote.order_monitors([(1920, 0, 3840, 1080), (0, 0, 1920, 1080)])[0] == (0, 0, 1920, 1080)
    assert pc_remote.order_monitors([(0, 0, 0, 0, True)]) == []  # 크기 0 은 버림


def test_virtual_rect_and_pick_monitor():
    mons = pc_remote.order_monitors(LEFT)
    assert pc_remote.virtual_rect(mons) == (-2560, -360, 1920, 1080)
    assert pc_remote.pick_monitor(mons, 0) == ((-2560, -360, 1920, 1080), 0)
    assert pc_remote.pick_monitor(mons, 1) == ((0, 0, 1920, 1080), 1)
    assert pc_remote.pick_monitor(mons, 2) == ((-2560, -360, 0, 1080), 2)
    assert pc_remote.pick_monitor(mons, 3) == ((0, 0, 1920, 1080), 1)  # 없는 번호 → 주 모니터


@pytest.mark.parametrize("v,expected", [(None, None), (True, None), (0, 0), (1, 1), (2.0, 2), ("2", 2), ("x", None),
                                        (-1, None), (1.5, None), (17, None), (float("nan"), None)])
def test_parse_monitor(v, expected):
    assert pc_remote.parse_monitor(v) == expected


def test_monitor_tag():
    mons = pc_remote.order_monitors(DUAL)
    assert pc_remote.monitor_tag(mons, 2) == "[모니터 2/2: 1920x1080, 2560x1440]"
    assert pc_remote.monitor_tag(mons, 0) == "[모니터 전체/2: 1920x1080, 2560x1440]"
    assert pc_remote.monitor_tag(mons[:1], 1) == ""  # 하나면 붙이지 않음


def test_abs_input_coords_virtual_desktop():
    virt = (-2560, -360, 1920, 1080)  # 4480 x 1440
    nx, ny = pc_remote.abs_input_coords(-2560, -360, virt)
    assert (nx, ny) == (7, 23)  # 맨 왼쪽 위 픽셀 한가운데
    nx, ny = pc_remote.abs_input_coords(1919, 1079, virt)
    assert nx <= 65535 and ny <= 65535
    # Windows 가 되돌리는 픽셀 = floor(n * 폭 / 65536) → 원래 픽셀
    for x in (-2560, -1, 0, 1000, 1919):
        n, _ = pc_remote.abs_input_coords(x, 0, virt)
        assert -2560 + n * 4480 // 65536 == x


def test_screen_default_primary_and_tag():
    api, be = FakeAPI(), FakeBackend(monitors=DUAL)
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "screen", "args": {}})
    assert be.shots[-1] == ((0, 0, 1920, 1080), 1600, 70)
    r = api.reports[-1]
    assert r["w"] == 1600 and r["h"] == 900 and r["note"] == "[모니터 1/2: 1920x1080, 2560x1440]"


def test_screen_second_monitor_and_click_offset():
    api, be = FakeAPI(), FakeBackend(monitors=DUAL)
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "screen", "args": {"monitor": 2}})
    assert be.shots[-1][0] == (1920, 0, 4480, 1440)
    assert (api.reports[-1]["w"], api.reports[-1]["h"]) == (1600, 900)
    assert api.reports[-1]["note"].startswith("[모니터 2/2")
    # monitor 없는 클릭 → 마지막 사진(2번) 기준: 1600 → 2560 배율 + 시작점 1920
    pc.run_one({"id": 2, "kind": "click", "args": {"x": 800, "y": 450}})
    assert be.calls[-1] == ("click", 1920 + 1280, 720, "left", False)
    # 클릭 뒤 사진도 2번 모니터
    assert be.shots[-1][0] == (1920, 0, 4480, 1440)


def test_click_on_left_monitor_negative_origin():
    be = FakeBackend(monitors=LEFT)
    pc, _ = make(be)
    pc.run_one({"id": 1, "kind": "click", "args": {"x": 0, "y": 0, "monitor": 2, "w": 1600, "h": 900}})
    pc.run_one({"id": 2, "kind": "drag", "args": {"x": 800, "y": 450, "x2": 1599, "y2": 899, "monitor": 2, "w": 1600, "h": 900}})
    assert be.calls[0] == ("click", -2560, -360, "left", False)
    assert be.calls[1] == ("drag", -2560 + 1280, -360 + 720, -2560 + 2558, -360 + 1438)


def test_all_monitors_mode():
    api, be = FakeAPI(), FakeBackend(monitors=LEFT)
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "screen", "args": {"monitor": 0}})
    assert be.shots[-1][0] == (-2560, -360, 1920, 1080)  # 4480 x 1440 → 1600 x 514
    assert (api.reports[-1]["w"], api.reports[-1]["h"]) == (1600, 514)
    assert "전체/2" in api.reports[-1]["note"]
    pc.run_one({"id": 2, "kind": "scroll", "args": {"x": 800, "y": 257, "dy": 3}})
    assert be.calls[-1] == ("scroll", -2560 + 2240, -360 + 720, 3)


def test_live_screen_small_and_fast_poll():
    t = [1000.0]
    api, be = FakeAPI(), FakeBackend(monitors=DUAL)
    pc, _ = make(be, api, clock=lambda: t[0])
    assert pc.poll_delay(True) == pc_remote.FAST_POLL_SECONDS
    pc.run_one({"id": 1, "kind": "screen", "args": {"monitor": 2, "live": True}})
    assert be.shots[-1] == ((1920, 0, 4480, 1440), 960, 50)
    assert (api.reports[-1]["w"], api.reports[-1]["h"]) == (960, 540)
    assert pc.poll_delay(True) == pc_remote.LIVE_POLL_SECONDS
    assert pc.poll_delay(False) == pc_remote.IDLE_SLEEP_SECONDS
    # 실시간 사진(960) 기준 클릭
    pc.run_one({"id": 2, "kind": "click", "args": {"x": 480, "y": 270}})
    assert be.calls[-1] == ("click", 1920 + 1280, 720, "left", False)
    assert be.shots[-1][1] == 1600  # 클릭 뒤 사진은 보통 크기
    t[0] += pc_remote.LIVE_WINDOW_SECONDS + 1
    assert pc.poll_delay(True) == pc_remote.FAST_POLL_SECONDS


def test_missing_monitor_screen_falls_back_click_fails():
    api, be = FakeAPI(), FakeBackend(monitors=DUAL)
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "screen", "args": {"monitor": 3}})
    assert be.shots[-1][0] == (0, 0, 1920, 1080)
    assert "모니터 3" in api.reports[-1]["note"] and "[모니터 1/2" in api.reports[-1]["note"]
    pc.run_one({"id": 2, "kind": "click", "args": {"x": 1, "y": 1, "monitor": 3}})
    assert api.reports[-1]["status"] == "failed" and not [c for c in be.calls if c[0] == "click"]


def test_old_backend_without_monitor_list():
    class OldBackend(FakeBackend):
        monitors = None  # 모니터 목록 기능 없음

    api, be = FakeAPI(), OldBackend(size=(1920, 1080))
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "screen", "args": {}})
    assert be.shots[-1][0] == (0, 0, 1920, 1080) and api.reports[-1]["note"] == ""
    pc.run_one({"id": 2, "kind": "click", "args": {"x": 800, "y": 450}})
    assert be.calls[-1] == ("click", 960, 540, "left", False)


def test_block_window_under_point_on_other_monitor():
    be = FakeBackend(monitors=DUAL, title="메모장", at={(1920 + 1280, 720): ("BDO Online Banking", "chrome.exe")})
    api = FakeAPI()
    pc, _ = make(be, api)
    pc.run_one({"id": 1, "kind": "click", "args": {"x": 800, "y": 450, "monitor": 2, "w": 1600, "h": 900}})
    assert api.reports[-1]["status"] == "blocked" and "누를 자리" in api.reports[-1]["note"]
    assert not [c for c in be.calls if c[0] == "click"]


def test_summarize_monitor_and_live():
    assert pc_remote.summarize_args("screen", {}) == ""
    assert pc_remote.summarize_args("screen", {"monitor": 2, "live": True}) == "모니터 2 실시간"
    assert pc_remote.summarize_args("screen", {"monitor": 0}) == "전체 화면"
    assert pc_remote.summarize_args("click", {"x": 1, "y": 2, "monitor": 2}) == "(1,2) 모니터 2"
