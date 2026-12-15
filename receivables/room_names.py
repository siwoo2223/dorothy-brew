"""글자 인식(OCR)으로 읽은 카톡 방 이름을 정확한 방 이름으로 고친다 (2026-12-10).

Leo: "조선지간이 아니라 조선치킨이야, 이름 정확히 확인을 해줘야 돼".
OCR 은 비슷하게 생긴 한글을 바꿔 읽는다(치→지, 킨→간). 정답 목록:
  - Leo-Brain raw/카카오톡/*.txt, raw/카카오톡/_전체/*.txt 파일 이름(카톡 '대화 내보내기'가 붙인 실제 방 이름)
  - 도우미가 방 창을 열 때 얻은 창 제목(OCR 이 아니라 정확함) → logs/room_names.json 에 계속 더한다(learn)
비교는 한글을 자모로 풀어서 한다('치'와 '지'는 ㅣ 가 같다).
같은 이름의 지점 방이 여럿(예: 'KF - 조선치킨', '… (말라떼)', '… (클락)')이라 가장 비슷한 것이 충분히 비슷하고
두 번째 후보와 차이가 뚜렷할 때만 바꾼다. 애매하면 OCR 글자 뒤에 ' (이름 확인 필요)'를 붙인다.
순수 함수(jamo, similarity, KnownRooms.correct)는 tests/test_room_names.py.
"""
from __future__ import annotations

import difflib
import json
import os
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEARNED_FILE = ROOT / "logs" / "room_names.json"
BRAIN_RAW = Path(r"G:\내 드라이브\LEO\Leo-Brain\raw")
UNSURE = " (이름 확인 필요)"
MIN_SCORE = 0.7
MIN_MARGIN = 0.1


def jamo(text: str) -> str:
    """비교용: 빈칸 빼고, 한글은 자모로(NFD), 영문은 소문자, OCR 이 헷갈리는 l|I 는 하나로."""
    t = re.sub(r"\s+", "", text or "").lower().replace("|", "l").replace("ı", "i")
    return unicodedata.normalize("NFD", t)


def similarity(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, jamo(a), jamo(b)).ratio()


def _name_from_file(stem: str) -> str | None:
    if stem.startswith("_") or re.fullmatch(r"\d{4}-\d{2}-\d{2}", stem):
        return None
    return re.sub(r"\s\d{4}-\d{2}-\d{2}$", "", stem).strip() or None  # _전체 의 '방 2026-12-12.txt'


class KnownRooms:
    def __init__(self, names=(), learned_path: Path | None = None):
        self.learned_path = learned_path
        self.names: list[str] = []
        self._keys: set[str] = set()
        for n in names:
            self._add(n)

    def _add(self, name: str) -> bool:
        name = (name or "").strip()
        if not name or jamo(name) in self._keys:
            return False
        self._keys.add(jamo(name))
        self.names.append(name)
        return True

    @classmethod
    def load(cls, raw: Path | None = None, learned_path: Path = LEARNED_FILE) -> "KnownRooms":
        raw_env = os.getenv("KF_BRAIN_RAW_DIR")
        raw = raw or (Path(raw_env) if raw_env else BRAIN_RAW)
        names: list[str] = []
        try:
            names += json.loads(learned_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        for folder in (raw / "카카오톡", raw / "카카오톡" / "_전체"):
            try:
                names += [n for p in folder.glob("*.txt") if (n := _name_from_file(p.stem))]
            except OSError:
                pass
        return cls(names, learned_path)

    def learn(self, title: str) -> None:
        """방 창 제목(정확한 이름)을 정답 목록에 더한다."""
        if self._add(title) and self.learned_path:
            try:
                self.learned_path.parent.mkdir(parents=True, exist_ok=True)
                learned: list[str] = []
                try:
                    learned = json.loads(self.learned_path.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    pass
                learned.append(title.strip())
                self.learned_path.write_text(json.dumps(learned, ensure_ascii=False), encoding="utf-8")
            except OSError:
                pass

    def correct(self, ocr: str) -> tuple[str, bool]:
        """반환 (이름, 확실한지). 정답 목록이 비어 있으면 OCR 글자 그대로(확실하지 않음 표시 없이)."""
        if not self.names or not ocr:
            return ocr, False
        if jamo(ocr) in self._keys:
            return next(n for n in self.names if jamo(n) == jamo(ocr)), True
        cut = re.sub(r"\s*(\.{2,}|…)\s*$", "", ocr)
        if cut != ocr:  # 목록에서 잘린 이름('KF - K홈마트 (암일21...') - 후보도 같은 길이까지만 비교
            k = len(jamo(cut))
            scored = sorted(((difflib.SequenceMatcher(None, jamo(cut), jamo(n)[:k]).ratio(), n) for n in self.names),
                            reverse=True)
        else:
            scored = sorted(((similarity(ocr, n), n) for n in self.names), reverse=True)
        best = scored[0]
        second = scored[1][0] if len(scored) > 1 else 0.0
        if best[0] >= MIN_SCORE and best[0] - second >= MIN_MARGIN:
            return best[1], True
        return ocr + UNSURE, False


def fix_rows(rows, known: KnownRooms | None):
    """채팅 목록 줄들의 방 이름을 고친다(그 자리에서 바꾸고 그대로 돌려준다)."""
    if known is None:
        return rows
    for r in rows:
        r.room = known.correct(r.room)[0]
    return rows



# ───── 2026-12-15 방을 열어 창 제목으로 확인 (Leo: "이미지 인식으로 채팅방 이름 퍼오는 건 인식이 너무 안 좋으니 다른 방식으로") ─────
# 새 메시지가 온 방인데 OCR 이름이 확실하지 않으면, 도우미가 그 방을 잠깐 열어 창 제목(정확한 이름)을 읽고 닫는다
# (사장님 허락: 그 방은 '읽음'이 됨). 같은 OCR 글자를 다음에 또 열지 않게 'OCR 글자 → 창 제목'을 기억한다.

def ocr_core(ocr: str) -> str:
    """비교용 OCR 이름 몸통: 확인 필요 표시·끝의 '...'·앞에 붙은 프로필 그림 찌꺼기(」 鬣 같은 글자)를 뺀다."""
    t = (ocr or "").replace(UNSURE, "").strip()
    t = re.sub(r"\s*(\.{2,}|…)\s*$", "", t)
    # 앞 찌꺼기: 한글·영문·숫자·괄호가 나오기 전의 기호와, 그 뒤에 붙은 한자 한두 글자(OCR 이 사진을 글자로 읽은 것)
    t = re.sub(r"^[^0-9A-Za-z가-힣(\[]+", "", t)
    t = re.sub(r"^[\u4e00-\u9fff]{1,2}\s*(?=[0-9A-Za-z가-힣(\[])", "", t)
    return t.strip()


def alias_key(ocr: str) -> str:
    return jamo(ocr_core(ocr))


def plausible_title(ocr: str, title: str, min_ratio: float = 0.5) -> bool:
    """연 방의 창 제목이 OCR 로 읽은 그 줄의 방이 맞는지(목록이 그사이 바뀌어 다른 방을 열었으면 거짓).
    목록 이름은 끝이 잘려 있을 수 있어 제목도 같은 길이까지만 비교한다."""
    core, t = jamo(ocr_core(ocr)), jamo(title)
    if not core or not t:
        return False
    return difflib.SequenceMatcher(None, core, t[: max(len(core), 1)]).ratio() >= min_ratio

_cached: KnownRooms | None = None


def known_rooms() -> KnownRooms:
    """한 번 읽어 두고 계속 쓴다(새로 배운 이름은 learn 으로 더해짐)."""
    global _cached
    if _cached is None:
        _cached = KnownRooms.load()
    return _cached
