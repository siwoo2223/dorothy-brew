"""밤 전체 읽기 대화(정확한 글·보낸 사람)를 사이트 '고객 요청·송장 장부'로 올리기 (2026-12-16).

Leo: "OCR 를 대체할 수 있는 게 없을까?" → 밤 전체 읽기 파일, "최근 3일이 아니라 30일로 진행을 해 줄 수 있을까?"
사이트에는 채팅 목록 글이 3일만 남지만, 밤 전체 읽기(night_read)는 카톡 '대화 내용 저장' txt 를 날짜별로
Leo-Brain raw/카카오톡/_대화/YYYY-MM-DD.md 에 남긴다. 이건 글자 인식이 아니라 카톡이 직접 만든 글이라
보낸 사람·시각·글 전체가 정확하다. 그래서 최근 30일 날짜 파일에서 이름에 KF 가 들어간 방의 메시지만 골라
kakao_agent.php action=reqlog_messages 로 올린다. 사이트(kf_reqlog_ingest_messages)가
  - 직원(james, KF 손팀장 …)이 보낸 글은 요청에서 빼고,
  - 고객 요청 뒤에 직원 답이 있으면 '처리함(자동)'으로 남긴다.
- 언제: 도우미가 켜질 때 한 번(밀린 날 모두) + 밤 전체 읽기가 날짜 파일을 새로 쓰면(파일 크기·수정 시각이 바뀌면) 그날 다시.
- 이미 올린 날짜 파일은 logs/reqlog_upload.json 에 크기·수정 시각으로 기억. 사이트도 같은 글은 한 줄만 남긴다.
- 바이버는 대화 저장 기능이 없어 날짜 파일도 글자 인식이라 올리지 않는다.
- 끄기: .env KF_REQLOG_UPLOAD=0. 순수 함수(parse_day_file, parse_messages)는 tests/test_reqlog_upload.py.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT / "logs" / "reqlog_upload.json"
DAYS = 30
BATCH = 300
EVERY = 1800  # 30분마다 새 날짜 파일이 있는지 본다

# PC 카톡 '대화 내용 저장' 한 줄: [보낸 사람] [오후 3:12] 내용
LINE_RE = re.compile(r"^\[(?P<sender>[^\]]+)\]\s*\[(?P<ampm>오전|오후)\s*(?P<h>\d{1,2}):(?P<m>\d{2})\]\s?(?P<text>.*)$")


def parse_day_file(text: str) -> list[tuple[str, list[str]]]:
    """night_read.append_room 이 쓴 날짜 파일 → [(방, 줄들)]. '## 방' / 빈 줄 / ``` … ``` 모양만."""
    lines = text.splitlines()
    out: list[tuple[str, list[str]]] = []
    i = 0
    while i < len(lines):
        ln = lines[i]
        if ln.startswith("## ") and [x.strip() for x in lines[i + 1:i + 3]] == ["", "```"]:
            title = ln[3:].strip()
            j = i + 3
            body: list[str] = []
            while j < len(lines) and lines[j].strip() != "```":
                body.append(lines[j])
                j += 1
            out.append((title, body))
            i = j + 1
            continue
        i += 1
    return out


def parse_messages(lines: list[str], day: dt.date) -> list[dict]:
    """대화 줄 → [{sender, at, text}]. 줄바꿈된 메시지는 앞 메시지에 이어 붙인다."""
    out: list[dict] = []
    for ln in lines:
        m = LINE_RE.match(ln.strip())
        if m:
            h = int(m["h"]) % 12 + (12 if m["ampm"] == "오후" else 0)
            at = dt.datetime.combine(day, dt.time(h, int(m["m"])))
            out.append({"sender": m["sender"].strip(), "at": at.strftime("%Y-%m-%d %H:%M:%S"), "text": m["text"].strip()})
        elif out and ln.strip():
            out[-1]["text"] = (out[-1]["text"] + "\n" + ln.strip())[:1000]
    return [x for x in out if x["text"]]


def kf_room(title: str) -> bool:
    return "kf" in (title or "").lower()


def day_messages(text: str, day: dt.date) -> list[dict]:
    """날짜 파일 → 올릴 메시지들(이름에 KF 가 들어간 방만). 방 이름은 각 메시지에."""
    out: list[dict] = []
    for title, body in parse_day_file(text):
        if not kf_room(title):
            continue
        for msg in parse_messages(body, day):
            out.append({"room": title, **msg})
    return out


def file_day(path: Path) -> dt.date | None:
    try:
        return dt.date.fromisoformat(path.stem[:10])
    except ValueError:
        return None


class ReqlogUploader:
    def __init__(self, api, log: Callable[[str], None], kakao_dir: Path, state_path: Path = STATE_FILE,
                 clock: Callable[[], float] = time.time, today: Callable[[], dt.date] = dt.date.today):
        self.api = api
        self.log = log
        self.dir = kakao_dir
        self.state_path = state_path
        self.clock = clock
        self.today = today
        self.next_at = 0.0
        try:
            self.state: dict = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.state = {}

    def _save(self) -> None:
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        self.state_path.write_text(json.dumps(self.state, ensure_ascii=False, indent=1), encoding="utf-8")

    def pending(self) -> list[Path]:
        """최근 DAYS 일 날짜 파일 중 아직 안 올렸거나 바뀐 것(오래된 날부터)."""
        if not self.dir.is_dir():
            return []
        lo = self.today() - dt.timedelta(days=DAYS)
        out = []
        for p in sorted(self.dir.glob("????-??-??.md")):
            d = file_day(p)
            if d is None or d < lo:
                continue
            st = p.stat()
            if self.state.get(p.name) != [st.st_size, int(st.st_mtime)]:
                out.append(p)
        return out

    def run_once(self) -> int:
        """올린 메시지 수. 사이트가 안 되면 그 파일에서 멈추고 다음에 다시."""
        sent = 0
        for p in self.pending():
            day = file_day(p)
            try:
                msgs = day_messages(p.read_text(encoding="utf-8", errors="replace"), day)
                added = 0
                for i in range(0, len(msgs), BATCH):
                    r = self.api.reqlog_messages(msgs[i:i + BATCH]) or {}
                    added += int(r.get("added", 0) or 0)
                st = p.stat()
                self.state[p.name] = [st.st_size, int(st.st_mtime)]
                self._save()
                sent += len(msgs)
                if msgs:
                    self.log(f"📒 요청·송장 장부: {day} 대화 {len(msgs)}개 올림(새 줄 {added})")
            except Exception as exc:  # 사이트·파일 문제 - 다음에 이 파일부터 다시
                self.log(f"📒 요청·송장 장부 올리기 실패({p.name}): {type(exc).__name__}: {str(exc)[:120]}")
                break
        return sent

    def maybe_run(self) -> int:
        if os.getenv("KF_REQLOG_UPLOAD", "1").strip() in ("0", "off", "false"):
            return 0
        now = self.clock()
        if now < self.next_at:
            return 0
        self.next_at = now + EVERY
        return self.run_once()
