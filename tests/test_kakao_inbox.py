import datetime as dt

from receivables.kakao_inbox import ChatRow, InboxState, InboxWatcher, append_brain, format_line, parse_chat_list
from receivables.kakao_names import OcrLine

L = 0
W = 1400


def row(y, name, preview, time_label=None, badge=None, preview2=None):
    out = [OcrLine(name, 110, y, 200, 14), OcrLine(preview, 110, y + 16, 400, 13)]
    if preview2:
        out.append(OcrLine(preview2, 110, y + 30, 400, 13))
    if time_label:
        out.append(OcrLine(time_label, 1360, y, 60, 12))
    if badge:
        out.append(OcrLine(badge, 1385, y + 22, 18, 12))
    return out


def screen():
    return (
        row(100, "KF - 동해 (앙헬레스) 7", "늦은밤 죄송합니다 도착지 다바오", "오후 8:35", "4", "냉동 20피트 가능한가요?")
        + row(155, "KF - 우홍모 (세부) 8", "감사합니다~", "어제", "40")
        + row(208, "HANA F&B", "합니다.", "2026-12-01")
        + row(261, "지금플레이", "(광고) 무료 신청 마감까지 D-2", "2026-11-30", "1")
    )


def test_parse_rows():
    rows = parse_chat_list(screen(), L, W)
    assert [r.room for r in rows] == ["KF - 동해 (앙헬레스)", "KF - 우홍모 (세부)", "HANA F&B", "지금플레이"]
    assert rows[0].preview == "늦은밤 죄송합니다 도착지 다바오 냉동 20피트 가능한가요?"
    assert rows[0].time_label == "오후 8:35" and rows[0].unread == 4
    assert rows[1].unread == 40 and rows[1].time_label == "어제"
    assert rows[2].unread == 0


def test_diff_first_is_baseline_then_reports_changes_and_skips_ads():
    st = InboxState()
    assert st.diff(parse_chat_list(screen(), L, W)) == []  # 기준만
    assert st.diff(parse_chat_list(screen(), L, W)) == []  # 그대로면 없음
    changed = screen()
    changed[1] = OcrLine("새 질문 있어요?", 110, 116, 400, 13)
    changed += [OcrLine("1", 1385, 283, 18, 12)]
    new = st.diff(parse_chat_list(changed, L, W))
    assert [r.room for r in new] == ["KF - 동해 (앙헬레스)"]


def test_read_rows_not_reported():
    st = InboxState(rooms={}, ready=True)
    new = st.diff([ChatRow("A", "hi", "오전 9:00", 0), ChatRow("B", "질문?", "오전 9:01", 2)])
    assert [r.room for r in new] == ["B"]


def test_watcher_posts_and_appends(tmp_path):
    posted = []

    class Api:
        def inbox(self, items):
            posted.extend(items)

    rows = [ChatRow("KF - 동해", "냉동 20피트 가능한가요?", "오후 8:35", 1)]
    w = InboxWatcher(Api(), lambda m: None, tmp_path / "s.json", tmp_path / "brain",
                     reader=lambda busy, log: rows, now=lambda: dt.datetime(2026, 12, 4, 20, 37))
    assert w.check(False) == 0  # 기준
    rows = [ChatRow("KF - 동해", "제품이 어떤거예요?", "오전 10:26", 2)]
    w.reader = lambda busy, log: rows
    assert w.check(False) == 1
    assert posted[0]["room"] == "KF - 동해" and posted[0]["seen_at"] == "2026-12-04 20:37:00"
    text = (tmp_path / "brain" / "2026-12-04.md").read_text(encoding="utf-8")
    assert "KF - 동해 | 제품이 어떤거예요? (안읽음 2)" in text
    # 다시 켜도 기억한 상태로 이어진다
    w2 = InboxWatcher(Api(), lambda m: None, tmp_path / "s.json", None, reader=lambda b, l: rows)
    assert w2.check(False) == 0


def test_reader_none_or_error_is_quiet():
    logs = []

    def boom(b, l):
        raise RuntimeError("카카오톡 창을 찾지 못했습니다")

    w = InboxWatcher(None, logs.append, __import__("pathlib").Path("/tmp/x_state.json"), None, reader=boom)
    assert w.check(False) == 0 and w.check(False) == 0
    assert len(logs) == 1


def test_format_line():
    assert format_line(ChatRow("방", "", "", 0), dt.datetime(2026, 1, 2, 3, 4)) == "- 03:04 | 방 | (미리보기 없음)"


# 2026-12-05 "채팅목록이 다 있는데 왜 못한걸까 ?" - 좁은 창·OCR 이 이름과 시간을 한 줄로 붙인 경우
from receivables.kakao_inbox import looks_like_chat_list, split_by_gaps, split_merged  # noqa: E402


def test_split_by_gaps_separates_name_and_time():
    words = [OcrLine("기나글로벌", 600, 380, 60, 12), OcrLine("15", 664, 380, 14, 12),
             OcrLine("오후", 800, 380, 18, 11), OcrLine("5:54", 820, 380, 26, 11)]
    out = split_by_gaps(words)
    assert [o.text for o in out] == ["기나글로벌 15", "오후 5:54"]
    assert out[1].x == 800


def test_merged_line_time_is_split_off():
    merged = [OcrLine("기나글로벌 15 오후 5:54", 600, 380, 248, 12)]
    out = split_merged(merged, 545, 325)
    assert [o.text for o in out] == ["기나글로벌 15", "오후 5:54"]
    assert out[1].x > 790


def narrow_kakao():
    # 보내 주신 화면처럼 좁은 카톡 창(목록 왼쪽 545, 너비 325): 긴 시간은 78% 선(798)보다 왼쪽에서 시작
    L0 = 545
    def r(y, name, prev, t, tx, badge=None):
        out = [OcrLine(name, 600, y, 120, 13), OcrLine(prev, 600, y + 17, 150, 12), OcrLine(t, tx, y, 50, 11)]
        if badge:
            out.append(OcrLine(badge, 835, y + 20, 14, 11))
        return out
    lines = (r(300, "조용한 채팅방", "4개의 채팅방", "오후 6:01", 801, "300+")
             + r(370, "기나글로벌 15", "@기나글로벌 @GINA GLOBAL", "오후 5:54", 800)
             + r(440, "송장방 8", "[12/9 항공]", "오후 12:07", 794, "1")
             + r(510, "월요일 퀘존 1675", "사진 2장을 보냈습니다.", "오후 6:05", 801, "40"))
    return lines, L0, 325


def test_narrow_window_times_still_found():
    lines, l0, w = narrow_kakao()
    rows = parse_chat_list(lines, l0, w)
    assert [r.room for r in rows][:4] == ["조용한 채팅방", "기나글로벌", "송장방", "월요일 퀘존"]
    assert all(r.time_label for r in rows)
    assert rows[2].time_label == "오후 12:07" and rows[2].unread == 1 and rows[3].unread == 40
    assert looks_like_chat_list(rows)


def test_friends_list_still_rejected():
    friends = [OcrLine("홍길동", 600, 300, 60, 13), OcrLine("상태메시지", 600, 317, 80, 12),
               OcrLine("김철수", 600, 370, 60, 13)]
    assert not looks_like_chat_list(parse_chat_list(friends, 545, 325))


# ───── #197: 답장 감지 · 신호 · 최소 보관 ─────
from receivables.kakao_inbox import preview_key, save_debug  # noqa: E402


def test_diff_reports_handled_only_when_preview_changes():
    st = InboxState(rooms={}, ready=True)
    new, handled = st.diff_all([ChatRow("A", "질문 있어요?", "오전 9:00", 1), ChatRow("B", "안녕", "오전 9:00", 0)])
    assert [r.room for r in new] == ["A"] and handled == []
    # 읽기만 함(안 읽음 0, 미리보기 그대로) → 답장 아님
    new, handled = st.diff_all([ChatRow("A", "질문 있어요?", "오전 9:00", 0)])
    assert new == [] and handled == []
    # 사장님이 답장(안 읽음 0, 미리보기 바뀜) → handled 한 번만
    new, handled = st.diff_all([ChatRow("A", "네 가능합니다", "오전 9:05", 0)])
    assert new == [] and [r.room for r in handled] == ["A"]
    assert st.diff_all([ChatRow("A", "감사합니다", "오전 9:06", 0)]) == ([], [])
    # 원래 안 읽음이 없던 방의 미리보기 변화(사장님이 먼저 보냄)는 handled 아님
    assert st.diff_all([ChatRow("B", "내일 봬요", "오전 9:07", 0)]) == ([], [])


def test_state_keeps_hash_not_text_and_migrates_old_file(tmp_path):
    import json

    p = tmp_path / "s.json"
    p.write_text(json.dumps({"rooms": {"A": ["예전 미리보기", "오전 9:00", 2]}, "ready": True}), encoding="utf-8")
    st = InboxState.load(p)
    assert st.rooms["A"][0] == preview_key("예전 미리보기")
    assert st.diff([ChatRow("A", "예전 미리보기", "오전 9:00", 2)]) == []  # 그대로면 다시 안 올림
    st.diff([ChatRow("B", "비밀 내용", "오전 9:01", 1)])
    st.save(p)
    text = p.read_text(encoding="utf-8")
    assert "비밀 내용" not in text and "예전 미리보기" not in text


def test_watcher_sends_handled_without_preview_and_pings_every_10_min(tmp_path):
    posted, pings = [], []
    clock = [dt.datetime(2026, 12, 7, 9, 0)]

    class Api:
        def inbox(self, items):
            posted.extend(items)

        def inbox_ping(self, source):
            pings.append(source)

    rows = [ChatRow("방", "질문?", "오전 9:00", 1)]
    w = InboxWatcher(Api(), lambda m: None, tmp_path / "s.json", None, reader=lambda b, l: rows,
                     now=lambda: clock[0], room_prefix="[바이버] ", source="viber")
    w.check(False)  # 기준 + 신호
    assert pings == ["viber"]
    clock[0] += dt.timedelta(minutes=3)
    rows = [ChatRow("방", "새 질문?", "오전 9:03", 2)]
    assert w.check(False) == 1
    assert pings == ["viber"]  # 10분 안에는 다시 안 보냄
    clock[0] += dt.timedelta(minutes=8)
    rows = [ChatRow("방", "네 확인했습니다", "오전 9:11", 0)]
    assert w.check(False) == 0
    assert posted[-1] == {"room": "[바이버] 방", "handled": 1, "seen_at": "2026-12-07 09:11:00"}
    assert pings == ["viber", "viber"]


def test_ping_failure_retries_next_time(tmp_path):
    calls = []

    class Api:
        def inbox(self, items):
            pass

        def inbox_ping(self, source):
            calls.append(source)
            if len(calls) == 1:
                raise RuntimeError("끊김")

    w = InboxWatcher(Api(), lambda m: None, tmp_path / "s.json", None, reader=lambda b, l: [],
                     now=lambda: dt.datetime(2026, 12, 7, 9, 0))
    w.check(False)
    w.check(False)
    assert calls == ["kakao", "kakao"]
    w.check(False)
    assert calls == ["kakao", "kakao"]


def test_reader_none_sends_no_ping(tmp_path):
    pings = []

    class Api:
        def inbox_ping(self, source):
            pings.append(source)

    w = InboxWatcher(Api(), lambda m: None, tmp_path / "s.json", None, reader=lambda b, l: None)
    w.check(False)
    assert pings == []


def test_debug_keeps_only_5(tmp_path):
    from PIL import Image

    import receivables.kakao_inbox as ki

    for i in range(8):  # 예전 그림이 많이 쌓여 있어도
        (tmp_path / f"kakao_20000101_00000{i}.png").write_bytes(b"x")
        (tmp_path / f"kakao_20000101_00000{i}.txt").write_text("x", encoding="utf-8")
    ki._last_debug.clear()
    save_debug("kakao", Image.new("RGB", (4, 4), "white"), [], folder=tmp_path)
    assert len(list(tmp_path.glob("*.png"))) == 5 and len(list(tmp_path.glob("*.txt"))) == 5


def test_same_room_ocr_noise_not_reported_again():
    st = InboxState()
    st.diff([ChatRow("KF - 최유미 (세부)", "안녕하세요~ 저 20kg예약할게요.", "어제", 7)])
    assert st.diff([ChatRow("KF - 최유미 (세부)", "안녕하세으~ 저 20kg예약할계으.", "어제", 7)]) == []
    c = ChatRow("KF - 최유미 (세부)", "내일 오후 2시에 보내드릴게요", "오후 3:10", 8)
    assert st.diff([c]) == [c]


def test_watcher_skips_quiet_folder_row(tmp_path):
    """Leo 2026-12-11: '조용한 채팅방은 필요가 없어' - 폴더 줄은 사이트에 안 올린다(OCR '재팅방'도)."""
    posted = []

    class Api:
        def inbox(self, items):
            posted.extend(items)

        def inbox_ping(self, source):
            pass

    rows = [ChatRow("방", "질문?", "오전 9:00", 0)]
    w = InboxWatcher(Api(), lambda m: None, tmp_path / "s.json", None, reader=lambda b, l: rows,
                     now=lambda: dt.datetime(2026, 12, 7, 9, 0))
    w.check(False)
    rows = [ChatRow("조용한 재팅방", "4개의 채팅방", "오전 9:03", 3), ChatRow("방", "새 질문?", "오전 9:03", 1)]
    assert w.check(False) == 1
    assert [p["room"] for p in posted] == ["방"]


# ───── 2026-12-15 확실하지 않은 방 이름은 방을 열어 창 제목으로 ─────
class _Names:
    """room_names.KnownRooms 흉내: 정답 목록에 있으면 확실, 없으면 '(이름 확인 필요)'."""

    def __init__(self, names):
        self.names = list(names)
        self.learned = []

    def correct(self, ocr):
        return (ocr, True) if ocr in self.names else (ocr + " (이름 확인 필요)", False)

    def learn(self, title):
        self.learned.append(title)
        self.names.append(title)


GARBLED = "」 鬣ob KIM, KF 손팀장, K..."
TITLE = "Bob KIM, KF 손팀장, KF 양대리"


def _watcher(tmp_path, rows_fn, opener, names, logs=None):
    class Api:
        posted = []

        def inbox(self, items):
            Api.posted.extend(items)

    w = InboxWatcher(Api(), (logs.append if logs is not None else (lambda m: None)), tmp_path / "s.json", None,
                     reader=lambda busy, log: rows_fn(), names=names, opener=opener,
                     now=lambda: dt.datetime(2026, 12, 15, 10, 19))
    return w, Api


def test_unsure_new_room_is_opened_and_title_used(tmp_path):
    opened = []

    def opener(rows, log):
        opened.extend(r.room for r in rows)
        return [TITLE for _ in rows]

    names = _Names(["KF - 조선치킨"])
    state = {"rows": [ChatRow(GARBLED, "네", "오전 10:00", 0)]}
    logs = []
    w, Api = _watcher(tmp_path, lambda: [ChatRow(**vars(r)) for r in state["rows"]], opener, names, logs)
    assert w.check(False) == 0 and opened == []  # 첫 읽기는 기준만, 열지 않음
    state["rows"] = [ChatRow(GARBLED, "내일 출고 가능해요?", "오전 10:19", 1), ChatRow("KF - 조선치킨", "감사", "오전 10:18", 1)]
    assert w.check(False) == 2
    assert opened == [GARBLED + " (이름 확인 필요)"]  # 확실한 방(조선치킨)은 열지 않음
    assert [p["room"] for p in Api.posted] == [TITLE, "KF - 조선치킨"]
    assert names.learned == [TITLE] and any("방을 열어 확인" in m for m in logs)
    # 다음에 같은 OCR 글자가 오면 열지 않고 기억한 이름을 쓴다
    opened.clear()
    state["rows"] = [ChatRow(GARBLED, "한 박스 더요", "오전 10:30", 1)]
    assert w.check(False) == 1 and opened == [] and Api.posted[-1]["room"] == TITLE


def test_unsure_room_not_opened_while_pc_in_use_or_without_unread(tmp_path):
    opened = []

    def opener(rows, log):
        opened.extend(rows)
        return [TITLE for _ in rows]

    state = {"rows": [ChatRow(GARBLED, "a", "오전 10:00", 0)]}
    w, Api = _watcher(tmp_path, lambda: [ChatRow(**vars(r)) for r in state["rows"]], opener, _Names([]))
    w.check(False)
    state["rows"] = [ChatRow(GARBLED, "b", "오전 10:01", 1)]
    assert w.check(True) == 1 and opened == []  # PC 쓰는 중 → 열지 않고 '(이름 확인 필요)' 그대로
    assert Api.posted[-1]["room"].endswith("(이름 확인 필요)")
    state["rows"] = [ChatRow(GARBLED, "b", "오전 10:01", 0)]
    w.check(False)
    assert opened == []  # 안 읽음이 없으면(새 메시지 아님) 열지 않음


def test_wrong_room_opened_is_ignored(tmp_path):
    """그사이 목록 순서가 바뀌어 다른 방이 열리면 그 제목은 쓰지 않는다."""
    state = {"rows": [ChatRow(GARBLED, "a", "오전 10:00", 0)]}
    w, Api = _watcher(tmp_path, lambda: [ChatRow(**vars(r)) for r in state["rows"]],
                      lambda rows, log: ["KF - 조선치킨 (말라떼)" for _ in rows], _Names([]))
    w.check(False)
    state["rows"] = [ChatRow(GARBLED, "b", "오전 10:01", 1)]
    assert w.check(False) == 1
    assert Api.posted[-1]["room"].endswith("(이름 확인 필요)") and w.state.aliases == {}


def test_aliases_survive_restart(tmp_path):
    st = InboxState(rooms={}, ready=True, aliases={"k": TITLE})
    st.save(tmp_path / "s.json")
    assert InboxState.load(tmp_path / "s.json").aliases == {"k": TITLE}


def test_phone_room_names_avoid_opening_room(tmp_path):
    """폰 알림에서 온 정확한 이름이 있으면 글자 인식 이름을 그걸로 고치고 방을 열지 않는다."""
    from receivables.room_names import KnownRooms

    opened = []
    state = {"rows": [ChatRow("KF - 새고객 마트", "a", "오전 10:00", 0)]}
    w, Api = _watcher(tmp_path, lambda: [ChatRow(**vars(r)) for r in state["rows"]],
                      lambda rows, log: opened.extend(rows) or ["" for _ in rows], KnownRooms(["HANA F&B"]))
    w.api.phone_rooms = lambda: ["KF - 새고객 마트 (다바오)"]
    w.check(False)
    state["rows"] = [ChatRow("KF - 세고객 마트 (다바오)", "b", "오전 10:01", 1)]
    assert w.check(False) == 1 and opened == []
    assert Api.posted[-1]["room"] == "KF - 새고객 마트 (다바오)"


def test_phone_rooms_failure_is_quiet(tmp_path):
    def boom():
        raise RuntimeError("옛 사이트")

    w, Api = _watcher(tmp_path, lambda: [ChatRow("A", "a", "오전 10:00", 0)], None, _Names(["A"]))
    w.api.phone_rooms = boom
    assert w.check(False) == 0 and w.state.ready
