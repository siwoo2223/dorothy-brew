"""PC 카톡·바이버가 받은 파일·사진을 Leo-Brain 원본 폴더로 복사하고 날짜별 목록을 남긴다.

2026-12-06 요청 - "안에있는파일도 다 알고 있어야되 사진들도" / 고른 방식: "Leo-Brain에 복사 + 목록":
PC 카톡은 받은 파일을 'Documents\\카카오톡 받은 파일'에, 바이버는 'Documents\\ViberDownloads'에 저장한다.
방을 열지 않고 이 폴더들만 3분마다 살펴서, 새로 생긴 파일을
  Leo-Brain raw/카카오톡/_파일/YYYY-MM-DD/파일   (바이버는 raw/바이버/_파일/...)
로 복사하고 같은 폴더의 YYYY-MM-DD.md 에 한 줄씩 적는다(밤 정리 작업이 읽는다).

- 원본 파일은 건드리지 않는다(복사만).
- 아직 받는 중인 파일(방금 바뀐 파일, .tmp/.part 등)은 다음 차례에 본다.
- 너무 큰 파일(기본 100MB 넘음)은 복사하지 않고 목록에만 적는다(.env KF_FILE_COPY_MAX_MB).
- 처음 켤 때는 최근 2일 안에 받은 파일만 복사하고 그 전 것은 기준으로만 기억한다.
- 폴더는 .env 로 바꿀 수 있다: KF_KAKAO_FILES_DIR / KF_VIBER_FILES_DIR (여러 개는 ; 로 구분, 빈 값이면 끔).

순수 함수(pick_new, safe_name, format_line)는 tests/test_file_watch.py.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import shutil
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

SKIP_SUFFIXES = (".tmp", ".part", ".crdownload", ".download", ".partial")
SKIP_NAMES = ("desktop.ini", "thumbs.db")
# 바이버 문서는 viber_files 가 내용까지 읽어 raw/바이버/첨부 에 넣으므로 여기서는 건너뛴다(같은 파일 두 번 복사 방지) - 2026-12-08
VIBER_DOC_SUFFIXES = (".xlsx", ".xlsm", ".xls", ".csv", ".pdf", ".docx")
SETTLE_SECONDS = 20  # 마지막으로 바뀐 지 이만큼 지나야 다 받은 것으로 본다
FIRST_RUN_DAYS = 2
BRAIN_RAW = Path(r"G:\내 드라이브\LEO\Leo-Brain\raw")


@dataclass
class FileInfo:
    path: str  # 원본 전체 경로
    rel: str  # 지켜보는 폴더 안의 상대 경로(하위 폴더가 방 이름일 때가 있다)
    size: int
    mtime: float


def pick_new(files: list[FileInfo], seen: dict[str, list], now: float, first_run: bool,
             settle: float = SETTLE_SECONDS, first_days: int = FIRST_RUN_DAYS) -> tuple[list[FileInfo], dict[str, list]]:
    """새로 생기거나 바뀐 파일 고르기. 반환: (복사할 파일, 새 기억)."""
    out: list[FileInfo] = []
    memory = dict(seen)
    for f in files:
        name = Path(f.path).name.lower()
        if name in SKIP_NAMES or name.endswith(SKIP_SUFFIXES) or name.startswith("~$"):
            continue
        if now - f.mtime < settle:
            continue  # 아직 받는 중일 수 있다
        prev = memory.get(f.path)
        if prev and int(prev[0]) == f.size and abs(float(prev[1]) - f.mtime) < 1:
            continue
        memory[f.path] = [f.size, f.mtime]
        if first_run and now - f.mtime > first_days * 86400:
            continue  # 처음엔 예전 파일을 한꺼번에 복사하지 않는다
        out.append(f)
    return sorted(out, key=lambda f: f.mtime), memory


def safe_name(name: str) -> str:
    """구글 드라이브·윈도우에서 문제 되는 글자를 뺀 파일 이름."""
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip().rstrip(".")
    return name or "파일"


def unique_path(folder: Path, name: str) -> Path:
    p = folder / safe_name(name)
    stem, suffix, n = p.stem, p.suffix, 2
    while p.exists():
        p = folder / f"{stem} ({n}){suffix}"
        n += 1
    return p


def human_size(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f}{unit}" if unit == "B" else f"{n:.1f}{unit}"
        n /= 1024
    return f"{n}B"


def format_line(f: FileInfo, copied: Path | None, note: str = "") -> str:
    when = dt.datetime.fromtimestamp(f.mtime).strftime("%H:%M")
    sub = str(Path(f.rel).parent)
    where = f" | 폴더 {sub}" if sub not in ("", ".") else ""
    if copied is not None:
        target = f"[[{copied.parent.name}/{copied.name}]]"
    else:
        target = f"복사 안 함({note}) · 원본 {f.path}"
    return f"- {when} | {Path(f.rel).name} ({human_size(f.size)}){where} → {target}"


def default_sources() -> list[tuple[str, list[Path], Path | None]]:
    """[(이름, 지켜볼 폴더들, Leo-Brain 복사 폴더)]"""
    home = Path.home()
    docs = [home / "Documents", home / "OneDrive" / "Documents", home / "OneDrive" / "문서"]

    def folders(env: str, names: list[str]) -> list[Path]:
        val = os.getenv(env)
        if val is not None:
            return [Path(p.strip()) for p in val.split(";") if p.strip()]
        return [d / n for d in docs for n in names if (d / n).is_dir()]

    raw_env = os.getenv("KF_BRAIN_RAW_DIR")
    raw = Path(raw_env) if raw_env else BRAIN_RAW
    ok = raw.is_dir()
    return [
        ("카톡", folders("KF_KAKAO_FILES_DIR", ["카카오톡 받은 파일", "KakaoTalk Downloads"]),
         raw / "카카오톡" / "_파일" if ok else None),
        # 2026-12-08: 바이버 엑셀·PDF 등 문서는 viber_files(#200)가 raw/바이버/첨부 로 넣는다 → 여기서는 사진·영상 등만(DOC_SUFFIXES 제외).
        ("바이버", folders("KF_VIBER_FILES_DIR", ["ViberDownloads"]), raw / "바이버" / "_파일" if ok else None),
    ]


def scan(folder: Path, max_files: int = 20000) -> list[FileInfo]:
    out: list[FileInfo] = []
    if not folder.is_dir():
        return out
    for root, _dirs, names in os.walk(folder):
        for n in names:
            p = Path(root) / n
            try:
                st = p.stat()
            except OSError:
                continue
            out.append(FileInfo(str(p), str(p.relative_to(folder)), st.st_size, st.st_mtime))
            if len(out) >= max_files:
                return out
    return out


class FileWatcher:
    """agent.py 가 3분마다 check() 를 부른다. 화면을 건드리지 않으므로 PC 를 쓰는 중에도 돈다."""

    def __init__(self, log: Callable[[str], None], state_path: Path,
                 sources: list[tuple[str, list[Path], Path | None]] | None = None,
                 now: Callable[[], float] = time.time):
        self.log = log
        self.state_path = state_path
        self.sources = sources if sources is not None else default_sources()
        self.now = now
        self.max_bytes = int(float(os.getenv("KF_FILE_COPY_MAX_MB", "100")) * 1024 * 1024)
        try:
            self.state = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.state = {}
        self.announced = False

    def _save(self) -> None:
        try:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            self.state_path.write_text(json.dumps(self.state, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass

    def check(self) -> int:
        if not self.announced:
            self.announced = True
            for label, folders, dest in self.sources:
                if not folders:
                    self.log(f"{label} 받은 파일 폴더를 찾지 못했습니다(.env 의 KF_{'KAKAO' if label == '카톡' else 'VIBER'}_FILES_DIR 로 지정).")
                elif dest is None:
                    self.log(f"{label} 받은 파일: Leo-Brain 폴더가 없어 복사하지 않습니다.")
                else:
                    self.log(f"{label} 받은 파일 폴더를 지켜봅니다: " + "; ".join(str(f) for f in folders))
        total = 0
        for label, folders, dest in self.sources:
            if dest is None:
                continue
            for folder in folders:
                key = f"{label}|{folder}"
                entry = self.state.get(key) or {}
                first = not entry.get("ready")
                new, memory = pick_new(scan(folder), entry.get("files") or {}, self.now(), first)
                if label == "바이버":
                    new = [f for f in new if not f.path.lower().endswith(VIBER_DOC_SUFFIXES)]
                done = 0
                for f in new:
                    try:
                        done += self._copy(f, dest)
                    except Exception as exc:  # 한 파일 실패가 나머지를 막지 않게
                        self.log(f"{label} 받은 파일 복사 실패(다음에 다시 시도): {Path(f.path).name}: {exc}")
                        memory.pop(f.path, None)
                if len(memory) > 30000:
                    for k in list(memory)[: len(memory) - 30000]:
                        del memory[k]
                self.state[key] = {"ready": True, "files": memory}
                if done:
                    self.log(f"📎 {label} 받은 파일 {done}개를 Leo-Brain 에 복사했습니다.")
                total += done
        self._save()
        return total

    def _copy(self, f: FileInfo, dest: Path) -> int:
        day = dt.datetime.fromtimestamp(f.mtime).strftime("%Y-%m-%d")
        folder = dest / day
        copied: Path | None = None
        note = ""
        if f.size > self.max_bytes:
            note = f"{human_size(self.max_bytes)} 넘음"
        else:
            folder.mkdir(parents=True, exist_ok=True)
            copied = unique_path(folder, Path(f.rel).name)
            shutil.copy2(f.path, copied)
        index = dest / f"{day}.md"
        head = "" if index.exists() else (
            f"# 받은 파일 {day}\n\n발송 도우미가 PC 받은 파일 폴더에서 복사한 파일 목록(시각은 파일이 저장된 시각).\n\n")
        dest.mkdir(parents=True, exist_ok=True)
        with index.open("a", encoding="utf-8") as fp:
            fp.write(head + format_line(f, copied, note) + "\n")
        return 1
