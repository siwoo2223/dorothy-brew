import json

from receivables.kakao_inbox import ChatRow
from receivables.room_names import UNSURE, KnownRooms, fix_rows, similarity

ROOMS = ["KF - K홈마트 (앙헬레스)", "KF - K CAFE (마닐라)", "KF - 조선치킨", "KF - 조선치킨 (말라떼)", "KF - 조선치킨 (클락)", "KF - KINGS FOOD", "송장방",
         "KF - 라파약국 (마닐라)", "기나글로벌"]


def test_ocr_jamo_mistake_fixed():
    k = KnownRooms(ROOMS)
    assert k.correct("KF - 조선지간") == ("KF - 조선치킨", True)  # 2026-12-10 실제로 틀린 글자
    assert k.correct("KF - 조선지간 (클락)") == ("KF - 조선치킨 (클락)", True)
    assert k.correct("KF - 라파약국 (마닐라)") == ("KF - 라파약국 (마닐라)", True)
    assert k.correct("KF - KINGS F0OD")[0] == "KF - KINGS FOOD"


def test_jamo_similarity_beats_plain():
    import difflib
    plain = difflib.SequenceMatcher(None, "조선지간", "조선치킨").ratio()
    assert similarity("조선지간", "조선치킨") >= 0.7 > plain


def test_unknown_or_ambiguous_is_flagged_not_guessed():
    k = KnownRooms(ROOMS)
    assert k.correct("필리핀 교민 장터") == ("필리핀 교민 장터" + UNSURE, False)
    name, sure = k.correct("KF - 조선치킨 (")  # 지점 이름이 잘린 경우: 어느 지점인지 모름
    assert not sure or name == "KF - 조선치킨"


def test_empty_list_keeps_ocr():
    assert KnownRooms([]).correct("아무 방") == ("아무 방", False)


def test_learn_saves_exact_titles(tmp_path):
    p = tmp_path / "names.json"
    k = KnownRooms(ROOMS, p)
    k.learn("KF - 새 거래처 (세부)")
    k.learn("KF - 새 거래처 (세부)")
    assert json.loads(p.read_text(encoding="utf-8")) == ["KF - 새 거래처 (세부)"]
    assert k.correct("KF - 새 거래저 (세부)") == ("KF - 새 거래처 (세부)", True)


def test_load_from_export_files(tmp_path):
    (tmp_path / "카카오톡" / "_전체").mkdir(parents=True)
    (tmp_path / "카카오톡" / "KF - 조선치킨.txt").write_text("", encoding="utf-8")
    (tmp_path / "카카오톡" / "_읽어보기.md").write_text("", encoding="utf-8")
    (tmp_path / "카카오톡" / "_전체" / "송장방 2026-12-12.txt").write_text("", encoding="utf-8")
    k = KnownRooms.load(tmp_path, tmp_path / "none.json")
    assert sorted(k.names) == ["KF - 조선치킨", "송장방"]


def test_fix_rows():
    rows = [ChatRow(room="KF - 조선지간"), ChatRow(room="송장방")]
    fix_rows(rows, KnownRooms(ROOMS))
    assert [r.room for r in rows] == ["KF - 조선치킨", "송장방"]


def test_truncated_name_matches_prefix():
    k = KnownRooms(ROOMS)
    assert k.correct("KF - K홈마트 (암일21...") == ("KF - K홈마트 (앙헬레스)", True)  # 2026-12-10 실제 OCR


def test_ocr_core_and_plausible_title():
    from receivables.room_names import alias_key, ocr_core, plausible_title

    garbled = "」 鬣ob KIM, KF 손팀장, K... (이름 확인 필요)"
    assert ocr_core(garbled) == "ob KIM, KF 손팀장, K"
    assert plausible_title(garbled, "Bob KIM, KF 손팀장, KF 양대리, KF 합포")
    assert not plausible_title(garbled, "KF - 조선치킨")
    assert plausible_title("KF - 조선지간", "KF - 조선치킨")
    assert alias_key("KF - 조선지간 (이름 확인 필요)") == alias_key("KF - 조선지간")
    assert not plausible_title("", "x") and not plausible_title("x", "")
