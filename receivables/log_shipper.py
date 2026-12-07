"""도우미 기록을 회사 서버의 기록 보관소(backend/api/dorothy_log.php)로 보낸다.

2026-12-07 - 도로시가 사무실 PC 도우미에서 무슨 일이 있었는지(발송 단계·실패 이유·바이버 첨부 결과)를 볼 수 있게
도우미 기록 파일 끝에 새로 붙은 줄만 몇 분마다 묶어서 올린다.

- 어디까지 보냈는지(파일별 바이트 위치)를 logs/log_ship_state.json 에 적어 두어 같은 줄을 두 번 보내지 않는다.
- 보내기에 실패하면 위치를 그대로 두고 다음에 다시 보낸다. 어떤 오류도 도우미를 멈추지 않는다.
- 연결 키·비밀번호처럼 보이는 값은 [숨김] 으로 바꾼다. 대화 내용은 기록 파일에 없고(방 이름·상태·개수만), 줄도 짧게 자른다.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

BATCH = 200  # 서버가 한 번에 받는 최대 개수
MAX_LINES_PER_RUN = 2000  # 파일마다 한 번에 읽는 최대 줄 수(밀린 것은 다음에)
FIRST_TAIL_BYTES = 64_000  # 처음 보는 파일은 끝부분만 보낸다(옛 기록 전부 X)
LINE_RE = re.compile(r"^\[(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\] ?(.*)$")

_REDACT = [
    (re.compile(r"(?i)\b(x-kf-token|token|password|passwd|pwd|secret|api[_-]?key|authorization|연결 ?키|비밀번호)"
                r"(\s*[:=]\s*|\s+)(bearer\s+)?([^\s,;'\"]+)"), r"\1\2[숨김]"),
    (re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{8,}"), "Bearer [숨김]"),
    (re.compile(r"\b[0-9a-fA-F]{32,}\b"), "[숨김]"),
    (re.compile(r"\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"), "[숨김]"),  # JWT
    (re.compile(r"(?<![A-Za-z0-9])(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{40,}={0,2}"), "[숨김]"),
]


def redact(text: str) -> str:
    for rx, rep in _REDACT:
        text = rx.sub(rep, text)
    return text


def _redact_obj(obj):
    if isinstance(obj, str):
        return redact(obj)
    if isinstance(obj, dict):
        return {k: ("[숨김]" if re.search(r"(?i)token|password|secret|key", str(k)) else _redact_obj(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_redact_obj(v) for v in obj]
    return obj


def guess_level(text: str) -> str:
    if re.search(r"❌|오류|error|traceback|exception", text, re.I):
        return "error"
    if re.search(r"⚠|실패|못 ?찾|못 ?함|못했|문제|warn", text, re.I):
        return "warn"
    return "info"


def parse_time(mm: int, dd: int, h: int, mi: int, s: int, now: dt.datetime) -> dt.datetime:
    """'[MM-DD HH:MM:SS]' 에는 연도가 없다 → 올해로 보고, 미래(하루 넘게)면 작년."""
    try:
        t = now.replace(month=mm, day=dd, hour=h, minute=mi, second=s, microsecond=0)
    except ValueError:  # 2월 29일 등
        t = now.replace(year=now.year - 1, month=mm, day=dd, hour=h, minute=mi, second=s, microsecond=0)
    if t - now > dt.timedelta(days=1):
        t = t.replace(year=t.year - 1)
    return t


@dataclass
class Source:
    path: Path
    kind: str  # 서버 kind (60자 이하)
    jsonl: bool = False  # 한 줄이 JSON 사건(viber_files 사건 기록)
    max_chars: int = 2000


class LogShipper:
    def __init__(self, api, state_path: Path, sources: list[Source], log: Callable[[str], None] = lambda _t: None,
                 now: Callable[[], dt.datetime] = lambda: dt.datetime.now().astimezone()):
        self.api = api
        self.state_path = state_path
        self.sources = sources
        self.log = log
        self.now = now
        self.failures = 0
        try:
            self.offsets: dict[str, int] = {k: int(v) for k, v in
                                            json.loads(state_path.read_text(encoding="utf-8")).get("offsets", {}).items()}
        except (OSError, ValueError, AttributeError):
            self.offsets = {}

    def _save(self) -> None:
        try:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.state_path.with_suffix(".tmp")
            tmp.write_text(json.dumps({"offsets": self.offsets}, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.state_path)
        except OSError:
            pass

    def _start(self, src: Source, size: int) -> int:
        key = str(src.path)
        if key not in self.offsets:  # 처음: 끝부분만
            return max(0, size - FIRST_TAIL_BYTES)
        off = self.offsets[key]
        return 0 if off > size else off  # 파일이 줄었으면(.old 로 넘김) 처음부터

    def _read(self, src: Source) -> list[tuple[int, dict | None]]:
        """새 줄들 → [(이 줄 다음 바이트 위치, entry)]. 끝에 줄바꿈이 없는(쓰는 중) 줄은 다음에."""
        try:
            size = src.path.stat().st_size
        except OSError:
            return []
        key = str(src.path)
        start = self._start(src, size)
        with src.path.open("rb") as f:
            f.seek(start)
            data = f.read()
        pos = start
        if key not in self.offsets:  # 처음 보는 파일: 줄 중간에서 시작했으면 그 줄은 버리고, 시작 위치를 바로 기억
            if start > 0:
                nl = data.find(b"\n")
                if nl < 0:
                    return []
                pos += nl + 1
                data = data[nl + 1:]
            self.offsets[key] = pos
        elif start == 0 and self.offsets[key] > 0:  # 파일이 새로 시작됨(.old 로 넘김)
            self.offsets[key] = 0
        out: list[tuple[int, dict | None]] = []
        for raw in data.split(b"\n")[:-1]:
            pos += len(raw) + 1
            entry = self._entry(src, raw.decode("utf-8", "replace").rstrip("\r"))
            out.append((pos, entry))
            if len(out) >= MAX_LINES_PER_RUN:
                break
        return out

    def _entry(self, src: Source, line: str) -> dict | None:
        if not line.strip():
            return None
        now = self.now()
        if src.jsonl:
            try:
                d = json.loads(line)
            except ValueError:
                return None
            entry = {"at": str(d.get("at") or now.isoformat(timespec="seconds")), "source": "pc",
                     "kind": str(d.get("kind") or src.kind)[:60],
                     "level": d.get("level") if d.get("level") in ("info", "warn", "error") else "info",
                     "message": redact(str(d.get("message") or ""))[:src.max_chars]}
            if isinstance(d.get("data"), dict):
                entry["data"] = _redact_obj(d["data"])
            return entry
        m = LINE_RE.match(line)
        if m:
            mm, dd, h, mi, s = (int(x) for x in m.groups()[:5])
            at = parse_time(mm, dd, h, mi, s, now)
            text = m.group(6)
        else:
            at, text = now, line
        text = redact(text.strip())
        return {"at": at.isoformat(timespec="seconds"), "source": "pc", "kind": src.kind[:60],
                "level": guess_level(text), "message": text[:src.max_chars]}

    def ship(self) -> int:
        """새 줄을 보낸다. 반환: 보낸 개수. 실패해도 예외를 내지 않는다."""
        sent = 0
        try:
            for src in self.sources:
                items = self._read(src)
                key = str(src.path)
                for i in range(0, len(items), BATCH):
                    chunk = items[i:i + BATCH]
                    entries = [e for _, e in chunk if e]
                    if entries:
                        try:
                            self.api.log_append(entries)
                        except Exception as exc:
                            self.failures += 1
                            if self.failures in (1, 10) or self.failures % 100 == 0:
                                self.log(f"기록 보관소로 보내지 못함(다음에 다시): {type(exc).__name__}: {str(exc)[:150]}")
                            self._save()
                            return sent
                    self.offsets[key] = chunk[-1][0]
                    self._save()
                    sent += len(entries)
                    self.failures = 0
            self._save()
        except Exception as exc:  # 도우미가 멈추지 않게
            self.log(f"기록 보내기 오류(무시하고 계속): {type(exc).__name__}: {exc}")
        return sent
