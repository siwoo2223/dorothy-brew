"""2026-12-15 - 글자 인식이 시각을 틀리게 읽어 채팅 목록을 못 알아보던 것, 남은 검색 결과 화면."""
from receivables.kakao_inbox import (fix_time_text, fix_times, is_time_label, leftover_search, looks_like_chat_list,
                                     parse_chat_list, split_merged)
from receivables.kakao_names import OcrLine
from receivables.viber_inbox import choose_window, list_panel


def test_misread_times_are_restored():
    for raw, want in [("오후 951", "오후 9:51"), ("오구 705", "오후 7:05"), ("오수 659", "오후 6:59"),
                      ("오후 2•24", "오후 2:24"), ("오전 1106", "오전 11:06"), ("구/ 오후 859", "구/ 오후 8:59"),
                      ("오후 9:05", "오후 9:05")]:
        assert fix_time_text(raw) == want
    assert is_time_label("2026•09-03")


def test_other_text_is_left_alone():
    for t in ("오후 9", "오후 1399", "오전 1375", "내일은 오후 330", "951", "오후 배송", "오수정 1234"):
        assert fix_time_text(t) == t


def test_viber_list_with_misread_times():
    # 실제 실패 화면과 같은 배치(이름·내용은 바꿈): 시각 넷 모두 콜론이 없거나 '후'가 틀림
    raw = []
    for i, (name, t) in enumerate([("가 방", "오후 7•24"), ("나 방", "오구 705"), ("다 방", "오수 659"), ("라 방", "오후 330")]):
        y = 470 + i * 73
        raw += [OcrLine(name, 81, y, 60, 11), OcrLine("Photo message", 82, y + 19, 95, 15), OcrLine(t, 246, y, 43, 10)]
    raw.append(OcrLine("오후 536", 900, 193, 51, 11))  # 오른쪽 대화창의 시각
    lines, w = list_panel(split_merged(fix_times(raw), 0, 1548), 0, 1936)
    rows = parse_chat_list(lines, 0, w)
    assert w < 300 and looks_like_chat_list(rows)
    assert [(r.room, r.time_label) for r in rows] == [("가 방", "오후 7:24"), ("나 방", "오후 7:05"),
                                                     ("다 방", "오후 6:59"), ("라 방", "오후 3:30")]


def test_leftover_search_only_when_results_are_showing():
    lst = (1, "EVA_VH_ListControl_Dblclk", "SearchListCtrl_0x1", 330)
    box = (2, "Edit", "", 143)
    assert leftover_search([lst, box]) == 2
    assert leftover_search([(1, "EVA_VH_ListControl_Dblclk", "ChatRoomListCtrl_0x1", 330), box]) == 0
    assert leftover_search([(1, lst[1], lst[2], 0), box]) == 0
    assert leftover_search([lst]) == 0


def test_tray_helper_window_is_never_the_viber_window():
    tray = {"hwnd": 1, "title": "QTrayIconMessageWindow", "visible": False, "tool": False, "w": 1440, "h": 753}
    main = {"hwnd": 2, "title": "Rakuten Viber", "visible": False, "tool": False, "w": 1000, "h": 700}
    assert choose_window([tray]) is None
    assert choose_window([tray, main])["hwnd"] == 2
