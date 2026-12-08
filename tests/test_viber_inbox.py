import datetime as dt

from receivables.kakao_inbox import InboxWatcher, parse_chat_list
from receivables.kakao_names import OcrLine
from receivables.viber_inbox import list_panel

L, W = 0, 1400  # 바이버 창 전체 너비, 목록 칸은 왼쪽 약 400px


def viber_screen():
    def row(y, name, preview, t, badge=None):
        out = [OcrLine(name, 80, y, 180, 14), OcrLine(preview, 80, y + 18, 240, 13), OcrLine(t, 340, y, 50, 12)]
        if badge:
            out.append(OcrLine(badge, 365, y + 20, 16, 12))
        return out
    return (row(100, "Mark Lalamove", "Sir arrived na po", "10:42 AM", "2")
            + row(160, "Royal Foods", "Container released", "Yesterday")
            + row(220, "KF Cebu", "ok po", "12/03/26")
            + [OcrLine("Hello sir, the container", 600, 300, 300, 14), OcrLine("11:02 AM", 1300, 300, 60, 12)])  # 오른쪽 대화창


def test_list_panel_cuts_conversation_side():
    lines, w = list_panel(viber_screen(), L, W)
    assert all(ln.x < 400 for ln in lines) and 380 < w < 400
    rows = parse_chat_list(lines, L, w)
    assert [r.room for r in rows] == ["Mark Lalamove", "Royal Foods", "KF Cebu"]
    assert rows[0].time_label == "10:42 AM" and rows[0].unread == 2
    assert rows[1].time_label == "Yesterday"


class Api:
    def __init__(self):
        self.items = []

    def inbox(self, items):
        self.items += items


def test_watcher_labels_viber(tmp_path):
    api, logs = Api(), []
    screens = [viber_screen(), viber_screen()[:3] and [OcrLine("Mark Lalamove", 80, 100, 180, 14),
               OcrLine("Sir, where to unload?", 80, 118, 240, 13), OcrLine("10:50 AM", 340, 100, 50, 12)] + viber_screen()[3:]]

    def reader(busy, log):
        lines, w = list_panel(screens.pop(0), L, W)
        return parse_chat_list(lines, L, w)

    w = InboxWatcher(api, logs.append, tmp_path / "s.json", tmp_path / "brain", reader=reader,
                     now=lambda: dt.datetime(2026, 12, 5, 14, 0), label="바이버", room_prefix="[바이버] ")
    assert w.check(False) == 0 and "바이버 새 메시지 확인을 시작" in logs[0]
    assert w.check(False) == 1
    assert api.items[0]["room"] == "[바이버] Mark Lalamove"
    text = (tmp_path / "brain" / "2026-12-05.md").read_text(encoding="utf-8")
    assert text.startswith("# PC 바이버 수신 기록") and "바이버 10:50 AM | Mark Lalamove | Sir, where to unload?" in text


def test_viber_merged_korean_time_lines():
    # 한국어 바이버: OCR 이 '방 이름 ... 오후 5:52' 를 한 줄로 붙여 읽은 경우
    from receivables.kakao_inbox import looks_like_chat_list, split_merged
    raw = [OcrLine("MARTKETING UPDATE 오후 5:52", 64, 290, 210, 13), OcrLine("제레미: File message", 64, 310, 150, 12),
           OcrLine("3", 260, 310, 10, 12),
           OcrLine("KF CEBU 오후 5:36", 64, 450, 210, 13), OcrLine("Dave [Cebu]: Ok", 64, 470, 120, 12),
           OcrLine("6", 260, 470, 10, 12),
           OcrLine("Hello sir", 600, 300, 100, 14)]
    lines, w = list_panel(split_merged(raw, 0, 476), 0, 953)
    rows = parse_chat_list(lines, 0, w)
    assert [r.room for r in rows] == ["MARTKETING UPDATE", "KF CEBU"]
    assert rows[0].time_label == "오후 5:52" and rows[0].unread == 3
    assert looks_like_chat_list(rows)


def test_choose_window_skips_hidden_overlay():
    from receivables.viber_inbox import choose_window
    cands = [
        {"hwnd": 1, "title": "ViberOverlay", "visible": False, "tool": True, "w": 3840, "h": 1080},  # 화면 전체 투명 창
        {"hwnd": 2, "title": "Rakuten Viber", "visible": True, "tool": False, "w": 953, "h": 1013},
        {"hwnd": 3, "title": "QTrayIconMessageWindow", "visible": False, "tool": False, "w": 400, "h": 400},
    ]
    assert choose_window(cands)["hwnd"] == 2
    # 트레이로 숨긴 경우: 보이는 창이 없으면 제목에 Viber 가 있는 창
    for c in cands:
        c["visible"] = False
    assert choose_window(cands)["hwnd"] == 2


def test_wide_list_when_window_narrow():
    # 2026-12-06 - 창이 좁아 목록 칸이 창의 60% 를 차지하는 경우(예전엔 50% 만 읽어 시간이 잘렸다)
    raw = [OcrLine("KF CEBU", 70, 100, 150, 14), OcrLine("Dave: ok", 70, 118, 150, 12), OcrLine("5:36 PM", 520, 100, 55, 12),
           OcrLine("Royal Foods", 70, 160, 150, 14), OcrLine("released", 70, 178, 150, 12), OcrLine("Yesterday", 500, 160, 75, 12),
           OcrLine("Hello sir", 700, 300, 100, 14), OcrLine("11:02 AM", 880, 300, 60, 12)]
    lines, w = list_panel(raw, 0, 1000)
    rows = parse_chat_list(lines, 0, w)
    assert [r.room for r in rows] == ["KF CEBU", "Royal Foods"]
    assert rows[0].time_label == "5:36 PM" and 570 < w < 590
