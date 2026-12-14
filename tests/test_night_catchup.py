"""밀린 날 채우기(2026-12-14) - 실패한 밤은 끝남이 아니다 / 방별 '어느 날까지' / 넓혀 보기 / 두 번 안 적기."""
import datetime as dt
import json

import receivables.night_read as nr
from receivables.kakao_inbox import ChatRow
from receivables.night_read import (DayBook, NightReader, ReadResult, RoomState, audit_backfill, catchup_since,
                                    catchup_text, day_section, days_to_write, export_saved_at, export_title,
                                    failed_days, find_default_export, has_section, label_day, may_retry, needs_export,
                                    normalise_export, note_failed, page_cap, past_since, prune_failed, same_room,
                                    save_full, seed_from_full, seed_text, skip_failed, split_days, write_room_days)

D = dt.date


def export(saved_at: str, title: str = "KF - 우리우리(세부)") -> str:
    return f"""{title} 님과 카카오톡 대화
저장한 날짜 : {saved_at}

--------------- 2026년 12월 9일 수요일 ---------------
[우리우리] [오후 12:30] {title} 방의 첫 말
[우리우리] [오후 12:36] 9일 말
--------------- 2026년 12월 11일 금요일 ---------------
[우리우리] [오후 2:16] 11일 말
둘째 줄

[KF 양대리] [오후 2:20] 사진
--------------- 2026년 12월 13일 일요일 ---------------
[우리우리] [오후 3:00] 13일 말
--------------- 2026년 12월 14일 월요일 ---------------
[우리우리] [오전 12:10] 14일 새벽 말
"""


# ── txt 읽기 ──
def test_normalise_export_fixes_doubled_cr():
    assert normalise_export("a\r\r\nb\r\nc\n") == "a\nb\nc\n"


def test_export_header():
    text = export("2026-12-14 00:42:37")
    assert export_saved_at(text) == dt.datetime(2026, 12, 14, 0, 42, 37)
    assert export_saved_at(text.replace("\n", "\r\r\n")) == dt.datetime(2026, 12, 14, 0, 42, 37)
    assert export_saved_at("그냥 글\n둘째 줄") is None
    assert export_title(text) == "KF - 우리우리(세부)"
    assert export_title("\ufeff" + text) == "KF - 우리우리(세부)"
    assert export_title("", "파일이름") == "파일이름"


def test_split_days_agrees_with_day_section():
    text = export("2026-12-14 00:42:37")
    days = split_days(text)
    assert sorted(days) == [D(2026, 12, 9), D(2026, 12, 11), D(2026, 12, 13), D(2026, 12, 14)]
    for day, lines in days.items():
        assert lines == day_section(text, day)
    assert days[D(2026, 12, 11)] == ["[우리우리] [오후 2:16] 11일 말", "둘째 줄", "", "[KF 양대리] [오후 2:20] 사진"]
    assert split_days(text.replace("\n", "\r\r\n")) == days  # 예전 _전체 파일의 줄 끝
    assert split_days(text.replace("\n", "\r\n")) == days


def test_days_to_write_never_includes_export_day():
    s = split_days(export("2026-12-14 00:42:37"))
    upto = D(2026, 12, 13)
    assert days_to_write(s, None, D(2026, 12, 10), upto) == [D(2026, 12, 11), D(2026, 12, 13)]  # 처음 보는 방: floor 부터
    assert days_to_write(s, D(2026, 12, 11), D(2026, 12, 13), upto) == [D(2026, 12, 13)]  # 아는 방: 적은 날 다음부터
    assert days_to_write(s, D(2026, 12, 8), D(2026, 12, 13), upto) == [D(2026, 12, 9), D(2026, 12, 11), D(2026, 12, 13)]
    assert days_to_write(s, D(2026, 12, 13), D(2026, 12, 1), upto) == []


def test_has_section_exact_title_only(tmp_path):
    nr.append_room(tmp_path, D(2026, 12, 13), "KF - A", ["[a] [오후 1:00] hi", "## KF - 가짜", "", "```"], "카톡")
    text = (tmp_path / "2026-12-13.md").read_text(encoding="utf-8")
    assert has_section(text, "KF - A") and has_section(text.replace("\n", "\r\n"), "KF - A")
    assert not has_section(text, "KF - A (세부)") and not has_section(text, "KF")
    assert not has_section("", "KF - A")
    nr.append_room(tmp_path, D(2026, 12, 13), "KF - A (세부)", ["x"], "카톡")
    text = (tmp_path / "2026-12-13.md").read_text(encoding="utf-8")
    assert has_section(text, "KF - A (세부)") and has_section(text, "KF - A")


# ── 목록 글자 ──
def test_label_day():
    today = D(2026, 12, 14)
    for clock in ("오후 3:08", "3:08 PM", "오전 12;05", "12.04", "오늘", "Today"):
        assert label_day(clock, today) == today
    assert label_day("어제", today) == D(2026, 12, 13) and label_day("Yesterday", today) == D(2026, 12, 13)
    assert label_day("그저께", today) == D(2026, 12, 12)
    assert label_day("2026-12-09", today) == D(2026, 12, 9)
    assert label_day("2026. 12. 9.", today) == D(2026, 12, 9)
    assert label_day("12월 4일", today) == D(2026, 12, 4)
    assert label_day("12월 28일", D(2027, 1, 3)) == D(2026, 12, 28)  # 해가 바뀐 뒤
    for junk in ("", "ㅁㄴㅇ", "2026-13-40", "월요일", "KF"):
        assert label_day(junk, today) is None


def test_needs_export():
    y, since = D(2026, 12, 13), D(2026, 12, 13)
    assert needs_export(D(2026, 12, 13), None, since, y)  # 처음 보는 방, 어제 대화
    assert needs_export(D(2026, 12, 14), D(2026, 12, 12), since, y)  # 오늘 시각 글자, 어제 몫을 아직 안 적음
    assert not needs_export(D(2026, 12, 14), D(2026, 12, 13), since, y)  # 오늘 새벽 대화뿐 - 어제까지 이미 적음
    assert not needs_export(D(2026, 12, 13), D(2026, 12, 13), since, y)  # 이미 어제까지 적은 방(다시 열지 않음)
    assert not needs_export(D(2026, 12, 10), None, since, y)  # 되짚는 범위보다 예전
    assert not needs_export(None, None, since, y)  # 시간 글자를 못 읽음
    wide = D(2026, 12, 9)  # 밤을 놓쳐 넓혀 볼 때
    assert needs_export(D(2026, 12, 10), None, wide, y) and needs_export(D(2026, 12, 10), D(2026, 12, 9), wide, y)
    assert not needs_export(D(2026, 12, 10), D(2026, 12, 13), wide, y)  # 전체 백업으로 13일까지 적힌 방


def test_past_since():
    today, since = D(2026, 12, 14), D(2026, 12, 10)
    old = [ChatRow("고정방", time_label="2026-11-02"), ChatRow("A", time_label="오후 3:00"),
           ChatRow("B", time_label="2026-12-09"), ChatRow("C", time_label="2026-12-08")]
    assert not past_since(old, 0, since, today)  # 첫 쪽은 한 쪽 더
    assert past_since(old, 1, since, today)
    assert not past_since(old[:3], 1, since, today)  # 아래 두 줄 중 하나가 아직 범위 안
    assert not past_since([ChatRow("A", time_label="2026-12-01"), ChatRow("B", time_label="ㅁㅁ")], 1, since, today)
    assert not past_since([ChatRow("A", time_label="2026-12-01"), ChatRow("B")], 1, since, today)  # 글자 있는 줄이 하나뿐


def test_catchup_since_and_page_cap():
    today = D(2026, 12, 14)
    assert catchup_since(D(2026, 12, 12), [], today, 7) == D(2026, 12, 13)  # 평소: 어제만
    assert catchup_since(D(2026, 12, 9), [], today, 7) == D(2026, 12, 10)  # 사흘 놓침
    assert catchup_since(None, [], today, 7) == D(2026, 12, 7)  # 처음: 일주일
    assert catchup_since(D(2026, 11, 20), [], today, 7) == D(2026, 12, 7)  # 아무리 밀려도 7일
    assert catchup_since(D(2026, 12, 12), [D(2026, 12, 11)], today, 7) == D(2026, 12, 11)  # 실패한 방이 당김
    assert catchup_since(D(2026, 12, 12), [D(2026, 11, 1)], today, 7) == D(2026, 12, 7)
    assert catchup_since(D(2026, 12, 13), [], today, 7) == D(2026, 12, 13)  # 어제보다 뒤로 가지 않음
    assert page_cap(0) == 40 and page_cap(3) == 85 and page_cap(30) == 150


def test_same_room():
    assert same_room("KF - 조선치킨", "KF - 조선치킨")
    assert same_room("KF - 조선지간 (말라떼)", "KF - 조선치킨 (말라떼)")  # OCR 이 비슷한 글자로 읽음
    assert same_room("KF - K홈마트 (암일21...", "KF - K홈마트 (암일21 지점)")  # 목록에서 잘린 이름
    assert same_room("KF - 조선치킨 (이름 확인 필요)", "KF - 조선치킨")
    assert not same_room("KF - 우리식당 (마닐라)", "KF - 한강마트 (마닐라)")  # 한 줄 밀려 옆 방이 열림
    assert not same_room("네 내일 오전에 보내드릴게요", "KF - 조선치킨")  # 미리보기 줄을 이름으로 읽음
    assert not same_room("", "KF - 조선치킨")


# ── 날짜 파일에 적기 ──
def test_write_room_days_fills_all_days_once(tmp_path):
    rooms = RoomState(tmp_path / "rooms.json")
    book = DayBook(tmp_path)
    floor = D(2026, 12, 7)
    text = export("2026-12-14 00:42:37")
    now = dt.datetime(2026, 12, 14, 0, 43)
    assert write_room_days(book, "KF - 우리우리(세부)", text, rooms, floor, now) == [D(2026, 12, 9), D(2026, 12, 11), D(2026, 12, 13)]
    assert rooms.through("KF - 우리우리(세부)") == D(2026, 12, 13)
    assert not (tmp_path / "2026-12-14.md").exists()  # 저장한 그 날은 아직 끝나지 않은 날
    before = {p.name: p.read_bytes() for p in tmp_path.glob("*.md")}
    assert write_room_days(book, "KF - 우리우리(세부)", text, rooms, floor, now) == []  # 같은 txt 를 다시 - 아무것도 안 적음
    assert write_room_days(DayBook(tmp_path), "KF - 우리우리(세부)", text, RoomState(tmp_path / "없음.json"), floor, now) == []
    assert before == {p.name: p.read_bytes() for p in tmp_path.glob("*.md")}  # 상태 파일을 잃어도 두 번 안 적음
    later = export("2026-12-15 00:10:00")  # 다음 날 다시 열면 14일 몫만
    assert write_room_days(book, "KF - 우리우리(세부)", later, rooms, floor, now) == [D(2026, 12, 14)]
    assert "14일 새벽 말" in (tmp_path / "2026-12-14.md").read_text(encoding="utf-8")
    assert (tmp_path / "2026-12-13.md").read_text(encoding="utf-8").count("## KF - 우리우리(세부)") == 1


def test_write_room_days_keeps_existing_file_and_other_rooms(tmp_path):
    day = D(2026, 12, 13)
    nr.append_room(tmp_path, day, "KF - 우리우리(세부)", ["예전 도우미가 적은 줄"], "카톡")  # 고치기 전에 적힌 파일
    old = (tmp_path / "2026-12-13.md").read_bytes()
    rooms = RoomState(tmp_path / "rooms.json")
    book = DayBook(tmp_path)
    now = dt.datetime(2026, 12, 14, 1, 0)
    assert write_room_days(book, "KF - 우리우리(세부)", export("2026-12-14 00:42:37"), rooms, day, now) == []
    assert write_room_days(book, "KF - 다른방", export("2026-12-14 00:50:00", "KF - 다른방"), rooms, day, now) == [day]
    new = (tmp_path / "2026-12-13.md").read_bytes()
    assert new.startswith(old) and new.decode("utf-8").count("## KF - 우리우리(세부)") == 1  # 덧붙이기만
    # 저장한 날짜 줄이 없으면 지금 시각을 쓴다
    assert write_room_days(book, "방3", "--- 2026년 12월 13일 일요일 ---\n[a] hi\n", rooms, day, now) == [day]


def test_room_state_round_trip_and_alias(tmp_path):
    path = tmp_path / "rooms.json"
    path.write_text("{깨진 파일", encoding="utf-8")
    rooms = RoomState(path)
    assert rooms.through("없는 방") is None and rooms.covered is None
    rooms.set_through("KF - 조선치킨", D(2026, 12, 13))
    rooms.set_through("KF - 조선치킨", D(2026, 12, 10))  # 뒤로 가지 않는다
    rooms.add_name("KF - 조선치킨", "KF - 조선지간")
    rooms.data["covered_through"] = "2026-12-13"
    rooms.save()
    again = RoomState(path)
    assert again.through("KF - 조선치킨") == D(2026, 12, 13) and again.covered == D(2026, 12, 13)
    assert again.through_of("KF - 조선지간") == D(2026, 12, 13) and again.title_of("KF - 조선지간") == "KF - 조선치킨"
    assert again.through_of("모르는 이름") is None
    path.write_text(json.dumps({"rooms": [], "failed": 3}), encoding="utf-8")  # 모양이 이상해도 읽는다
    assert RoomState(path).data["rooms"] == {} and RoomState(path).data["failed"] == {}


def test_seed_from_full_fills_missing_days_once(tmp_path):
    full, daily = tmp_path / "_전체", tmp_path / "_대화"
    full.mkdir()
    with (full / "KF - 우리우리(세부).txt").open("w", encoding="utf-8", newline="") as f:
        f.write(export("2026-12-14 03:50:00").replace("\n", "\r\r\n"))  # 예전 파일의 줄 끝
    (full / "KF_ 방_둘.txt").write_text(export("2026-12-13 00:03:00", "KF_ 방_둘"), encoding="utf-8")
    (full / "KF_ 방_둘 2026-12-14.txt").write_text(export("2026-12-14 00:42:00", "KF_ 방_둘"), encoding="utf-8")
    nr.append_room(daily, D(2026, 12, 13), "KF - 우리우리(세부)", ["어젯밤 읽기가 이미 적은 줄"], "카톡")
    rooms = RoomState(tmp_path / "rooms.json")
    days, files, errors = seed_from_full(full, DayBook(daily), rooms, D(2026, 12, 14), 7, titles=["KF: 방/둘"])
    assert (files, errors) == (3, 0)
    assert days == {D(2026, 12, 9): 2, D(2026, 12, 11): 2, D(2026, 12, 13): 1}  # 13일: 이미 있던 방은 다시 안 적음
    assert rooms.through("KF - 우리우리(세부)") == D(2026, 12, 13)
    assert rooms.through("KF: 방/둘") == D(2026, 12, 13)  # 파일 이름이 아니라 정확한 창 제목으로, 늦게 받은 파일 기준
    assert rooms.through_of("KF_ 방_둘") == D(2026, 12, 13)
    d11 = (daily / "2026-12-11.md").read_text(encoding="utf-8")
    assert d11.count("## KF: 방/둘") == 1 and "\n\n\n[KF 양대리]" not in d11  # 줄 사이에 빈 줄이 끼지 않음
    assert not (daily / "2026-12-14.md").exists()
    before = {p.name: p.read_bytes() for p in daily.glob("*.md")}
    assert seed_from_full(full, DayBook(daily), rooms, D(2026, 12, 14), 7, titles=["KF: 방/둘"])[0] == {}  # 다시 해도 그대로
    assert before == {p.name: p.read_bytes() for p in daily.glob("*.md")}
    assert "12/13 1개 방" in seed_text(days, files) and "카톡 창은 열지 않음" in seed_text(days, files)
    assert "보탤 것이 없음" in seed_text({}, 3) and "못 읽은 파일 2개" in seed_text({}, 3, 2)


# ── 전체 백업 ──
def test_save_full_third_time_does_not_overwrite_and_keeps_line_ends(tmp_path):
    day = D(2026, 12, 14)
    a = save_full(tmp_path, "방", "첫째\r\n줄\r\n", day)
    b = save_full(tmp_path, "방", "둘째", day)
    c = save_full(tmp_path, "방", "셋째", day)
    assert len({a, b, c}) == 3 and c.name == "방 2026-12-14 2.txt"
    assert a.read_bytes() == "첫째\r\n줄\r\n".encode("utf-8") and b"\r\r\n" not in a.read_bytes()
    assert b.read_text(encoding="utf-8") == "둘째" and c.read_text(encoding="utf-8") == "셋째"


def test_audit_backfill_keeps_only_names_with_file():
    saved = ["KF - 조선치킨", "KF - 조선치간", "KF: 방/둘", "KF - 한강마트 (마닐라)", "KF - 우리식당 (마닐라)",
             "네 내일 보내드릴게요", ".", "KF - 다시받은방"]
    stems = {"KF - 조선치킨", "KF_ 방_둘", "KF - 우리식당 (마닐라)", ".", "KF - 다시받은방 2026-12-14"}
    keep, again = audit_backfill(saved, stems)
    assert keep == ["KF - 조선치킨", "KF - 조선치간", "KF: 방/둘", "KF - 우리식당 (마닐라)", ".", "KF - 다시받은방"]
    assert again == ["KF - 한강마트 (마닐라)", "네 내일 보내드릴게요"]  # 파일이 없는 이름은 다시 열어 본다


def test_find_default_export(tmp_path):
    import os
    old = tmp_path / "KakaoTalk_20261214_0107_52_763_group.txt"
    new = tmp_path / "KakaoTalk_20261215_0010_01_001_group.txt"
    other = tmp_path / "1765000000000.txt"
    for p in (old, new, other):
        p.write_text("x", encoding="utf-8")
    os.utime(old, (1000, 1000))
    os.utime(new, (2000, 2000))
    os.utime(other, (2000, 2000))
    assert find_default_export(tmp_path, 1500) == new  # 저장 창을 띄운 뒤 생긴 것만, 예전에 남은 파일은 아님
    assert find_default_export(tmp_path, 2500) is None
    assert find_default_export(tmp_path / "없는폴더", 0) is None


# ── 실패한 방 ──
def test_failed_rooms_retry_then_give_up():
    failed: dict = {}
    n1, n2, n3, n4 = D(2026, 12, 14), D(2026, 12, 15), D(2026, 12, 16), D(2026, 12, 17)
    note_failed(failed, "KF - A", D(2026, 12, 13), "no_file", n1)
    note_failed(failed, "KF - A", D(2026, 12, 13), "no_file", n1)  # 같은 밤에 또 실패해도 한 번
    assert failed["KF - A"]["n"] == 1 and skip_failed(failed["KF - A"], n1) and not skip_failed(failed["KF - A"], n2)
    assert not skip_failed(None, n1)
    assert failed_days(failed, n2) == [D(2026, 12, 13)]
    note_failed(failed, "KF - A", D(2026, 12, 14), "no_dialog", n2)
    note_failed(failed, "KF - A", D(2026, 12, 15), "no_dialog", n3)
    assert failed["KF - A"]["since"] == "2026-12-13" and failed["KF - A"]["n"] == 3
    assert skip_failed(failed["KF - A"], n4) and failed_days(failed, n4) == []  # 3밤 실패 - 더 열지 않고, 범위도 안 당김
    note_failed(failed, "미리보기 줄", D(2026, 12, 13), "other_room", n1)
    prune_failed(failed, n2)
    assert "미리보기 줄" in failed  # 다음 밤 한 번은 다시 확인
    prune_failed(failed, n3)
    assert "미리보기 줄" not in failed and "KF - A" in failed
    prune_failed(failed, D(2026, 12, 25))
    assert failed == {}  # 되짚는 범위를 벗어나면 지움


def test_may_retry():
    now = dt.datetime(2026, 12, 14, 1, 0)
    assert may_retry(0, None, now)
    assert not may_retry(1, now + dt.timedelta(minutes=30), now) and may_retry(1, now - dt.timedelta(minutes=1), now)
    assert not may_retry(3, None, now)


# ── 결과 한 줄 ──
def test_catchup_text():
    day = D(2026, 12, 13)
    ok = ReadResult(saved=9, opened=9, days={D(2026, 12, 13): 9, D(2026, 12, 12): 2}, complete=True, since=D(2026, 12, 10))
    assert catchup_text(ok, day) == "카톡 9개 방 저장(12/13 9개 방, 12/12 2개 방) · 밀린 날 12/10부터 되짚음"
    assert catchup_text(ReadResult(complete=True, since=day), day) == "카톡 0개 방 저장 - 새로 남길 대화가 있는 방이 없음"
    bad = ReadResult(saved=3, days={day: 3}, full=1, failed=["KF - A", "KF - B"], gave_up=["댓글 모아보기"], mismatch=2,
                     no_time=4, complete=False, why="cap", since=day, gap_days=5)
    text = catchup_text(bad, day)
    for part in ("카톡 3개 방 저장(12/13 3개 방)", "5일이 더 밀려", "전체 백업에 없던 방 1개", "실패 2개 방(다음 밤에 다시): KF - A, KF - B",
                 "그만둔 방 1개: 댓글 모아보기", "다른 줄 2개", "건너뛴 줄 4개", "다 못 봄(하룻밤 한도"):
        assert part in text, part
    assert "다 못 봄(밤 읽기 시간이 끝남)" in catchup_text(ReadResult(why="time"), day)


# ── NightReader: 실패한 밤은 끝남이 아니다 ──
def reader(tmp_path, monkeypatch, now):
    raw = tmp_path / "raw"
    raw.mkdir(exist_ok=True)
    monkeypatch.setenv("KF_BRAIN_RAW_DIR", str(raw))
    monkeypatch.delenv("KF_NIGHT_READ_AT", raising=False)
    monkeypatch.delenv("KF_NIGHT_READ_END", raising=False)
    logs: list[str] = []
    r = NightReader(logs.append, now=lambda: now[0])
    r.state = nr.NightState(tmp_path / "s.json")
    r.backfill = nr.BackfillState(tmp_path / "b.json")
    r.rooms = RoomState(tmp_path / "rooms.json")
    return r, raw, logs


def test_failed_night_is_not_done_and_retries_three_times(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 14, 0, 0)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    day = D(2026, 12, 13)
    calls = {"kakao": 0, "viber": 0}

    def kakao(*a, **k):
        calls["kakao"] += 1
        raise RuntimeError("첫 방에서 '대화 내용 저장' 창이 뜨지 않았습니다(Ctrl+S).")

    def viber(*a, **k):
        calls["viber"] += 1
        return 2

    monkeypatch.setattr(nr, "kakao_read", kakao)
    monkeypatch.setattr(nr, "viber_read", viber)
    assert r.due() == day
    r.run(day, tick=lambda: 0)
    d = r.state.day(day)
    assert not d["kakao_done"] and d["kakao_status"] == "failed" and d["kakao_tries"] == 1 and "RuntimeError" in d["kakao_error"]
    assert d["viber_done"] and d["viber_status"] == "ok"
    assert r.due() is None  # 1시간 쉰다 - 그 사이 서랍·전체 백업이 차례를 얻는다
    now[0] = dt.datetime(2026, 12, 14, 0, 59)
    assert r.due() is None
    now[0] = dt.datetime(2026, 12, 14, 1, 1)
    assert r.due() == day
    r.run(day, tick=lambda: 0)
    now[0] = dt.datetime(2026, 12, 14, 2, 5)
    assert r.due() == day
    r.run(day, tick=lambda: 0)
    now[0] = dt.datetime(2026, 12, 14, 3, 30)
    assert r.due() is None and calls == {"kakao": 3, "viber": 1}  # 3번까지만(방을 밤새 열지 않는다)
    assert not r.state.day(day)["kakao_done"]  # 그래도 '끝남'은 아니다
    saved = json.loads((tmp_path / "s.json").read_text(encoding="utf-8"))["2026-12-13"]
    assert saved["kakao"] == [] and saved["kakao_done"] is False and saved["viber_done"] is True  # 예전 도우미도 읽는 모양
    text = (raw / "카카오톡" / "_대화" / "2026-12-13.md").read_text(encoding="utf-8")
    assert text.count("카톡 실패 - RuntimeError") == 3 and "1번째 실패 - 60분 뒤 다시 해 봄" in text
    assert "3번째 실패 - 오늘 밤은 더 하지 않음, 다음 밤에 이 날까지 되짚어 채움" in text
    # 도우미가 다시 켜져도(자동 업데이트) 횟수는 남아 있다
    r2, _raw, _logs = reader(tmp_path, monkeypatch, now)
    assert r2.due() is None


def test_viber_failure_is_not_done_either(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 14, 0, 0)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    day = D(2026, 12, 13)
    monkeypatch.setattr(nr, "kakao_read", lambda *a, **k: ReadResult(saved=1, days={day: 1}, complete=True, since=day))

    def viber(*a, **k):
        raise nr.NotOpen("바이버 창을 찾지 못함")

    monkeypatch.setattr(nr, "viber_read", viber)
    r.run(day, tick=lambda: 0)
    d = r.state.day(day)
    assert d["kakao_done"] and d["kakao_status"] == "ok"
    assert not d["viber_done"] and d["viber_status"] == "failed" and d["viber_tries"] == 1
    assert any("카톡 밤 읽기 결과(2026-12-13): 카톡 1개 방 저장(12/13 1개 방)" in x for x in logs)
    assert r.due() is None
    now[0] = dt.datetime(2026, 12, 14, 1, 5)
    assert r.due() == day  # 바이버만 다시


def test_partial_night_reports_and_keeps_watermark(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 14, 0, 0)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    day = D(2026, 12, 13)
    monkeypatch.setattr(nr, "viber_read", lambda *a, **k: 0)
    monkeypatch.setattr(nr, "kakao_read", lambda *a, **k: ReadResult(saved=120, opened=120, why="cap", since=D(2026, 12, 7)))
    r.run(day, tick=lambda: 0)
    d = r.state.day(day)
    assert d["kakao_done"] and d["kakao_status"] == "partial" and r.rooms.covered is None  # 오늘 밤 몫은 끝, 다음 밤이 이어받음
    assert any("다 못 봄(하룻밤 한도" in x for x in logs)
    # 목록 글자를 못 읽은 밤은 실패처럼 다시 해 본다
    now2 = [dt.datetime(2026, 12, 15, 0, 0)]
    r2, _raw, _logs = reader(tmp_path, monkeypatch, now2)
    monkeypatch.setattr(nr, "kakao_read", lambda *a, **k: ReadResult(why="blank", since=day))
    r2.run(D(2026, 12, 14), tick=lambda: 0)
    d2 = r2.state.day(D(2026, 12, 14))
    assert not d2["kakao_done"] and d2["kakao_tries"] == 1


def test_missing_brain_folder_marks_nothing_done(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 14, 0, 0)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    monkeypatch.setenv("KF_BRAIN_RAW_DIR", str(tmp_path / "없는 드라이브"))
    day = D(2026, 12, 13)
    r.run(day, tick=lambda: 0)
    d = r.state.day(day)
    assert not d["kakao_done"] and not d["viber_done"]
    assert r.due() is None  # 잠시 쉬었다가
    now[0] = dt.datetime(2026, 12, 14, 1, 1)
    assert r.due() == day  # 드라이브가 돌아왔는지 다시 본다


def test_old_state_file_loads_and_old_failed_days_do_not_block(tmp_path, monkeypatch):
    # 고치기 전 도우미가 남긴 모양: 실패한 밤이 kakao_done=true, 방 0개
    old = {f"2026-12-{n:02d}": {"kakao": [], "viber": [], "kakao_done": True, "viber_done": True} for n in range(9, 13)}
    (tmp_path / "s.json").write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")
    (tmp_path / "b.json").write_text(json.dumps({"saved": ["KF - 조선치킨"], "ads": [], "finished": True}), encoding="utf-8")
    now = [dt.datetime(2026, 12, 14, 0, 0)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    assert r.due() == D(2026, 12, 13) and not r.backfill_due()
    # 방별 기록이 아직 없으면 일주일 전부터 되짚는다 → 12-09~12-12 가 다시 채워진다
    assert catchup_since(r.rooms.covered, [], now[0].date()) == D(2026, 12, 7)


def test_run_seeds_from_full_backup_once(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 15, 0, 0)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    full = raw / "카카오톡" / "_전체"
    full.mkdir(parents=True)
    (full / "KF - 우리우리(세부).txt").write_text(export("2026-12-14 03:50:00"), encoding="utf-8")
    monkeypatch.setattr(nr, "kakao_read", lambda *a, **k: ReadResult(complete=True, since=D(2026, 12, 8)))
    monkeypatch.setattr(nr, "viber_read", lambda *a, **k: 0)
    r.run(D(2026, 12, 14), tick=lambda: 0)
    daily = raw / "카카오톡" / "_대화"
    assert sorted(p.name for p in daily.glob("*.md")) == ["2026-12-09.md", "2026-12-11.md", "2026-12-13.md", "2026-12-14.md"]
    assert r.rooms.data["seeded_full"] and r.rooms.through("KF - 우리우리(세부)") == D(2026, 12, 13)
    assert any("밀린 날 채우기: 받아 둔 전체 백업 파일 1개에서 12/13 1개 방, 12/11 1개 방, 12/9 1개 방" in x for x in logs)
    assert "밀린 날 채우기" in (daily / "2026-12-14.md").read_text(encoding="utf-8")
    assert json.loads((tmp_path / "rooms.json").read_text(encoding="utf-8"))["seeded_full"] is True
    logs.clear()
    r.state.day(D(2026, 12, 14))["kakao_done"] = False
    r.run(D(2026, 12, 14), tick=lambda: 0)
    assert not any("밀린 날 채우기" in x for x in logs)  # 한 번만


def test_backfill_recheck_is_opt_in(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 15, 0, 30)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    full = raw / "카카오톡" / "_전체"
    full.mkdir(parents=True)
    (full / "KF - 조선치킨.txt").write_text("x", encoding="utf-8")
    r.backfill.data.update(saved=["KF - 조선치킨", "KF - 조선치간", "KF - 한강마트 (마닐라)"], finished=True)
    monkeypatch.delenv("KF_NIGHT_BACKFILL_RECHECK", raising=False)
    assert not r.backfill_due() and r.backfill.data["finished"]  # 기본: 끝난 백업은 그대로
    monkeypatch.setenv("KF_NIGHT_BACKFILL_RECHECK", "1")
    assert r.backfill_due()
    b = r.backfill.data
    assert b["saved"] == ["KF - 조선치킨", "KF - 조선치간"] and len(b["saved_before_recheck"]) == 3 and b["rechecked"]
    b["finished"] = True
    assert not r.backfill_due()  # 한 번만


def test_night_failure_latch_is_per_night(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 14, 0, 30)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    r._backfill_failed = now[0].date()
    assert not r.backfill_due()
    now[0] = dt.datetime(2026, 12, 15, 0, 30)
    assert r.backfill_due()  # 다음 밤에는 다시


def test_status_text_counts_viber_rooms_that_wrote_nothing():
    text = nr.status_text("viber", 2, {"rows": 10, "recent": 6, "empty": 4})
    assert text.startswith("바이버 2개 방 저장 · 4개 방은 열었지만 그날 대화를 읽지 못함")
    assert nr.status_text("viber", 2, {"rows": 10}) == "바이버 2개 방 저장"


# ── 목록을 도는 부분: 화면·카톡은 모두 가짜로 바꿔서(진짜 창은 건드리지 않음) 고르기·기록만 본다 ──
class FakeScreen:
    """pages = 목록 화면들(ChatRow 목록). opens = 목록 이름 → (결과, 창 제목, txt)."""

    def __init__(self, monkeypatch, pages, opens):
        import sys
        import types

        from receivables import kakao_inbox, kakao_names, kakao_pc, room_names
        self.pages, self.opens, self.page, self.clicked = pages, opens, 0, []
        self.on_rows = lambda: None
        fake_gui = types.SimpleNamespace(GetWindowRect=lambda h: (0, 0, 400, 800), ShowWindow=lambda h, c: None)
        monkeypatch.setitem(sys.modules, "win32gui", fake_gui)
        monkeypatch.setitem(sys.modules, "win32con", types.SimpleNamespace(SW_MINIMIZE=6))
        monkeypatch.setitem(sys.modules, "win32api", types.SimpleNamespace())
        monkeypatch.setattr(kakao_inbox, "_capture_window", lambda h: "그림")
        monkeypatch.setattr(kakao_inbox, "_ocr_image", lambda img, left, top: [])
        monkeypatch.setattr(kakao_inbox, "parse_chat_list", lambda lines, left, width: self.rows())
        monkeypatch.setattr(kakao_inbox, "save_debug", lambda *a, **k: None)
        monkeypatch.setattr(kakao_names, "_dpi_aware", lambda: None)
        monkeypatch.setattr(kakao_names, "_keep_on_top", lambda h, on: None)
        monkeypatch.setattr(kakao_names, "_list_window", lambda h: 1)
        monkeypatch.setattr(kakao_names, "_scroll", self.scroll)
        drv = types.SimpleNamespace(_main=lambda: 1, _ensure_chats_tab=lambda h: None)
        monkeypatch.setattr(kakao_pc, "Win32KakaoDriver", lambda **k: drv)
        monkeypatch.setattr(room_names, "known_rooms", lambda: room_names.KnownRooms([]))
        monkeypatch.setattr(nr, "_kakao_open_and_save", self.open)
        monkeypatch.setattr(nr.time, "sleep", lambda s: None)

    def rows(self):
        self.on_rows()
        return list(self.pages[min(self.page, len(self.pages) - 1)])

    def scroll(self, h, n):
        if n < 0:
            self.page += 1
        else:
            self.page = 0

    def open(self, drv, row, skip, log, on_text):
        self.clicked.append(row.room)
        kind, title, text = self.opens[row.room]
        if kind == "saved":
            if skip(title):
                return "already", title
            return nr._deliver(on_text, title, text, lambda t: None), title  # 진짜 _kakao_open_and_save 와 같은 길
        return kind, title


def row(name, label):
    return ChatRow(name, time_label=label)


def night(tmp_path, screen_done=None):
    rooms = RoomState(tmp_path / "rooms.json")
    back = nr.BackfillState(tmp_path / "b.json")
    return rooms, back, tmp_path / "_대화", tmp_path / "_전체"


def test_kakao_read_catches_up_missed_days_and_skips_known_rooms(tmp_path, monkeypatch):
    today, day = D(2026, 12, 14), D(2026, 12, 13)
    rooms, back, daily, full = night(tmp_path)
    rooms.set_through("KF - 이미적은방", day)  # 전체 백업 파일로 어제까지 채워진 방
    rooms.set_through("KF - 우리우리(세부)", D(2026, 12, 10))
    rooms.data["covered_through"] = "2026-12-09"  # 사흘 밤을 놓침
    full.mkdir()
    (full / "KF - 우리우리(세부).txt").write_text("예전 전체", encoding="utf-8")
    pages = [
        [row("고정방", "2026-11-02"), ChatRow("조용한 채팅방", preview="4개의 채팅방", time_label="오전 12:01"),
         row("KF - 새벽만", "오전 12:05"), row("KF - 우리우리(세부)", "어제"), row("KF - 이미적은방", "어제")],
        [row("KF - 새방", "2026-12-11"), row("글자없음", ""), row("KF - 이미적은방", "어제")],
        [row("KF - 옛방", "2026-12-08"), row("KF - 더옛방", "2026-12-07")],
        [row("KF - 열면안됨", "2026-12-12")],
    ]
    text = export("2026-12-14 00:10:00")
    opens = {"KF - 새벽만": ("saved", "KF - 새벽만", "KF - 새벽만 님과 카카오톡 대화\n저장한 날짜 : 2026-12-14 00:09:00\n"
                           "--- 2026년 12월 14일 월요일 ---\n[a] [오전 12:05] 새벽 말\n"),
             "KF - 우리우리(세부)": ("saved", "KF - 우리우리(세부)", text),
             "KF - 새방": ("saved", "KF - 새방", export("2026-12-14 00:11:00", "KF - 새방"))}
    scr = FakeScreen(monkeypatch, pages, opens)
    done: list[str] = []
    res = nr.kakao_read(day, daily, done, nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today,
                        full_dir=full, backfill=back)
    assert scr.clicked == ["KF - 새벽만", "KF - 우리우리(세부)", "KF - 새방"]  # 폴더·이미 적은 방·범위 밖은 누르지 않음
    assert res.complete and res.since == D(2026, 12, 10) and res.saved == 3 and res.no_time == 1
    assert res.days == {D(2026, 12, 11): 2, D(2026, 12, 13): 2, D(2026, 12, 9): 1}  # 우리우리: 11·13, 새방: 9·11·13
    assert res.full == 2 and (full / "KF - 새방.txt").exists() and back.data["saved"] == ["KF - 새벽만", "KF - 새방"]
    assert (full / "KF - 우리우리(세부).txt").read_text(encoding="utf-8") == "예전 전체"  # 있는 파일은 그대로
    assert rooms.covered == day and rooms.through("KF - 새벽만") == day and done == ["KF - 새벽만", "KF - 우리우리(세부)", "KF - 새방"]
    assert not (daily / "2026-12-14.md").exists()
    saved = json.loads((tmp_path / "rooms.json").read_text(encoding="utf-8"))
    assert saved["covered_through"] == "2026-12-13" and saved["rooms"]["KF - 새방"]["through"] == "2026-12-13"
    # 같은 밤에 다시 돌아도(멈췄다 이어 하기) 아무 방도 누르지 않고 아무것도 더 적지 않는다
    before = {p.name: p.read_bytes() for p in daily.glob("*.md")}
    scr.clicked.clear()
    res2 = nr.kakao_read(day, daily, done, nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today,
                         full_dir=full, backfill=back)
    assert scr.clicked == [] and res2.saved == 0 and res2.complete and res2.since == day
    assert before == {p.name: p.read_bytes() for p in daily.glob("*.md")}


def test_kakao_read_failed_room_is_reported_and_retried_next_night(tmp_path, monkeypatch):
    day = D(2026, 12, 13)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    pages = [[row("KF - 잘되는방", "어제"), row("KF - 안되는방", "어제")], [row("KF - 옛방", "2026-12-01"), row("KF - 더옛방", "2026-11-30")]]
    opens = {"KF - 잘되는방": ("saved", "KF - 잘되는방", export("2026-12-14 00:10:00", "KF - 잘되는방")),
             "KF - 안되는방": ("no_file", "KF - 안되는방", "")}
    scr = FakeScreen(monkeypatch, pages, opens)
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=D(2026, 12, 14), full_dir=full)
    assert res.complete and res.saved == 1 and res.failed == ["KF - 안되는방"]
    assert "실패 1개 방(다음 밤에 다시): KF - 안되는방" in catchup_text(res, day)
    assert rooms.data["failed"]["KF - 안되는방"]["since"] == "2026-12-13"
    # 다음 밤: 그 방은 조용했어도(날짜 글자) 다시 열어 13일 몫을 채운다
    pages2 = [[row("KF - 잘되는방", "2026-12-13"), row("KF - 안되는방", "2026-12-13")], pages[1]]
    opens["KF - 안되는방"] = ("saved", "KF - 안되는방", export("2026-12-15 00:10:00", "KF - 안되는방"))
    scr2 = FakeScreen(monkeypatch, pages2, opens)
    res2 = nr.kakao_read(D(2026, 12, 14), daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms,
                         today=D(2026, 12, 15), full_dir=full)
    assert scr2.clicked == ["KF - 안되는방"] and res2.since == day and res2.days[day] == 1
    assert rooms.data["failed"] == {} and "## KF - 안되는방" in (daily / "2026-12-13.md").read_text(encoding="utf-8")


def test_kakao_read_first_room_rule_and_next_try_moves_on(tmp_path, monkeypatch):
    import pytest
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    pages = [[row("댓글 모아보기", "어제"), row("KF - 잘되는방", "어제")], [row("KF - 옛방", "2026-12-01"), row("KF - 더옛방", "2026-11-30")]]
    opens = {"댓글 모아보기": ("no_dialog", "댓글 모아보기", ""),
             "KF - 잘되는방": ("saved", "KF - 잘되는방", export("2026-12-14 00:10:00", "KF - 잘되는방"))}
    scr = FakeScreen(monkeypatch, pages, opens)
    with pytest.raises(RuntimeError, match="첫 방에서"):
        nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert scr.clicked == ["댓글 모아보기"] and rooms.covered == D(2026, 12, 12)  # 방 하나만 열고 멈춤
    # 1시간 뒤 다시 할 때는 방금 실패한 줄을 건너뛰고 다음 방부터(같은 줄에서 밤마다 막히지 않게)
    scr.clicked.clear()
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert scr.clicked == ["KF - 잘되는방"] and res.saved == 1 and res.complete


def test_kakao_read_wrong_room_opened_is_not_remembered_as_that_row(tmp_path, monkeypatch):
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    tail = [row("KF - 옛방", "2026-12-01"), row("KF - 더옛방", "2026-11-30")]
    pages = [[row("KF - 한강마트 (마닐라)", "어제")], tail]
    opens = {"KF - 한강마트 (마닐라)": ("saved", "KF - 우리식당 (마닐라)", export("2026-12-14 00:10:00", "KF - 우리식당 (마닐라)"))}
    FakeScreen(monkeypatch, pages, opens)  # 목록이 한 줄 밀려 옆 방이 열림
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert res.mismatch == 1 and rooms.through("KF - 우리식당 (마닐라)") == day
    assert rooms.through_of("KF - 한강마트 (마닐라)") is None  # 이 줄의 방은 적었다고 치지 않는다
    # 다음 밤에 그 줄을 다시 연다. 이번에는 제 방이 열려 13일 몫이 채워진다
    opens2 = {"KF - 한강마트 (마닐라)": ("saved", "KF - 한강마트 (마닐라)", export("2026-12-15 00:10:00", "KF - 한강마트 (마닐라)"))}
    scr2 = FakeScreen(monkeypatch, [[row("KF - 한강마트 (마닐라)", "2026-12-13")], tail], opens2)
    res2 = nr.kakao_read(D(2026, 12, 14), daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms,
                         today=D(2026, 12, 15), full_dir=full)
    assert scr2.clicked == ["KF - 한강마트 (마닐라)"] and res2.days[day] == 1 and rooms.data["failed"] == {}


def test_kakao_read_stops_at_room_cap_time_and_person(tmp_path, monkeypatch):
    import pytest
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    pages = [[row(f"KF - 방{i}", "어제") for i in range(5)], [row("KF - 옛방", "2026-12-01"), row("KF - 더옛방", "2026-11-30")]]
    opens = {f"KF - 방{i}": ("saved", f"KF - 방{i}", export("2026-12-14 00:10:00", f"KF - 방{i}")) for i in range(5)}
    scr = FakeScreen(monkeypatch, pages, opens)
    monkeypatch.setattr(nr, "MAX_NIGHT_ROOMS", 2)
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert res.saved == 2 and not res.complete and res.why == "cap" and rooms.covered == D(2026, 12, 12)
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full,
                        time_up=lambda: True)
    assert res.saved == 0 and res.why == "time" and len(scr.clicked) == 2  # 06:00 이 되면 방을 더 열지 않는다
    ticks = [0]
    guard = nr.Guard(lambda: ticks[0])
    scr.on_rows = lambda: ticks.__setitem__(0, 5)  # 목록을 읽는 사이 사람이 마우스를 만짐
    with pytest.raises(nr.Stopped):
        nr.kakao_read(day, daily, [], guard, lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert len(scr.clicked) == 2


def test_kakao_read_blank_list_opens_nothing(tmp_path, monkeypatch):
    import pytest
    rooms, back, daily, full = night(tmp_path)
    scr = FakeScreen(monkeypatch, [[]], {})
    with pytest.raises(RuntimeError, match="채팅 목록 글자를 읽지 못했습니다"):
        nr.kakao_read(D(2026, 12, 13), daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=D(2026, 12, 14))
    assert scr.clicked == [] and rooms.covered is None


def test_backfill_does_not_mark_row_saved_when_other_room_opened(tmp_path, monkeypatch):
    full = tmp_path / "_전체"
    state = nr.BackfillState(tmp_path / "b.json")
    pages = [[row("KF - 조선치킨", "어제"), row("KF - 한강마트 (마닐라)", "어제"), row("KF - 안열림", "어제")],
             [row("KF - 조선치킨", "어제"), row("KF - 한강마트 (마닐라)", "어제"), row("KF - 안열림", "어제")]]
    at = "2026-12-14 00:10:00"
    opens = {"KF - 조선치킨": ("saved", "KF - 조선치킨", export(at, "KF - 조선치킨")),
             "KF - 한강마트 (마닐라)": ("saved", "KF - 우리식당 (마닐라)", export(at, "KF - 우리식당 (마닐라)")),  # 한 줄 밀려 옆 방이 열림
             "KF - 안열림": ("not_open", "", "")}
    scr = FakeScreen(monkeypatch, pages, opens)
    seen: list[str] = []
    n = nr.kakao_backfill(full, state, nr.Guard(lambda: 0), lambda t: None, time_up=lambda: False, today=D(2026, 12, 14),
                          on_export=lambda title, text: seen.append(title))
    b = state.data
    assert n == 2 and seen == ["KF - 조선치킨", "KF - 우리식당 (마닐라)"]
    assert b["saved"] == ["KF - 조선치킨", "KF - 우리식당 (마닐라)"]  # 줄 이름 '한강마트'는 저장함에 넣지 않는다
    assert not b["finished"] and b["failed"] == {"KF - 안열림": 1}  # 다시 볼 줄이 남아 끝이 아님
    # 다음 바퀴: 그 줄을 다시 열어 이번에는 제 방이 열린다
    opens["KF - 한강마트 (마닐라)"] = ("saved", "KF - 한강마트 (마닐라)", export(at, "KF - 한강마트 (마닐라)"))
    opens["KF - 안열림"] = ("saved", "KF - 안열림", export(at, "KF - 안열림"))
    scr.clicked.clear()
    scr.page = 0
    nr.kakao_backfill(full, state, nr.Guard(lambda: 0), lambda t: None, time_up=lambda: False, today=D(2026, 12, 14))
    assert scr.clicked == ["KF - 한강마트 (마닐라)", "KF - 안열림"] and b["finished"] and b["failed"] == {}
    assert sorted(p.name for p in full.glob("*.txt")) == ["KF - 안열림.txt", "KF - 우리식당 (마닐라).txt", "KF - 조선치킨.txt",
                                                          "KF - 한강마트 (마닐라).txt"]


def test_backfill_blank_page_is_not_the_end(tmp_path, monkeypatch):
    import pytest
    state = nr.BackfillState(tmp_path / "b.json")
    FakeScreen(monkeypatch, [[]], {})
    with pytest.raises(RuntimeError, match="채팅 목록 글자를 읽지 못했습니다"):
        nr.kakao_backfill(tmp_path / "_전체", state, nr.Guard(lambda: 0), lambda t: None, time_up=lambda: False, today=D(2026, 12, 14))
    assert not state.data["finished"]  # 목록 글자를 못 읽은 것을 '끝'으로 적지 않는다


def test_backfill_blank_page_rests_for_the_night(tmp_path, monkeypatch):
    # 그냥 돌아가면 backfill_due 가 계속 참이라 20초마다 목록을 처음부터 다시 훑었다 - 오늘 밤은 쉬어야 한다
    now = [dt.datetime(2026, 12, 14, 0, 30)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    FakeScreen(monkeypatch, [[]], {})
    assert r.backfill_due()
    r.run_backfill(tick=lambda: 0)
    assert not r.backfill_due() and not r.backfill.data["finished"]
    assert any("전체 방 백업 실패" in x and "채팅 목록 글자를 읽지 못했습니다" in x for x in logs)
    now[0] = dt.datetime(2026, 12, 15, 0, 30)
    assert r.backfill_due()  # 다음 밤에 다시


# ── 검토에서 나온 구멍들(2026-12-14) ──
TAIL = [row("KF - 옛방", "2026-12-01"), row("KF - 더옛방", "2026-11-30")]


def test_save_outage_is_not_charged_to_rooms(tmp_path, monkeypatch):
    # Ctrl+S 가 며칠 안 먹는 밤(12-10~12-13 처럼): 밤마다 3번, 번번이 다른 맨 위 방이 '첫 방'으로 실패한다.
    # 그 방들 탓으로 세면 3밤 뒤 '그만둔 방'이 되어, 저장이 다시 될 때 정작 그 방들을 열지 않았다.
    import pytest
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-13"
    names = ["KF - 가", "KF - 나", "KF - 다", "KF - 라"]
    pages = [[row(n, "어제") for n in names], TAIL]
    opens = {n: ("no_dialog", n, "") for n in names}
    for k in range(3):
        today = D(2026, 12, 15 + k)
        scr = FakeScreen(monkeypatch, pages, opens)
        for _try in range(3):
            with pytest.raises(RuntimeError, match="첫 방에서"):
                nr.kakao_read(today - dt.timedelta(days=1), daily, [], nr.Guard(lambda: 0), lambda t: None,
                              rooms=rooms, today=today, full_dir=full)
        assert scr.clicked == names[:3]  # 한 번에 방 하나씩만 열고 멈춘다(안전 장치는 그대로)
    failed = rooms.data["failed"]
    assert [failed[n]["n"] for n in names[:3]] == [0, 0, 0] and rooms.covered == D(2026, 12, 13)
    assert failed_days(failed, D(2026, 12, 18)) == [D(2026, 12, 14)] * 3  # 다음 밤이 그 날까지 되짚는다
    # 저장이 다시 되는 밤: 그 방들을 모두 열어 밀린 날을 채운다
    today = D(2026, 12, 18)
    opens = {n: ("saved", n, export("2026-12-18 00:10:00", n)) for n in names}
    scr = FakeScreen(monkeypatch, pages, opens)
    res = nr.kakao_read(D(2026, 12, 17), daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert scr.clicked == names and res.saved == 4 and res.complete and res.gave_up == [] and rooms.data["failed"] == {}
    assert res.since == D(2026, 12, 14) and rooms.covered == D(2026, 12, 17)


def test_first_room_failure_is_charged_once_another_room_saves(tmp_path, monkeypatch):
    # 저장이 되는 밤에 한 줄만 안 되는 것은 그 방 탓 - 다른 방이 저장되는 순간 한 번으로 센다(3밤이면 그만둔다)
    import pytest
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    pages = [[row("댓글 모아보기", "어제"), row("KF - 잘되는방", "어제")], TAIL]
    opens = {"댓글 모아보기": ("no_dialog", "댓글 모아보기", ""),
             "KF - 잘되는방": ("saved", "KF - 잘되는방", export("2026-12-14 00:10:00", "KF - 잘되는방"))}
    FakeScreen(monkeypatch, pages, opens)
    with pytest.raises(RuntimeError, match="첫 방에서"):
        nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    f = rooms.data["failed"]["댓글 모아보기"]
    assert f["n"] == 0 and f["held"] == "2026-12-14" and skip_failed(f, today)
    nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert f["n"] == 1 and "held" not in f
    # 순수 함수: 미뤄 둔 실패는 그 밤에만 센다
    failed: dict = {}
    note_failed(failed, "A", day, "no_dialog", today, count=False)
    nr.charge_held(failed, today + dt.timedelta(days=1))
    assert failed["A"]["n"] == 0
    nr.charge_held(failed, today)
    assert failed["A"]["n"] == 1


def test_renamed_room_is_not_written_twice(tmp_path):
    full, daily = tmp_path / "_전체", tmp_path / "_대화"
    rooms = RoomState(tmp_path / "rooms.json")
    floor, now = D(2026, 12, 7), dt.datetime(2026, 12, 14, 0, 43)
    old_text = export("2026-12-14 00:42:37", "김철수, 이영희, 박민수")
    save_full(full, "김철수, 이영희, 박민수", old_text, D(2026, 12, 14))
    book = DayBook(daily)
    assert len(write_room_days(book, "김철수, 이영희, 박민수", old_text, rooms, floor, now, full_dir=full)) == 3
    before = {p.name: p.read_bytes() for p in daily.glob("*.md")}
    # 한 사람이 나가 방 제목이 바뀌고, 남은 사람의 표시 이름도 바뀜. 대화는 그대로이고 14일 몫이 새로 생김
    new_text = old_text.replace("[우리우리]", "[철수 사장님]").replace("2026-12-14 00:42:37", "2026-12-15 00:10:00")
    written = write_room_days(DayBook(daily), "김철수, 이영희", new_text, rooms, floor, now, full_dir=full)
    assert written == [D(2026, 12, 14)]  # 이미 적힌 9·11·13일은 새 제목으로 또 적지 않는다
    assert before == {p.name: p.read_bytes() for p in daily.glob("*.md") if p.name != "2026-12-14.md"}
    assert rooms.data["rooms"]["김철수, 이영희"]["was"] == "김철수, 이영희, 박민수"
    assert rooms.through("김철수, 이영희") == D(2026, 12, 14)
    # 다른 방인데 그 날 대화만 똑같은 경우(두 방에 같은 공지를 보냄)는 같은 방으로 보지 않는다 - 빠뜨리지 않는다
    other = export("2026-12-14 00:50:00", "KF - 다른 거래처")  # 대화 첫머리가 다르다
    days = write_room_days(DayBook(daily), "KF - 다른 거래처", other, rooms, D(2026, 12, 10), now, full_dir=full)
    assert days == [D(2026, 12, 11), D(2026, 12, 13)]
    # 예전 제목의 _전체 파일이 없어 확인할 수 없으면 평소대로 적는다
    assert write_room_days(DayBook(daily), "제목 또 바뀜", new_text, rooms, D(2026, 12, 10), now, full_dir=tmp_path / "없음") != []


def test_twin_helpers():
    day = D(2026, 12, 13)
    lines = ["[가] [오후 3:00] 말", "둘째 줄", "", "[나] [오후 3:01] 답"]
    assert nr.body_key(lines) == nr.body_key(["[이름 바뀜] [오후 3:00] 말", "둘째 줄", "", "[나] [오후 3:01] 답", ""])
    assert nr.body_key(lines) != nr.body_key(lines[:2])
    text = "# 카톡 대화 전체\n\n설명\n\n## 방A\n\n```\n" + "\n".join(lines) + "\n```\n\n> 밤 읽기 결과 (12-14 00:40 PC 시각): 카톡 1개 방 저장\n\n## 방B\n\n```\n## 제목 아님\n```\n\n"
    assert nr.section_bodies(text) == {"방A": lines, "방B": ["## 제목 아님"]}
    assert set(nr.section_bodies(text)) == nr.section_titles(text)
    keys = {"방A": nr.body_key(lines), "방B": "x"}
    assert nr.find_twin("새 제목", {day: lines}, [day], lambda d: keys) == ("방A", {day})
    assert nr.find_twin("방A", {day: lines}, [day], lambda d: keys) == (None, set())
    both = {"방A": nr.body_key(lines), "방C": nr.body_key(lines)}  # 여러 방에 같은 공지 - 어느 방인지 모른다
    assert nr.find_twin("새 제목", {day: lines}, [day], lambda d: both) == (None, set())
    d2 = D(2026, 12, 12)  # 예전 제목이 다른 날에는 다른 내용으로 적혀 있다 = 다른 방
    assert nr.find_twin("새 제목", {day: lines, d2: ["딴말"]}, [d2, day], lambda d: keys) == (None, set())
    assert nr.same_history(export("2026-12-14 00:10:00", "방"), export("2026-12-15 00:10:00", "방").replace("[우리우리]", "[새 이름]"))
    assert not nr.same_history(export("2026-12-14 00:10:00", "방"), export("2026-12-14 00:10:00", "다른 방"))
    assert not nr.same_history(export("2026-12-14 00:10:00", "방"), "")


def test_export_problem():
    ok = export("2026-12-14 00:10:00", "KF - 방A")
    assert nr.export_problem(ok, "KF - 방A") == "" and nr.export_problem(ok, "KF -  방A ") == ""
    assert nr.export_problem("", "KF - 방A") and nr.export_problem("  \n", "KF - 방A")
    assert "머리말" in nr.export_problem("--- 2026년 12월 13일 일요일 ---\n[a] hi\n", "KF - 방A")
    assert "다른 방" in nr.export_problem(ok, "KF - 방C")
    assert nr.export_problem(ok.encode("utf-8").decode("cp949", errors="replace"), "KF - 방A")  # 깨진 글자


def test_kakao_read_bad_export_is_not_saved_and_is_retried(tmp_path, monkeypatch):
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    pages = [[row("KF - 잘되는방", "어제"), row("KF - 방C", "어제"), row("KF - 빈파일", "어제")], TAIL]
    opens = {"KF - 잘되는방": ("saved", "KF - 잘되는방", export("2026-12-14 00:10:00", "KF - 잘되는방")),
             "KF - 방C": ("saved", "KF - 방C", export("2026-12-14 00:10:05", "KF - 방A")),  # 앞 방의 파일을 잘못 집음
             "KF - 빈파일": ("saved", "KF - 빈파일", "")}
    FakeScreen(monkeypatch, pages, opens)
    done: list[str] = []
    res = nr.kakao_read(day, daily, done, nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today,
                        full_dir=full, backfill=back)
    assert res.saved == 1 and res.failed == ["KF - 방C", "KF - 빈파일"] and done == ["KF - 잘되는방"]
    assert rooms.through("KF - 방C") is None and rooms.through("KF - 빈파일") is None  # '어느 날까지'를 올리지 않는다
    assert not (full / "KF - 방C.txt").exists() and back.data["saved"] == ["KF - 잘되는방"]  # 대화 전체로도 남기지 않는다
    assert "## KF - 방C" not in (daily / "2026-12-13.md").read_text(encoding="utf-8")
    assert rooms.data["failed"]["KF - 방C"]["why"] == "bad_export" and rooms.data["failed"]["KF - 방C"]["n"] == 1
    assert rooms.covered == day and failed_days(rooms.data["failed"], today) == [day, day]


def test_kakao_read_write_error_moves_on_and_stops_after_two(tmp_path, monkeypatch):
    import pytest
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    names = ["KF - 가", "KF - 나", "KF - 다"]
    pages = [[row(n, "어제") for n in names], TAIL]
    opens = {n: ("saved", n, export("2026-12-14 00:10:00", n)) for n in names}
    real = nr.save_full
    bad = {"KF - 가"}

    def save_full_(folder, title, text, today_):
        if title in bad:
            raise OSError("드라이브에 쓸 수 없음")
        return real(folder, title, text, today_)

    monkeypatch.setattr(nr, "save_full", save_full_)
    scr = FakeScreen(monkeypatch, pages, opens)
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    # 한 방을 못 적어도 그 방을 기억하고 다음 방으로 간다(전에는 오류가 그대로 올라가 같은 방만 되풀이해 열었다)
    assert scr.clicked == names and res.saved == 2 and res.failed == ["KF - 가"] and rooms.through("KF - 가") is None
    assert rooms.data["failed"]["KF - 가"]["n"] == 1 and rooms.data["failed"]["KF - 가"]["why"] == "write_error"
    # Leo-Brain 전체에 못 적는 밤: 두 방에서 멈춘다(방만 열어 읽음 처리하지 않게). 방 탓으로 세지 않는다
    rooms2 = RoomState(tmp_path / "rooms2.json")
    rooms2.data["covered_through"] = "2026-12-12"
    bad.update(names)
    scr2 = FakeScreen(monkeypatch, pages, opens)
    with pytest.raises(RuntimeError, match="Leo-Brain 에 대화를 적지 못했습니다"):
        nr.kakao_read(day, tmp_path / "_대화2", [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms2, today=today,
                      full_dir=tmp_path / "_전체2")
    assert scr2.clicked == names[:2] and [rooms2.data["failed"][n]["n"] for n in names[:2]] == [0, 0]
    assert rooms2.covered == D(2026, 12, 12)


def test_room_cap_counts_the_whole_night(tmp_path, monkeypatch):
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    pages = [[row(f"KF - 방{i}", "어제") for i in range(5)], TAIL]
    opens = {f"KF - 방{i}": ("saved", f"KF - 방{i}", export("2026-12-14 00:10:00", f"KF - 방{i}")) for i in range(5)}
    scr = FakeScreen(monkeypatch, pages, opens)
    monkeypatch.setattr(nr, "MAX_NIGHT_ROOMS", 2)
    d: dict = {}  # 그 밤의 상태 - 멈췄다 이어 해도 이어서 센다
    for _again in range(3):
        res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today,
                            full_dir=full, tally=d)
        assert res.why == "cap"
    assert len(scr.clicked) == 2 and d["kakao_opened"] == 2 and d["kakao_saved"] == 2 and d["kakao_full"] == 2
    assert d["kakao_days"] == {"2026-12-09": 2, "2026-12-11": 2, "2026-12-13": 2}
    total = nr.night_total(res, d)  # 마지막 토막은 0개였지만 오늘 밤 전체는 2개
    assert res.saved == 0 and total.saved == 2 and total.days[day] == 2
    assert catchup_text(total, day).startswith("카톡 2개 방 저장(12/13 2개 방, 12/11 2개 방, 12/9 2개 방)")
    assert nr.night_total(ReadResult(saved=1, days={day: 1}, complete=True), {}).days == {day: 1}  # 합계가 없으면 그대로


def test_result_line_covers_the_whole_night_after_a_pause(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 14, 0, 5)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    day = D(2026, 12, 13)
    monkeypatch.setattr(nr, "viber_read", lambda *a, **k: 0)

    def first(*a, **k):
        k["tally"].update(kakao_opened=31, kakao_saved=30, kakao_days={"2026-12-13": 30}, kakao_failed=["KF - 안되는방"])
        raise nr.Stopped()

    monkeypatch.setattr(nr, "kakao_read", first)
    r.run(day, tick=lambda: 0)
    assert not r.state.day(day)["kakao_done"]
    monkeypatch.setattr(nr, "kakao_read", lambda *a, **k: ReadResult(complete=True, since=day))  # 이어서: 더 열 방이 없음
    now[0] = dt.datetime(2026, 12, 14, 0, 20)
    r.run(day, tick=lambda: 0)
    d = r.state.day(day)
    assert d["kakao_done"] and d["kakao_status"] == "partial"
    line = next(x for x in logs if "카톡 밤 읽기 결과" in x)
    assert "카톡 30개 방 저장(12/13 30개 방)" in line and "실패 1개 방(다음 밤에 다시): KF - 안되는방" in line
    assert "카톡 30개 방 저장" in (raw / "카카오톡" / "_대화" / "2026-12-13.md").read_text(encoding="utf-8")


def test_seed_retries_only_unread_files_and_gives_up(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 15, 0, 0)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    full = raw / "카카오톡" / "_전체"
    full.mkdir(parents=True)
    (full / "KF - 우리우리(세부).txt").write_text(export("2026-12-14 03:50:00"), encoding="utf-8")
    (full / "못읽는파일.txt").mkdir()  # 읽으려 하면 OSError
    (full / "머리말없음.txt").write_text("쓰다 만 파일", encoding="utf-8")
    calls: list[set | None] = []
    real = nr.seed_from_full

    def spy(*a, **k):
        calls.append(k.get("only"))
        return real(*a, **k)

    monkeypatch.setattr(nr, "seed_from_full", spy)
    kakao_dir = raw / "카카오톡" / "_대화"
    r._seed(kakao_dir, D(2026, 12, 14))
    assert r.rooms.data["seeded_full"] and r.rooms.data["seed_retry"]["files"] == ["못읽는파일.txt"]
    assert r.rooms.through("KF - 우리우리(세부)") == D(2026, 12, 13)
    assert r.rooms.through("머리말없음") is None  # 온전한지 모르는 파일로는 '어느 날까지'를 적지 않는다
    r._seed(kakao_dir, D(2026, 12, 14))  # 같은 밤(멈췄다 이어 하기·다시 해 보기)에는 다시 읽지 않는다
    assert calls == [None]
    now[0] = dt.datetime(2026, 12, 16, 0, 0)
    r._seed(kakao_dir, D(2026, 12, 15))  # 다음 밤: 못 읽은 파일만
    assert calls == [None, {"못읽는파일.txt"}] and r.rooms.data["seed_retry"]["n"] == 2
    now[0] = dt.datetime(2026, 12, 17, 0, 0)
    r._seed(kakao_dir, D(2026, 12, 16))
    assert len(calls) == 3 and "seed_retry" not in r.rooms.data  # 세 밤이면 그만
    assert any("더 읽어 보지 않음" in x for x in logs)
    now[0] = dt.datetime(2026, 12, 18, 0, 0)
    r._seed(kakao_dir, D(2026, 12, 17))
    assert len(calls) == 3
    assert json.loads((tmp_path / "rooms.json").read_text(encoding="utf-8"))["seeded_full"] is True


def test_run_does_not_touch_screen_if_person_or_six_oclock_came_during_seed(tmp_path, monkeypatch):
    day = D(2026, 12, 13)
    called: list[str] = []
    monkeypatch.setattr(nr, "kakao_read", lambda *a, **k: called.append("kakao") or ReadResult(complete=True))
    monkeypatch.setattr(nr, "viber_read", lambda *a, **k: called.append("viber") or 0)
    # 1) 파일을 읽는 사이 사람이 PC 를 만짐
    now = [dt.datetime(2026, 12, 14, 0, 5)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    ticks = [0]
    monkeypatch.setattr(r, "_seed", lambda *a: ticks.__setitem__(0, 7))
    r.run(day, tick=lambda: ticks[0], timed=True)
    assert called == [] and not r.state.day(day)["kakao_done"] and any("PC 를 쓰기 시작해서" in x for x in logs)
    # 2) 파일을 읽는 사이 06:00 이 됨
    now[0] = dt.datetime(2026, 12, 14, 5, 59, 50)
    monkeypatch.setattr(r, "_seed", lambda *a: now.__setitem__(0, dt.datetime(2026, 12, 14, 6, 0, 30)))
    r.run(day, tick=lambda: 7, timed=True)
    assert called == [] and not r.state.day(day).get("kakao_tries") and any("밤 읽기 시간이 끝나" in x for x in logs)
    # 3) 낮에 손으로 돌리는 전체읽기.bat 은 끝 시각을 보지 않는다
    r.run(day, tick=lambda: 7, timed=False)
    assert called == ["kakao", "viber"]


def test_maybe_run_is_timed(tmp_path, monkeypatch):
    now = [dt.datetime(2026, 12, 14, 0, 5)]
    r, raw, logs = reader(tmp_path, monkeypatch, now)
    seen: list = []
    monkeypatch.setattr(r, "run", lambda day, tick=None, timed=None: seen.append((day, timed)))
    r.maybe_run(lambda: False)
    assert seen == [(D(2026, 12, 13), True)]


def test_sure_same_room_needs_a_clear_winner():
    known = ["KF - 조선치킨", "KF - 한강마트 (마닐라)", "KF - 한강마트 (세부)", "KF - 한강마트 1호점", "KF - 한강마트 2호점"]
    assert nr.sure_same_room("KF - 조선치간", "KF - 조선치킨", known)  # 글자 하나 잘못 읽음, 비슷한 다른 방 없음
    assert nr.sure_same_room("KF - 한강마트 2호점", "KF - 한강마트 2호점", known)
    # same_room 은 옆 지점 방도 같은 방으로 본다 - 그 이름으로 기억하면 그 지점 방을 조용히 건너뛰게 된다
    assert same_room("KF - 한강마트 1호점", "KF - 한강마트 2호점")
    assert not nr.sure_same_room("KF - 한강마트 1호점", "KF - 한강마트 2호점", known)
    assert not nr.sure_same_room("KF - 한강마트 l호점", "KF - 한강마트 2호점", known)
    assert nr.sure_same_room("KF - 한강마트 (마...", "KF - 한강마트 (마닐라)", known)
    assert not nr.sure_same_room("KF - 한강마트 (마...", "KF - 한강마트 (마닐라)", known + ["KF - 한강마트 (마카티)"])
    assert not nr.sure_same_room("KF - 우리식당", "KF - 조선치킨", known)


def test_kakao_read_similar_neighbour_is_confirmed_before_it_is_remembered(tmp_path, monkeypatch):
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    rooms.set_through("KF - 한강마트 1호점", D(2026, 12, 12))
    rooms.set_through("KF - 한강마트 2호점", D(2026, 12, 12))
    # 목록이 한 줄 밀려 1호점 줄에서 2호점 방이 열림
    pages = [[row("KF - 한강마트 1호점 (이름 확인 필요)", "어제")], TAIL]
    opens = {"KF - 한강마트 1호점 (이름 확인 필요)": ("saved", "KF - 한강마트 2호점", export("2026-12-14 00:10:00", "KF - 한강마트 2호점"))}
    FakeScreen(monkeypatch, pages, opens)
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today, full_dir=full)
    assert res.mismatch == 1 and rooms.title_of("KF - 한강마트 1호점 (이름 확인 필요)") is None
    assert "KF - 한강마트 1호점 (이름 확인 필요)" in rooms.data["failed"]  # 다음 밤에 그 줄을 다시 연다


def test_ad_room_gets_yesterday_only_and_no_full_export(tmp_path, monkeypatch):
    day, today = D(2026, 12, 13), D(2026, 12, 14)
    rooms, back, daily, full = night(tmp_path)
    rooms.data["covered_through"] = "2026-12-12"
    back.data["ads"].append("필리핀 한인 장터")
    pages = [[ChatRow("필리핀 한인 장터", time_label="어제"), ChatRow("세부 교민방", time_label="어제", members=812),
              ChatRow("KF - 큰 거래처방", time_label="어제", members=700)], TAIL]
    opens = {n: ("saved", n, export("2026-12-14 00:10:00", n)) for n in ("필리핀 한인 장터", "세부 교민방", "KF - 큰 거래처방")}
    FakeScreen(monkeypatch, pages, opens)
    res = nr.kakao_read(day, daily, [], nr.Guard(lambda: 0), lambda t: None, rooms=rooms, today=today,
                        full_dir=full, backfill=back)
    assert res.saved == 3 and res.full == 1
    assert sorted(p.name for p in full.glob("*.txt")) == ["KF - 큰 거래처방.txt"]  # 광고방의 대화 전체는 남기지 않는다
    assert back.data["saved"] == ["KF - 큰 거래처방"]
    d9 = (daily / "2026-12-09.md").read_text(encoding="utf-8")
    assert "## KF - 큰 거래처방" in d9 and "장터" not in d9 and "교민방" not in d9  # 광고방은 전처럼 어제만
    d13 = (daily / "2026-12-13.md").read_text(encoding="utf-8")
    assert "## 필리핀 한인 장터" in d13 and "## 세부 교민방" in d13


def test_deliver_and_backfill_write_errors(tmp_path, monkeypatch):
    import pytest
    logs: list[str] = []

    def boom(title, text):
        raise OSError("쓸 수 없음")

    def stop(title, text):
        raise nr.Stopped()

    def bad(title, text):
        raise nr.BadExport("빈 파일")

    assert nr._deliver(lambda t, x: None, "방", "글", logs.append) == "saved"
    assert nr._deliver(boom, "방", "글", logs.append) == "write_error" and nr._deliver(bad, "방", "글", logs.append) == "bad_export"
    assert len(logs) == 2
    with pytest.raises(nr.Stopped):
        nr._deliver(stop, "방", "글", logs.append)
    # 전체 백업: 온전하지 않은 파일은 남기지 않고 그 방을 실패로 센다. 두 방 연달아 못 적으면 멈춘다
    state = nr.BackfillState(tmp_path / "b.json")
    names = ["KF - 가", "KF - 나", "KF - 다"]
    pages = [[row(n, "어제") for n in names]] * 2
    opens = {"KF - 가": ("saved", "KF - 가", export("2026-12-14 00:10:00", "KF - 가")),
             "KF - 나": ("saved", "KF - 나", "머리말 없는 파일"),
             "KF - 다": ("saved", "KF - 다", export("2026-12-14 00:10:00", "KF - 다"))}
    FakeScreen(monkeypatch, pages, opens)
    full = tmp_path / "_전체"
    n = nr.kakao_backfill(full, state, nr.Guard(lambda: 0), lambda t: None, time_up=lambda: False, today=D(2026, 12, 14))
    assert n == 2 and state.data["failed"] == {"KF - 나": 1} and not state.data["finished"]
    assert sorted(p.name for p in full.glob("*.txt")) == ["KF - 가.txt", "KF - 다.txt"]
    state2 = nr.BackfillState(tmp_path / "b2.json")
    state2.data["saved"].append("이미 한 방")
    scr = FakeScreen(monkeypatch, pages, {k: ("saved", k, export("2026-12-14 00:10:00", k)) for k in names})
    monkeypatch.setattr(nr, "save_full", lambda *a: (_ for _ in ()).throw(OSError("드라이브 없음")))
    with pytest.raises(RuntimeError, match="Leo-Brain 에 대화를 적지 못했습니다"):
        nr.kakao_backfill(tmp_path / "_전체2", state2, nr.Guard(lambda: 0), lambda t: None, time_up=lambda: False,
                          today=D(2026, 12, 14))
    assert scr.clicked == names[:2] and state2.data["failed"] == {} and not state2.data["finished"]
