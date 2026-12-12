import datetime as dt

from receivables.drawer_files import Card, all_expired, cards_to_get, find_text, parse_cards, parse_save_result
from receivables.kakao_names import OcrLine


def L(text, x, y):
    return OcrLine(text, x, y, 120, 11)


# 2026-12-10 실제 서랍 화면 OCR(글자 인식이 틀린 글자 그대로)
SCREEN = [
    L("2026-12", 573, 485),
    L("1209재고.x|sx", 588, 582), L("유효기간 2026-12-23", 588, 605), L("76.SSKB • 저장될", 587, 641),
    L("킹스푸드 거대저.xlsx", 764, 582), L("유효기간 2026-12-22", 764, 605), L("33.98KB • 저장됨", 763, 641),
    L("YPH-20261130_V2.0.2_P", 588, 740), L("acking_List.pdf", 588, 755), L("유효기간 2026-12-15", 588, 778),
    L("3.59KB •", 588, 814),
]


def test_parse_cards_reads_name_expiry_saved_and_check_spot():
    cards = parse_cards(SCREEN)
    assert [c.name for c in cards] == ["1209재고.x|sx", "킹스푸드 거대저.xlsx", "YPH-20261130_V2.0.2_Packing_List.pdf"]
    assert cards[0].expires == dt.date(2026, 12, 23) and cards[0].saved and cards[1].saved
    assert not cards[2].saved
    assert (cards[0].x, cards[0].y) == (588, 582 - 54)
    assert cards[2].y == 740 - 54  # 두 줄 이름은 첫 줄 기준


def test_cards_to_get_skips_saved_expired_and_picked():
    today = dt.date(2026, 12, 16)
    cs = [Card("a", dt.date(2026, 12, 20), False, 0, 0), Card("b", dt.date(2026, 12, 20), True, 0, 0),
          Card("c", dt.date(2026, 12, 15), False, 0, 0), Card("d", dt.date(2026, 12, 16), False, 0, 0),
          Card("e", None, False, 0, 0)]
    assert [c.name for c in cards_to_get(cs, today, set())] == ["a", "d"]
    assert [c.name for c in cards_to_get(cs, today, {("a", dt.date(2026, 12, 20))})] == ["d"]


def test_all_expired():
    today = dt.date(2026, 12, 10)
    assert all_expired([Card("x", dt.date(2026, 10, 14), False, 0, 0)], today)
    assert not all_expired([Card("x", dt.date(2026, 12, 10), False, 0, 0)], today)
    assert not all_expired([], today)


def test_parse_save_result():
    assert parse_save_result("저장 결과 파일 저장이 완료되었습니다. 저장 완료 : 2개 / 실패 : 0개 폴더 열기") == (2, 0)
    assert parse_save_result("저장 완료 : 5개 / 실패 : 1개") == (5, 1)
    assert parse_save_result("폴더 열기") is None
    # 2026-12-10 실제 OCR: '실패' 글자를 빠뜨림
    assert parse_save_result("저장 결과 파일 저장이 완료되었습니다. 저장 완료: 20개 / : 0개 폴더 열기") == (20, 0)


def test_find_text_tab():
    lines = [L("사진/동영상", 574, 427), L("파일", 664, 427), L("파일", 600, 700)]
    assert find_text(lines, "파일", max_y=456).x == 664


# ── 구글 드라이브 대조(2026-12-10 Leo: 저장됨 표시는 드라이브로 옮기면 사라진다) ──
from receivables.drawer_files import DriveIndex, card_size, ledger_key, norm_name, remove_duplicates


def test_card_size_fixes_ocr_digits():
    assert card_size("76.SSKB • 저장될") == int(76.55 * 1024)
    assert card_size("3.59KB •") == int(3.59 * 1024)
    assert card_size("1.2MB") == int(1.2 * 1024 ** 2)
    assert card_size("유효기간 2026-12-23") is None


def test_parse_cards_reads_size():
    cards = parse_cards(SCREEN)
    assert cards[0].size == int(76.55 * 1024) and cards[2].size == int(3.59 * 1024)


def test_norm_name_drops_copy_number_and_symbols():
    assert norm_name("킹스푸드 거래처 (1).xlsx") == norm_name("킹스푸드 거래처.xlsx")
    assert norm_name("1209재고.x|sx") == norm_name("1209재고.xlsx")


def test_drive_index_matches_card_despite_ocr_errors():
    idx = DriveIndex([("킹스푸드 거래처.xlsx", 85999), ("1209재고.xlsx", 78395)])
    ocr = Card("킹스푸드 거대저.xlsx", dt.date(2026, 12, 22), False, 0, 0, size=card_size("83.98KB"))
    assert idx.has_card(ocr)
    other = Card("킹스푸드 거래처.xlsx", dt.date(2026, 12, 22), False, 0, 0, size=card_size("12.00KB"))
    assert not idx.has_card(other)  # 이름이 같아도 크기가 다르면 다른 파일(새 버전)
    assert not idx.has_card(Card("통장.pdf", None, False, 0, 0, size=78395))  # 크기만 같고 이름이 전혀 다름
    assert not idx.has_card(Card("x", None, False, 0, 0, size=None))


def test_cards_to_get_uses_drive_and_ledger():
    today = dt.date(2026, 12, 10)
    a = Card("a.pdf", dt.date(2026, 12, 20), False, 0, 0, size=1000)
    b = Card("b.pdf", dt.date(2026, 12, 20), False, 0, 0, size=2000)
    c = Card("c.pdf", dt.date(2026, 12, 20), False, 0, 0, size=3000)
    led = {ledger_key("방", c): "2026-12-20"}
    got = cards_to_get([a, b, c], today, set(), have=lambda k: k.name == "b.pdf", ledger=led, room="방")
    assert [k.name for k in got] == ["a.pdf"]


def test_remove_duplicates(tmp_path):
    old = tmp_path / "견적서.pdf"
    old.write_bytes(b"x" * 10)
    before = {old: 10}
    dup = tmp_path / "킹스푸드 거래처 (1).xlsx"
    dup.write_bytes(b"y" * 20)
    new = tmp_path / "새파일.xlsx"
    new.write_bytes(b"z" * 30)
    idx = DriveIndex([("킹스푸드 거래처.xlsx", 20)])
    removed, kept = remove_duplicates(before, {old: 10, dup: 20, new: 30}, idx)
    assert removed == 1 and not dup.exists() and kept == [new] and old.exists()
    assert idx.has_exact("새파일.xlsx", 30)  # 남긴 파일은 목록에 더해 같은 밤 다른 방의 같은 파일도 거른다


# ── 사진/동영상 탭(2026-12-10) ──
import numpy as np

from receivables.drawer_files import THUMB_PITCH, THUMB_SIZE, find_thumbs, measure_shift, tab_count, thumb_selected, tab_point


def test_tab_point_from_merged_line():
    lines = [L("KF - KINGS FOOD 〉", 3113, 358), L("사진/동영상 파일 링크", 3113, 399), L("27개", 3608, 399)]
    assert tab_point(lines, "사진", 456) == (3113 + 35, 399 + 11 / 2)
    assert tab_point(lines, "파일", 456)[0] == 3113 + 103
    assert tab_count(lines, 456) == 27
    assert tab_count([L("1,204개", 3600, 399)], 456) == 1204


def test_tab_point_separate_words():
    lines = [L("사진/동영상", 3113, 399), L("파일", 3200, 399)]
    assert tab_point(lines, "파일", 456)[0] == 3200 + 60  # w=120 의 가운데


def _grid(height=400, rows_top=(22, 154), cols=3, partial_bottom=True):
    """흰 바탕에 연회색 테두리 썸네일을 그린 가짜 사진 칸."""
    g = np.full((height, 3 * THUMB_PITCH), 255, dtype=np.int16)
    g[5:15, 0:45] = 80  # '2026-12' 같은 날짜 글자(썸네일 아님)
    for top in rows_top:
        for c in range(cols):
            x = c * THUMB_PITCH
            g[top:top + THUMB_SIZE, x:x + THUMB_SIZE] = 230
            g[top + 10:top + 100, x + 10:x + 100] = 120
    if partial_bottom:
        g[height - 40:height, 0:THUMB_SIZE] = 230  # 아래가 잘린 썸네일 - 세지 않음
    return g


def test_find_thumbs_full_only_in_order():
    t = find_thumbs(_grid())
    assert t == [(0, 22), (1, 22), (2, 22), (0, 154), (1, 154), (2, 154)]


def test_find_thumbs_partial_last_row():
    t = find_thumbs(_grid(rows_top=(22,), cols=2, partial_bottom=False))
    assert t == [(0, 22), (1, 22)]


def test_find_thumbs_white_receipt():
    """가운데가 거의 흰 썸네일(영수증)도 테두리만 있으면 하나로 센다."""
    g = np.full((300, 3 * THUMB_PITCH), 255, dtype=np.int16)
    top = 40
    g[top, 0:THUMB_SIZE] = g[top + THUMB_SIZE - 1, 0:THUMB_SIZE] = 236
    g[top:top + THUMB_SIZE, 0] = g[top:top + THUMB_SIZE, THUMB_SIZE - 1] = 236
    for y in range(top + 10, top + 110, 25):
        g[y:y + 3, 10:90] = 60  # 띄엄띄엄 있는 글자 줄
    assert find_thumbs(g) == [(0, top)]


def test_thumb_selected_needs_all_four_sides():
    g = _grid(rows_top=(22,), cols=2, partial_bottom=False)
    x = THUMB_PITCH  # 두 번째 칸: 네 변 굵은 검은 테두리(골라짐)
    g[22:22 + 3, x:x + THUMB_SIZE] = g[22 + THUMB_SIZE - 3:22 + THUMB_SIZE, x:x + THUMB_SIZE] = 50
    g[22:22 + THUMB_SIZE, x:x + 3] = g[22:22 + THUMB_SIZE, x + THUMB_SIZE - 3:x + THUMB_SIZE] = 50
    g[22:22 + THUMB_SIZE, 0:3] = g[22:22 + THUMB_SIZE, THUMB_SIZE - 3:THUMB_SIZE] = 20  # 첫 칸: 좌우만 검음(휴대폰 캡처)
    assert thumb_selected(g, 1, 22)
    assert not thumb_selected(g, 0, 22)


def test_measure_shift():
    rng = np.random.default_rng(1)
    content = rng.integers(0, 255, size=(900, 50)).astype(np.int16)
    a, b = content[0:380], content[130:510]
    assert measure_shift(a, b) == 130
    assert measure_shift(a, a) == 0
    assert measure_shift(a, rng.integers(0, 255, size=(380, 50)).astype(np.int16)) is None


def test_is_all_row():
    from receivables.drawer_files import is_all_row
    assert is_all_row("전체") and is_all_row("전제 (이름 확인 필요)") and is_all_row("전 체")
    assert is_all_row("전채", 0)
    assert not is_all_row("전기", 5)  # 사람 수가 있으면 진짜 방
    assert not is_all_row("KF - KINGS FOOD", 8)


def test_disk_low_stops_under_threshold():
    from collections import namedtuple
    from pathlib import Path

    from receivables.drawer_files import disk_low
    U = namedtuple("U", "total used free")
    gb = 1024 ** 3
    frees = {"C:\\": 0.8 * gb, "G:\\x": 50 * gb}
    usage = lambda p: U(0, 0, frees[p])
    assert disk_low([Path("G:\\x")], 3, usage) is None
    msg = disk_low([Path("G:\\x"), Path("C:\\")], 3, usage)
    assert msg and "0.8GB" in msg

    def broken(p):
        raise OSError("드라이브 없음")
    assert disk_low([Path("Z:\\")], 3, broken) is None  # 못 재면 막지 않는다
