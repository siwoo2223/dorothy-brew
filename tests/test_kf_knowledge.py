"""kf-project 업무 지식 → Leo-Brain 복사 테스트. 내용은 모두 만든 값."""

from pathlib import Path

from receivables import kf_knowledge as kk


def _tree(tmp_path: Path) -> tuple[Path, Path, Path]:
    proj = tmp_path / "kf-project"
    (proj / "docs" / "sub").mkdir(parents=True)
    (proj / "backend").mkdir()
    (proj / "node_modules" / "x").mkdir(parents=True)
    (proj / ".claude" / "worktrees" / "w1").mkdir(parents=True)
    (proj / ".git").mkdir()
    (proj / "CLAUDE.md").write_text("# 규칙\n샘플", encoding="utf-8")
    (proj / "README.md").write_text("readme", encoding="utf-8")
    (proj / "docs" / "직원.md").write_text("| 이름 | 역할 |\n|---|---|\n| 가나 | 테스트 |", encoding="utf-8")
    (proj / "docs" / "sub" / "규칙.md").write_text("r", encoding="utf-8")
    (proj / "docs" / "img.png").write_bytes(b"x")
    (proj / "backend" / "CLAUDE.md").write_text("b", encoding="utf-8")
    (proj / "backend" / "notes.md").write_text("n", encoding="utf-8")
    (proj / ".env").write_text("SECRET=1", encoding="utf-8")
    (proj / "node_modules" / "x" / "CLAUDE.md").write_text("no", encoding="utf-8")
    (proj / ".claude" / "worktrees" / "w1" / "CLAUDE.md").write_text("no", encoding="utf-8")
    (proj / ".claude" / "팀규칙.md").write_text("c", encoding="utf-8")
    (proj / ".git" / "x.md").write_text("no", encoding="utf-8")
    home = tmp_path / "home"
    mem = home / ".claude" / "projects" / kk._memory_slug(proj) / "memory"
    mem.mkdir(parents=True)
    (mem / "MEMORY.md").write_text("m", encoding="utf-8")
    other = home / ".claude" / "projects" / (kk._memory_slug(proj) + "--claude-worktrees-w1") / "memory"
    other.mkdir(parents=True)
    (other / "no.md").write_text("no", encoding="utf-8")
    dest = tmp_path / "Leo-Brain" / "_원본" / "kf-project"
    dest.parent.mkdir(parents=True)
    return proj, home, dest


def test_find_sources_whitelist(tmp_path):
    proj, home, _ = _tree(tmp_path)
    names = [n for n, _ in kk.find_sources(proj, home)]
    assert names == sorted([
        "CLAUDE.md", "backend__CLAUDE.md", "claude__팀규칙.md", "docs__sub__규칙.md", "docs__직원.md", "memory__MEMORY.md",
    ])


def test_dest_name():
    assert kk.dest_name("docs/a b.md") == "docs__a b.md"
    assert kk.dest_name(".claude/x.md") == "claude__x.md"
    assert kk.dest_name("_x/y:z.md") == "x__y-z.md"


def test_copy_once_and_only_changes(tmp_path):
    proj, home, dest = _tree(tmp_path)
    logs: list[str] = []
    t = [1000.0]
    ex = kk.KfKnowledgeExporter(logs.append, tmp_path / "st.json", proj, dest, home=home, now=lambda: t[0])
    assert ex.check() == 6
    assert (dest / "docs__직원.md").read_text(encoding="utf-8").startswith("| 이름")
    assert not (dest / ".env").exists()
    assert ex.check() == 0  # 하루 안에는 다시 안 함
    t[0] += kk.CHECK_SECONDS
    assert ex.check() == 0  # 바뀐 것 없음
    (proj / "docs" / "직원.md").write_text("바뀜", encoding="utf-8")
    assert ex.check(force=True) == 1
    (proj / "docs" / "sub" / "규칙.md").unlink()
    ex.check(force=True)
    assert (dest / "docs__sub__규칙.md").exists()  # 원본이 없어져도 지우지 않음
    assert any("📚" in m for m in logs)


def test_missing_dirs_are_quiet(tmp_path):
    logs: list[str] = []
    assert kk.KfKnowledgeExporter(logs.append, tmp_path / "s.json", None, tmp_path).check() == 0
    ex = kk.KfKnowledgeExporter(logs.append, tmp_path / "s.json", tmp_path / "없음", tmp_path / "a" / "b")
    assert ex.check() == 0 and ex.check(force=True) == 0
    assert len(logs) == 1  # 한 번만 알림
    proj, home, _ = _tree(tmp_path)
    ex2 = kk.KfKnowledgeExporter(logs.append, tmp_path / "s2.json", proj, tmp_path / "드라이브없음" / "kf", home=home)
    assert ex2.check() == 0


def test_env_off(monkeypatch):
    monkeypatch.setenv("KF_PROJECT_DIR", "")
    monkeypatch.setenv("KF_BRAIN_KF_DIR", "")
    assert kk.default_project_dir() is None and kk.default_dest_dir() is None


def test_too_big_skipped(tmp_path, monkeypatch):
    proj, home, dest = _tree(tmp_path)
    monkeypatch.setattr(kk, "MAX_BYTES", 3)
    logs: list[str] = []
    n = kk.KfKnowledgeExporter(logs.append, tmp_path / "s.json", proj, dest, home=home).check()
    assert n == 4  # 1바이트짜리 넷만(backend·claude·sub·memory)
    assert any("너무 커서" in m for m in logs)
