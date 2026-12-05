import os
import time

from receivables.file_watch import FileInfo, FileWatcher, pick_new, safe_name


def test_pick_new_first_run_only_recent_and_settled():
    now = 1_000_000.0
    files = [FileInfo("C:/k/old.jpg", "old.jpg", 10, now - 5 * 86400),
             FileInfo("C:/k/new.jpg", "new.jpg", 10, now - 3600),
             FileInfo("C:/k/writing.pdf", "writing.pdf", 10, now - 3),
             FileInfo("C:/k/x.crdownload", "x.crdownload", 10, now - 3600)]
    new, mem = pick_new(files, {}, now, first_run=True)
    assert [f.rel for f in new] == ["new.jpg"]
    assert "C:/k/old.jpg" in mem and "C:/k/writing.pdf" not in mem
    again, _ = pick_new(files, mem, now + 60, first_run=False)
    assert [f.rel for f in again] == ["writing.pdf"]


def test_safe_name():
    assert safe_name('견적:12/5?.xlsx') == "견적_12_5_.xlsx"


def test_watcher_copies_and_lists(tmp_path):
    src, dest = tmp_path / "카카오톡 받은 파일", tmp_path / "brain" / "_파일"
    (src / "KF - 빨통").mkdir(parents=True)
    f = src / "KF - 빨통" / "1205 킹스푸드 재고리스트.xlsx"
    f.write_bytes(b"x" * 2048)
    old = time.time() - 120
    os.utime(f, (old, old))
    logs = []
    w = FileWatcher(logs.append, tmp_path / "state.json", sources=[("카톡", [src], dest)])
    assert w.check() == 1
    day = time.strftime("%Y-%m-%d", time.localtime(old))
    assert (dest / day / "1205 킹스푸드 재고리스트.xlsx").read_bytes() == b"x" * 2048
    line = (dest / f"{day}.md").read_text(encoding="utf-8")
    assert "1205 킹스푸드 재고리스트.xlsx (2.0KB) | 폴더 KF - 빨통" in line
    assert w.check() == 0  # 같은 파일은 다시 복사하지 않음
