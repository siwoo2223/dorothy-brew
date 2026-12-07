"""kf-project(이 PC 의 Claude Code 작업 폴더) 의 업무 지식 글(.md)을 Leo-Brain _원본/kf-project 로 복사한다.

2026-12-08 요청(GitHub #213) - "kf-project 의 회사 업무 내용(직원·업무 규칙 등)을 Leo-Brain 위키에 최신 상태로".
- 읽는 곳(읽기만): kf-project 폴더의 CLAUDE.md(하위 폴더 것 포함), docs/ 아래 .md,
  그리고 Claude Code 가 이 폴더용으로 쌓는 메모(~/.claude/projects/<kf-project 폴더>/memory/*.md).
  .git, node_modules, vendor, .claude/worktrees 같은 곳은 보지 않는다. .md 말고는 복사하지 않는다(.env 등 비밀 파일 제외).
- 쓰는 곳: Leo-Brain\\_원본\\kf-project\\ (구글 드라이브 PC 앱이 올린다). 경로는 '__' 로 이어 한 폴더에 둔다
  (예: docs/직원.md → docs__직원.md, 메모 → memory__이름.md). 내용이 같으면 다시 쓰지 않는다.
  원본이 없어져도 Leo-Brain 쪽 파일은 지우지 않는다.
- 비밀번호·계좌 같은 민감한 줄은 도로시 앱이 위키 페이지(wiki/kf-project)를 만들 때 뺀다. 이 복사본은 사장님 드라이브 안에만 있다.
- 하루 한 번(켠 뒤 처음 확인 때 + 그 뒤 하루마다). 어떤 오류도 도우미를 멈추지 않는다.

.env:
  KF_PROJECT_DIR        kf-project 폴더(기본 %USERPROFILE%\\kf-project, 빈 값이면 끔)
  KF_BRAIN_KF_DIR       복사할 곳(기본 G:\\내 드라이브\\LEO\\Leo-Brain\\_원본\\kf-project, 빈 값이면 끔)
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Callable

MAX_FILES = 100
MAX_BYTES = 1_000_000
SKIP_DIRS = {".git", "node_modules", "vendor", "worktrees", "__pycache__", ".venv", "venv", "dist", "build", "cache", "logs"}
CHECK_SECONDS = 24 * 3600
_BAD_CHARS = re.compile(r'[\\/:*?"<>|]')


def _env_path(name: str, default: Callable[[], Path | None]) -> Path | None:
    env = os.getenv(name)
    if env is not None:
        return Path(os.path.expandvars(env.strip())) if env.strip() else None
    return default()


def default_project_dir() -> Path | None:
    def guess() -> Path | None:
        p = Path(os.environ.get("USERPROFILE") or Path.home()) / "kf-project"
        return p if p.is_dir() else None
    return _env_path("KF_PROJECT_DIR", guess)


def default_dest_dir() -> Path | None:
    def guess() -> Path | None:
        brain = Path(r"G:\내 드라이브\LEO\Leo-Brain")
        return brain / "_원본" / "kf-project" if brain.is_dir() else None
    return _env_path("KF_BRAIN_KF_DIR", guess)


def _memory_slug(project: Path) -> str:
    """Claude Code 가 ~/.claude/projects 아래에 쓰는 폴더 이름(경로의 글자·숫자 말고는 '-')."""
    return re.sub(r"[^A-Za-z0-9]", "-", str(project))


def memory_dirs(project: Path, home: Path | None = None) -> list[Path]:
    base = (home or Path(os.environ.get("USERPROFILE") or Path.home())) / ".claude" / "projects"
    if not base.is_dir():
        return []
    want = _memory_slug(project).lower()
    out = []
    for d in base.iterdir():
        if d.is_dir() and d.name.lower() == want and (d / "memory").is_dir():
            out.append(d / "memory")
    return out


def find_sources(project: Path, home: Path | None = None) -> list[tuple[str, Path]]:
    """(복사할 이름, 원본 경로) 목록. 이름 순."""
    found: dict[str, Path] = {}

    def add(name: str, p: Path) -> None:
        if len(found) < MAX_FILES and name not in found:
            found[name] = p

    for root, dirs, files in os.walk(project):
        rel_root = Path(root).relative_to(project)
        dirs[:] = sorted(d for d in dirs if d.lower() not in SKIP_DIRS and not (d.startswith(".") and d != ".claude"))
        in_docs = len(rel_root.parts) > 0 and rel_root.parts[0].lower() == "docs"
        in_claude = len(rel_root.parts) > 0 and rel_root.parts[0] == ".claude"
        for f in sorted(files):
            if not f.lower().endswith(".md"):
                continue
            if f.upper() == "CLAUDE.MD" or in_docs or (in_claude and len(rel_root.parts) == 1):
                rel = (rel_root / f).as_posix()
                add(dest_name(rel), Path(root) / f)
    for mem in memory_dirs(project, home):
        for f in sorted(mem.glob("*.md")):
            add(dest_name(f"memory/{f.name}"), f)
    return sorted(found.items())


def dest_name(rel: str) -> str:
    """'docs/직원.md' → 'docs__직원.md', '.claude/x.md' → 'claude__x.md'. 맨 앞 '_'·'.' 은 떼어 낸다(도로시가 '_' 파일은 건너뜀)."""
    parts = [p.lstrip("._") or "x" for p in rel.replace("\\", "/").split("/") if p]
    name = "__".join(_BAD_CHARS.sub("-", p) for p in parts)
    return name[:150]


class KfKnowledgeExporter:
    def __init__(self, log: Callable[[str], None], state_path: Path, project: Path | None, dest: Path | None,
                 home: Path | None = None, now: Callable[[], float] = time.time) -> None:
        self.log, self.state_path, self.project, self.dest, self.home, self.now = log, state_path, project, dest, home, now
        self._warned: set[str] = set()

    def _warn_once(self, msg: str) -> None:
        if msg not in self._warned:
            self._warned.add(msg)
            self.log(msg)

    def _load(self) -> dict:
        try:
            return json.loads(self.state_path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def _save(self, st: dict) -> None:
        try:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            self.state_path.write_text(json.dumps(st, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass

    def due(self) -> bool:
        last = self._load().get("last_run")
        return last is None or self.now() - float(last) >= CHECK_SECONDS

    def check(self, force: bool = False) -> int:
        """하루 한 번(force 면 바로). 반환: 새로 쓰거나 바꾼 파일 수."""
        if self.project is None or self.dest is None:
            return 0
        if not force and not self.due():
            return 0
        if not self.project.is_dir():
            self._warn_once(f"kf-project 폴더가 안 보여요({self.project}). 업무 지식 복사를 건너뜁니다.")
            return 0
        if not self.dest.parent.is_dir():
            self._warn_once(f"Leo-Brain 폴더가 안 보여요({self.dest.parent}). 구글 드라이브가 켜져 있는지 확인해 주세요.")
            return 0
        self.dest.mkdir(exist_ok=True)
        changed: list[str] = []
        for name, src in find_sources(self.project, self.home):
            try:
                if src.stat().st_size > MAX_BYTES:
                    self._warn_once(f"kf-project 업무 지식: {name} 은(는) 너무 커서 건너뜁니다.")
                    continue
                data = src.read_bytes()
                target = self.dest / name
                if target.is_file() and target.read_bytes() == data:
                    continue
                tmp = target.with_name(target.name + ".tmp")
                tmp.write_bytes(data)
                os.replace(tmp, target)
                changed.append(name)
            except OSError as exc:
                self.log(f"kf-project 업무 지식 복사 실패({name}): {type(exc).__name__}")
        st = self._load()
        st["last_run"] = self.now()
        self._save(st)
        if changed:
            more = f" 외 {len(changed) - 5}개" if len(changed) > 5 else ""
            self.log(f"📚 kf-project 업무 지식 {len(changed)}개를 Leo-Brain 에 넣었습니다: {', '.join(changed[:5])}{more}")
        return len(changed)
