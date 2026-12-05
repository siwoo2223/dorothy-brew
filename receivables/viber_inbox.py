"""PC 바이버(Viber) 채팅 목록에서 새로 온 메시지를 읽는다 - 카톡 수신(kakao_inbox)과 같은 방식.

2026-12-05 요청 - "옵시디언 / 회사 / 클로드 / 카톡 / 바이버 / 내휴대폰 / 내 컴퓨터 모두 상호 호환이 되어야 되고, 상시 업데이트":
사무실 PC 바이버 창 왼쪽 채팅 목록을 몇 분마다 그림으로 찍어 글자 인식(OCR)하고,
새로 바뀐 방을 사이트(→ 도로시)와 Leo-Brain raw/바이버/_수신 에 남긴다.

- 방을 열지 않는다(목록만 읽음).
- 바이버가 맨 앞 창이고 사람이 쓰는 중이면 건드리지 않는다.
- 최소화·숨김 상태면 PC 를 안 쓸 때만 잠깐(활성화하지 않고) 꺼냈다가 원래대로 돌려놓는다.
- 바이버는 목록 창이 따로 없어서, 창 왼쪽 절반을 읽고 시간 글자가 있는 오른쪽 끝까지를 목록 칸으로 본다.
"""
from __future__ import annotations

import os
import sys
import time
from pathlib import Path
from typing import Callable

from .kakao_inbox import ChatRow, is_time_label, looks_like_chat_list, parse_chat_list, split_merged
from .kakao_names import OcrLine

LEFT_SHARE = 0.8  # 창 왼쪽 이만큼에서 목록 칸을 찾는다
# 2026-12-06 요청 - "바이버는 더 넓게 봐줘": 예전에는 창 왼쪽 절반(0.5)만 읽어서, 창이 좁거나 목록 칸이 넓으면
# 목록 오른쪽 끝의 시간 글자가 잘려 '채팅 목록이 안 보입니다'만 3분마다 떴다. 이제 창의 80% 까지 읽고,
# 목록 칸의 끝은 오른쪽 끝이 나란한 시간 글자 무리(목록 시간은 모두 오른쪽 정렬)에서 찾는다.
ALIGN_PX = 14  # 오른쪽 끝이 이 안에서 맞으면 같은 줄(칸)의 시간으로 본다


def list_panel(lines: list[OcrLine], left: float, width: float) -> tuple[list[OcrLine], float]:
    """창 OCR 줄 → (목록 칸 줄들, 목록 칸 너비).

    목록 칸의 시간 글자는 모두 오른쪽 끝이 나란하다. 오른쪽 대화창의 메시지 시간은 흩어져 있고 목록보다 오른쪽이다.
    그래서 오른쪽 끝이 나란한 시간 글자 무리(2개 이상) 가운데 가장 왼쪽 무리를 목록 칸의 끝으로 본다.
    """
    cut = left + width * LEFT_SHARE
    near = [ln for ln in lines if ln.x < cut]
    times = sorted((ln for ln in near if is_time_label(ln.text)), key=lambda t: t.x + t.w)
    groups: list[list[OcrLine]] = []
    for t in times:
        if groups and (t.x + t.w) - (groups[-1][0].x + groups[-1][0].w) <= ALIGN_PX:
            groups[-1].append(t)
        else:
            groups.append([t])
    best = next((g for g in groups if len(g) >= 2), None)
    if best is None:
        return near, cut - left
    right = max(t.x + t.w for t in best) + 4
    return [ln for ln in near if ln.x < right], right - left


def default_brain_dir() -> Path | None:
    """Leo-Brain raw/바이버/_수신. .env 의 KF_BRAIN_VIBER_DIR 가 있으면 그것(빈 값이면 끔)."""
    env = os.getenv("KF_BRAIN_VIBER_DIR")
    if env is not None:
        return Path(env) if env.strip() else None
    raw = Path(r"G:\내 드라이브\LEO\Leo-Brain\raw")
    return raw / "바이버" / "_수신" if raw.is_dir() else None


def _viber_window() -> int | None:
    """Viber.exe 의 가장 큰 최상위 창."""
    import win32api
    import win32con
    import win32gui
    import win32process

    found: list[tuple[int, int]] = []

    def visit(hwnd, _):
        try:
            if not win32gui.GetWindowText(hwnd):
                return True
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            h = win32api.OpenProcess(win32con.PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            try:
                exe = win32process.GetModuleFileNameEx(h, 0)
            finally:
                win32api.CloseHandle(h)
            if os.path.basename(exe).lower() != "viber.exe":
                return True
            l, t, r, b = win32gui.GetWindowRect(hwnd)
            found.append(((r - l) * (b - t), hwnd))
        except Exception:
            pass
        return True

    win32gui.EnumWindows(visit, None)
    found = [f for f in found if f[0] > 200 * 200] or found
    return max(found)[1] if found else None


def _read(img, left: int, top: int, width: int):
    """창 그림 → (방 줄들, OCR 줄들). 목록 칸은 창 왼쪽 LEFT_SHARE 안에서 시간 글자의 오른쪽 끝까지."""
    from .kakao_inbox import _ocr_image

    img = img.crop((0, 0, int(img.width * LEFT_SHARE), img.height))
    ocr = _ocr_image(img, left, top)
    lines, panel_w = list_panel(split_merged(ocr, left, width * LEFT_SHARE), left, width)
    return parse_chat_list(lines, left, panel_w), ocr


def read_chat_list_windows(user_busy: bool, log: Callable[[str], None]) -> list[ChatRow] | None:
    import win32con
    import win32gui

    from .kakao_inbox import _capture_window, save_debug
    from .kakao_names import _dpi_aware

    _dpi_aware()
    main = _viber_window()
    if not main:
        return None  # 바이버가 안 켜져 있음
    fg = win32gui.GetForegroundWindow()
    if user_busy and fg == main:
        return None
    hidden = not win32gui.IsWindowVisible(main)
    minimized = bool(win32gui.IsIconic(main))
    if (hidden or minimized) and user_busy:
        return None
    shown = False
    try:
        if hidden or minimized:
            win32gui.ShowWindow(main, win32con.SW_SHOWNOACTIVATE)
            shown = True
            time.sleep(0.8)
        img = _capture_window(main)
        left, top, right, _bottom = win32gui.GetWindowRect(main)
        if img is None:
            if user_busy:
                return None
            from PIL import ImageGrab

            img = ImageGrab.grab(bbox=win32gui.GetWindowRect(main), all_screens=True)
        width = right - left
        rows, ocr = _read(img, left, top, width)
        if not looks_like_chat_list(rows) and not user_busy:
            # 호환성 모드 바이버는 PrintWindow 그림이 비거나 배율이 어긋날 수 있다 → 잠깐 맨 앞에 두고 화면 그대로
            from PIL import ImageGrab

            from .kakao_inbox import topmost

            topmost(main, True)
            try:
                left, top, right, _bottom = win32gui.GetWindowRect(main)
                img = ImageGrab.grab(bbox=(left, top, right, _bottom), all_screens=True)
            finally:
                topmost(main, False)
            rows, ocr = _read(img, left, top, right - left)
            if not looks_like_chat_list(rows):
                save_debug("viber", img, ocr)
    finally:
        if shown:
            try:
                win32gui.ShowWindow(main, win32con.SW_HIDE if hidden else win32con.SW_SHOWMINNOACTIVE)
            except Exception:
                pass
    if not looks_like_chat_list(rows):
        log("바이버 새 메시지 확인: 바이버 창에 채팅 목록이 안 보입니다(통화·설정 화면 등).")
        return None
    return rows


if sys.platform != "win32":
    def read_chat_list_windows(user_busy: bool, log: Callable[[str], None]) -> list[ChatRow] | None:  # noqa: F811
        return None
