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
