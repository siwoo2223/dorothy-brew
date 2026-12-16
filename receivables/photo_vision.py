"""KF 고객방 사진을 사이트로 보내 Claude 가 보고 읽게 하기 (2026-12-16).

Leo: "사진은 사진이라고 나오면 안 돼, 유튜버에 보면 사진을 인식을 해서 해 주잖아".
Windows 글자 인식(OCR) 대신 사진을 줄여서(긴 변 1568px JPEG) 사이트 kakao_agent.php action=photo_read 로 보낸다.
사이트가 Claude 로 사진이 무엇인지(배송조회 화면·송장 라벨·입금증·물건 사진 …)와 송장번호·택배사·품목을 읽어
고객 요청·송장 장부에 '📷 설명'으로 남긴다. 사진 파일은 사이트에 저장되지 않는다.
- customer_photos(새로 온 사진)와 photo_backfill(지난 30일 사진)이 같이 쓴다. 읽을 목록(pending)만 다르다.
- PC 를 안 쓸 때만(90초), 한 번에 3장, 1분마다. 보낸 사진은 내용 해시로 기억(logs/…json).
- 사이트가 'quota'(하루 한도)·'off' 면 1시간 쉰다. 연결 오류면 다음에 그 사진부터 다시.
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
IDLE_NEED = 90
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


class PhotoVision:
    def __init__(self, api, log: Callable[[str], None], idle_seconds: Callable[[], float],
                 pending: Callable[[set], list], state_path: Path, label: str,
                 encode: Callable[[Path], tuple[str, str]] = encode_photo, clock: Callable[[], float] = time.time,
                 before: Callable[[], None] | None = None):
        self.api = api
        self.log = log
        self.idle_seconds = idle_seconds
        self.pending = pending  # done 이름(stem) 집합 → [(방, 사진 경로)] 새것부터
        self.state_path = state_path
        self.label = label
        self.encode = encode
        self.clock = clock
        self.before = before  # 읽기 전에 할 일(서랍에서 새 사진 받기, 오래된 사진 지우기)
        self.next_at = clock() + 120
        self.pause_until = 0.0
        try:
            self.done: dict = json.loads(state_path.read_text(encoding="utf-8")).get("done") or {}
        except (OSError, ValueError):
            self.done = {}

    def _save(self) -> None:
        while len(self.done) > DONE_KEEP:
            self.done.pop(next(iter(self.done)))
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        self.state_path.write_text(json.dumps({"done": self.done}, ensure_ascii=False), encoding="utf-8")

    def maybe_run(self) -> int:
        if self.before:
            try:
                self.before()
            except Exception as exc:
                self.log(f"📷 {self.label} 사진 받기 실패(다음에 다시): {type(exc).__name__}")
        now = self.clock()
        if now < self.next_at or now < self.pause_until:
            return 0
        self.next_at = now + EVERY
        if self.idle_seconds() < IDLE_NEED:
            return 0
        try:
            return self.run_once()
        except Exception as exc:  # 어떤 오류도 도우미를 멈추지 않는다
            self.log(f"📷 {self.label} 읽기 실패(다음에 다시): {type(exc).__name__}: {str(exc)[:100]}")
            return 0

    def run_once(self) -> int:
        todo = self.pending(set(self.done.values()))
        sent = found = 0
        for room, path in todo[:MAX_PER_PASS]:
            if self.idle_seconds() < IDLE_NEED:
                break
            try:
                digest = file_hash(path)
            except OSError:
                continue
            if digest in self.done:
                self.done[digest] = path.stem
                continue
            try:
                b64, mime = self.encode(path)
            except Exception:  # 깨진 사진 - 건너뜀
                self.done[digest] = path.stem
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
            sent += 1
            found += int(r.get("tracking", 0) or 0)
        if sent:
            self._save()
            self.log(f"📷 {self.label} {sent}장 읽음(Claude): 송장번호 {found}개")
        return sent
