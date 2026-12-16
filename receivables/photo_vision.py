"""KF 고객방 사진을 사이트로 보내 Claude 가 보고 읽게 하기 (2026-12-16).

Leo: "사진은 사진이라고 나오면 안 돼, 유튜버에 보면 사진을 인식을 해서 해 주잖아".
Windows 글자 인식(OCR) 대신 사진을 줄여서(긴 변 1568px JPEG) 사이트 kakao_agent.php action=photo_read 로 보낸다.
사이트가 Claude 로 사진이 무엇인지(배송조회 화면·송장 라벨·입금증·물건 사진 …)와 송장번호·택배사·품목을 읽어
고객 요청·송장 장부에 '📷 설명'으로 남긴다. 사진 파일은 사이트에 저장되지 않는다.
- customer_photos(새로 온 사진)와 photo_backfill(지난 30일 사진)이 같이 쓴다. 읽을 목록(pending)만 다르다.
- PC 를 안 쓸 때만(90초), 한 번에 3장, 1분마다. 보낸 사진은 내용 해시로 기억(logs/…json).
- 사이트가 'quota'(하루 한도)·'off' 면 1시간 쉰다. 연결 오류면 다음에 그 사진부터 다시.
- 2026-12-16 Leo "읽고 나서 잊어버리는 게 아니라 어떤 내용인지 기억을 하고 leo brain 에 넣어줘":
  읽은 내용(방·보낸 시각·종류·설명·송장번호·택배사·품목·사진 파일 이름)을 Leo-Brain raw/카카오톡/_사진/YYYY-MM-DD.md
  (보낸 날짜별)에 한 줄씩 덧붙인다(raw 는 덧붙이기만). Leo-Brain 이 없으면 건너뛴다.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import time
from pathlib import Path
from typing import Callable

from . import songjang_ocr

EVERY = 60
IDLE_NEED = 0  # 2026-12-16 사진 읽기는 마우스·키보드를 안 쓰고(파일 읽기+사이트 전송) 가벼워서 PC 를 쓰는 중에도 한다.
              # 90초 기다리게 했더니 사무실에서 PC 를 계속 쓰면 하루 종일 멈춤(Leo "지금 진행 해줄 수 있어?").
MAX_PER_PASS = 3
MAX_SIDE = 1568
DONE_KEEP = 5000


def encode_photo(path: Path, max_side: int = MAX_SIDE) -> tuple[str, str]:
    """(base64, mime). 긴 변을 max_side 로 줄인 JPEG."""
    from PIL import Image
    with Image.open(path) as im:
        im = im.convert("RGB")
        w, h = im.size
        scale = min(1.0, max_side / max(w, h))
        if scale < 1.0:
            im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii"), "image/jpeg"


def file_hash(path: Path) -> str:
    h = hashlib.sha1()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def brain_photo_dir() -> Path | None:
    import os
    from .file_watch import BRAIN_RAW
    raw = Path(os.getenv("KF_BRAIN_RAW_DIR") or BRAIN_RAW)
    return raw / "카카오톡" / "_사진" if raw.is_dir() else None


def brain_line(room: str, sent_at: str, name: str, r: dict) -> str:
    """Leo-Brain 한 줄: - 15:12 **KF - 밀크스파** 📷 배송조회화면 · CJ 배송조회 화면 … · 송장 585723685505(CJ대한통운) · 품목 … (KakaoTalk_….jpg)"""
    parts = [f"- {sent_at[11:16] or '--:--'} **{room}** 📷 {r.get('kind') or '사진'}"]
    if r.get("summary"):
        parts.append(str(r["summary"]))
    nos = [str(x) for x in (r.get("tracking_nos") or [])]
    if nos:
        parts.append("송장 " + ", ".join(nos) + (f"({r['courier']})" if r.get("courier") else ""))
    if r.get("items") and str(r["items"]) not in str(r.get("summary", "")):
        parts.append("품목 " + str(r["items"]))
    return " · ".join(parts) + f" ({name})"


def append_brain(folder: Path | None, room: str, sent_at: str, name: str, r: dict, today: str) -> None:
    if folder is None:
        return
    day = sent_at[:10] if len(sent_at) >= 10 else today
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{day}.md"
    head = "" if path.exists() else f"# 카카오톡 KF 방 사진 {day}\n\n발송 도우미가 KF 고객방 사진을 Claude 로 읽은 내용(보낸 시각 순서 아님, 읽은 순서).\n\n"
    with path.open("a", encoding="utf-8") as f:
        f.write(head + brain_line(room, sent_at, name, r) + "\n")


class PhotoVision:
    def __init__(self, api, log: Callable[[str], None], idle_seconds: Callable[[], float],
                 pending: Callable[[set], list], state_path: Path, label: str,
                 encode: Callable[[Path], tuple[str, str]] = encode_photo, clock: Callable[[], float] = time.time,
                 before: Callable[[], None] | None = None, brain_dir: Callable[[], Path | None] = brain_photo_dir,
                 every: int = EVERY, per_pass: int = MAX_PER_PASS):
        self.api = api
        self.log = log
        self.idle_seconds = idle_seconds
        self.pending = pending  # done 이름(stem) 집합 → [(방, 사진 경로)] 새것부터
        self.state_path = state_path
        self.label = label
        self.encode = encode
        self.clock = clock
        self.before = before  # 읽기 전에 할 일(서랍에서 새 사진 받기, 오래된 사진 지우기)
        self.brain_dir = brain_dir
        self.every = every  # 2026-12-16 지난 사진은 Leo "지금 컴퓨터 안 쓰고 있으니까 8일 정도 다 훑어봐 줘" → 더 빠르게
        self.per_pass = per_pass
        self.next_at = clock() + 120
        self.pause_until = 0.0
        # done: {사진 내용 해시: 처음 읽은 파일 이름}, names: 같은 내용이라 건너뛴 다른 파일 이름들.
        # 2026-12-16 같은 사진이 여러 폴더에 있으면 해시 한 칸의 이름만 서로 덮어써서 두 파일이 번갈아
        # '안 읽은 사진'으로 돌아왔다 → 맨 앞 10장이 계속 중복이라 12-09·12-10 사진까지 못 갔다. 이름을 따로 기억한다.
        try:
            st = json.loads(state_path.read_text(encoding="utf-8"))
            self.done: dict = st.get("done") or {}
            self.names: set = set(st.get("names") or [])
        except (OSError, ValueError):
            self.done = {}
            self.names = set()

    def done_names(self) -> set:
        return set(self.done.values()) | self.names

    def _save(self) -> None:
        while len(self.done) > DONE_KEEP:
            self.done.pop(next(iter(self.done)))
        names = sorted(self.names)[-DONE_KEEP * 2:]
        self.names = set(names)
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        self.state_path.write_text(json.dumps({"done": self.done, "names": names}, ensure_ascii=False), encoding="utf-8")

    def maybe_run(self) -> int:
        if self.before:
            try:
                self.before()
            except Exception as exc:
                self.log(f"📷 {self.label} 사진 받기 실패(다음에 다시): {type(exc).__name__}")
        now = self.clock()
        if now < self.next_at or now < self.pause_until:
            return 0
        self.next_at = now + self.every
        if self.idle_seconds() < IDLE_NEED:
            return 0
        try:
            return self.run_once()
        except Exception as exc:  # 어떤 오류도 도우미를 멈추지 않는다
            self.log(f"📷 {self.label} 읽기 실패(다음에 다시): {type(exc).__name__}: {str(exc)[:100]}")
            return 0

    def run_once(self) -> int:
        todo = self.pending(self.done_names())
        sent = found = skipped = 0
        for room, path in todo[:self.per_pass]:
            if self.idle_seconds() < IDLE_NEED:
                break
            try:
                digest = file_hash(path)
            except OSError:
                continue
            if digest in self.done:  # 같은 내용의 사진을 이미 읽음 - 이 파일 이름도 끝난 것으로
                self.names.add(path.stem)
                skipped += 1
                continue
            try:
                b64, mime = self.encode(path)
            except Exception:  # 깨진 사진 - 건너뜀
                self.done[digest] = path.stem
                skipped += 1
                continue
            item = {"room": room, "id": path.stem[:100], "sent_at": songjang_ocr.photo_time(path) or "", "mime": mime, "image": b64}
            r = self.api.photo_read(item) or {}
            if r.get("skipped") in ("quota", "off"):
                self.pause_until = self.clock() + 3600
                self.log(f"📷 {self.label}: 사이트가 사진 읽기를 쉬라고 함({r.get('skipped')}) - 1시간 뒤 다시")
                break
            if not r.get("ok"):
                self.log(f"📷 {self.label}: 사이트 사진 읽기 실패 - 다음에 다시 ({str(r.get('error', ''))[:80]})")
                break
            self.done[digest] = path.stem
            if r.get("skipped") != "room":
                try:
                    append_brain(self.brain_dir(), room, item["sent_at"], path.name, r, time.strftime("%Y-%m-%d"))
                except OSError as exc:  # Leo-Brain(구글 드라이브) 쓰기 실패는 장부를 막지 않는다
                    self.log(f"📷 {self.label}: Leo-Brain 에 적지 못함({type(exc).__name__})")
            sent += 1
            found += int(r.get("tracking", 0) or 0)
        if sent or skipped:
            self._save()
        if sent:
            self.log(f"📷 {self.label} {sent}장 읽음(Claude): 송장번호 {found}개")
        return sent
