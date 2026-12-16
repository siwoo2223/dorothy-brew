"""사무실 PC 발송 도우미 (발송도우미.bat 으로 실행)

kflogistics 관리자 페이지 > 카톡 발송 에서 만든 발송을 가져와 이 PC 의 카카오톡으로 보낸다.
켜 두기만 하면 된다. 끄려면 이 창을 닫는다. 보내는 중에 ESC 를 1초 누르고 있으면 멈춘다.
"""
from __future__ import annotations

import datetime as dt
import logging
import os
import platform
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv  # noqa: E402

from receivables import (  # noqa: E402
    control, envfile, file_watch, kakao_inbox, lalamove, night_read, viber_inbox, self_update, user_activity)
from receivables import (  # noqa: E402
    customer_photos, forwarder_invoice, kf_knowledge, photo_backfill, reqlog_upload, log_shipper, pc_remote, room_photo, songjang_ocr, viber_files)
from receivables.site_agent import Agent, SiteAPI, SiteError, windows_extract_names, windows_sender  # noqa: E402

VERSION = "2026-12-16i"
UPDATE_CHECK_SECONDS = 3600  # 새 버전 확인 간격
LALAMOVE_CHECK_SECONDS = 900  # 라라무브 배송 완료 확인 간격(15분)
INBOX_CHECK_SECONDS = 180  # 카톡 새 메시지 확인 간격(3분)
VIBER_FILES_SECONDS = 300  # 바이버 받은 첨부 확인 간격(5분)
LOG_SHIP_SECONDS = 300  # 도우미 기록을 사이트 기록 보관소로 보내는 간격(5분)
POLL_SECONDS = 20
LOG_FILE = ROOT / "logs" / "agent.log"
STARTUP_NAME = "KF카톡발송도우미.bat"


def log(text: str) -> None:
    line = f"[{dt.datetime.now():%m-%d %H:%M:%S}] {text}"
    try:
        print(line, flush=True)
    except Exception:
        pass
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    with LOG_FILE.open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def ask(prompt: str) -> str:
    try:
        return input(prompt).strip()
    except EOFError:
        return ""


DEFAULT_SITE = "https://kflogistics-group.com"
TOKEN_RE = re.compile(r"^[0-9a-f]{32,64}$", re.I)


def looks_like_site(url: str) -> bool:
    """사이트 주소처럼 생겼는지(점이 있는 도메인). 연결 키를 주소 칸에 넣는 실수를 잡는다."""
    host = re.sub(r"^https?://", "", url.strip(), flags=re.I).split("/")[0]
    return "." in host and " " not in host and not TOKEN_RE.match(host)


def setup() -> tuple[str, str]:
    url = os.getenv("KF_SITE_URL", "").strip()
    token = os.getenv("KF_AGENT_TOKEN", "").strip()
    # 2026-10-08 - 사이트 주소 칸에 연결 키를 넣어 '4ca0c5…' 라는 주소로 접속하려다 실패한 일이 있었다.
    # 주소와 키가 서로 바뀌어 저장돼 있으면 바로잡고, 주소가 이상하면 다시 묻는다.
    if TOKEN_RE.match(re.sub(r"^https?://", "", url, flags=re.I)) and not TOKEN_RE.match(token):
        token = token if token else re.sub(r"^https?://", "", url, flags=re.I)
        url = DEFAULT_SITE
        envfile.set_values(ROOT / ".env", {"KF_SITE_URL": url, "KF_AGENT_TOKEN": token})
        print("사이트 주소 칸에 연결 키가 들어가 있어 바로잡았습니다.")
    if url and token and looks_like_site(url):
        return url, token
    print("=" * 60)
    print(" 처음 설정: 관리자 페이지 > 카톡 발송 > 설정 에 있는 값을 넣어 주세요.")
    print("=" * 60)
    while True:
        url = ask(f"① 사이트 주소 (그냥 Enter 를 누르면 {DEFAULT_SITE}) : ") or DEFAULT_SITE
        if TOKEN_RE.match(url):
            print("   ↳ 그건 연결 키예요. 연결 키는 다음 칸에 넣고, 여기는 그냥 Enter 를 누르세요.")
            token = url
            continue
        if looks_like_site(url):
            break
        print("   ↳ 사이트 주소가 아닌 것 같아요. 예: https://kflogistics-group.com")
    while True:
        typed = ask("② 연결 키 (관리자 페이지 > 카톡 발송 > 설정 > 키 보기) : ") or token
        if TOKEN_RE.match(typed.strip()):
            token = typed.strip()
            break
        print("   ↳ 연결 키는 영어·숫자로 된 긴 값입니다. 화면의 키를 그대로 복사해 붙여 넣으세요.")
    envfile.set_values(ROOT / ".env", {"KF_SITE_URL": url, "KF_AGENT_TOKEN": token})
    if sys.platform == "win32" and ask("PC를 켤 때 발송 도우미를 자동으로 실행할까요? (Y/N) : ").lower().startswith("y"):
        install_startup()
    return url, token


def install_startup() -> None:
    folder = Path(os.environ.get("APPDATA", "")) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / STARTUP_NAME).write_text(
        f'@echo off\r\ncd /d "{ROOT}"\r\nstart "KF 카톡 발송 도우미" /min cmd /c "{ROOT / "발송도우미.bat"}"\r\n',
        encoding="cp949", errors="replace")
    print(f"자동 실행을 켰습니다: {folder / STARTUP_NAME}")


def main(argv: list[str]) -> int:
    load_dotenv(ROOT / ".env")
    # 2026-12-15 PDF 인보이스를 읽을 때 pypdf 가 숫자 칸 경고('could not convert string to float')를 줄줄이 찍는다 - 읽기엔 문제없음
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    if "--startup" in argv:
        install_startup()
        return 0
    if "--night-read-now" in argv:  # 전체읽기.bat - 밤 전체 읽기를 지금 바로 한 번(2026-12-06)
        rest = argv[argv.index("--night-read-now") + 1:]
        return night_read.main(rest[:1])
    url, token = setup()
    # 2026-10-10 - "컴퓨터가 껐다 켜질 때 계속 (처음 설정이) 나오는데": PC 를 켠 직후엔 인터넷이 아직 안 붙어
    # 첫 연결이 '주소를 찾지 못함'(getaddrinfo)으로 실패하고, 그걸 '사이트 주소가 틀림'으로 보고 주소를 지웠다.
    # → 인터넷 연결 실패는 지우지 않고 기다렸다가 다시 시도한다. 한 번이라도 연결된 적이 있으면 주소·키를 지우지 않는다.
    connected_before = os.getenv("KF_CONNECTED", "") == "1"
    waited = 0
    while True:
        try:
            api = SiteAPI(url, token)
            api.pull(f"{platform.node()} · 도우미 {VERSION} · 시작")
            break
        except (ValueError, SiteError) as exc:
            msg = str(exc)
            if msg.startswith("사이트에 연결하지 못했습니다") and waited < 1800:
                if waited == 0:
                    log("인터넷이 아직 연결되지 않은 것 같습니다. 연결될 때까지 30초마다 다시 시도합니다...")
                time.sleep(30)
                waited += 30
                continue
            log(f"연결 실패: {exc}")
            if connected_before:
                log("전에는 연결됐던 설정이라 그대로 두고 잠시 뒤 다시 시도합니다.")
                return 1  # 발송도우미.bat 이 30초 뒤 다시 켠다
            if "연결 키" in msg:
                envfile.set_values(ROOT / ".env", {"KF_AGENT_TOKEN": ""})
                print("다음에 실행하면 연결 키를 다시 물어봅니다.")
            elif "기능을 찾지 못했습니다" in msg:
                envfile.set_values(ROOT / ".env", {"KF_SITE_URL": ""})
                print("사이트 주소가 잘못된 것 같습니다. 다음에 실행하면 사이트 주소를 다시 물어봅니다.")
            ask("Enter 를 누르면 닫힙니다.")
            return 1
    if not connected_before:
        envfile.set_values(ROOT / ".env", {"KF_CONNECTED": "1"})

    if sys.platform != "win32":
        log("이 도우미는 카카오톡이 설치된 Windows PC 에서만 보낼 수 있습니다.")
        return 1

    agent = Agent(api, windows_sender, log=log, local_stop=control.escape_held, extract_names=windows_extract_names,
                  idle_seconds=user_activity.idle_seconds, input_tick=user_activity.last_input_tick)
    log(f"사이트 {url} 에 연결됐습니다. {POLL_SECONDS}초마다 보낼 메시지를 확인합니다. (끄려면 이 창을 닫으세요)")
    log("PC 를 쓰는 중에는 기다렸다가, 마우스·키보드를 잠시(기본 60초) 안 쓰면 보냅니다. 보내는 중에 손을 대면 바로 멈춥니다.")
    from receivables import room_names
    # 2026-12-16 고객방에 사진으로 온 송장 읽기(고객 요청·송장 장부) - 채팅 목록에 '사진'이 보인 방만 서랍에서 받는다
    cust_photo = customer_photos.make(api, log, user_activity.idle_seconds, user_activity.last_input_tick)
    on_new = (lambda rows: customer_photos.note_rows(cust_photo[0], rows, cust_photo[1])) if cust_photo else None
    inbox = kakao_inbox.InboxWatcher(api, log, ROOT / "logs" / "inbox_state.json", kakao_inbox.default_brain_dir(),
                                     names=room_names.known_rooms(),  # 2026-12-10 방 이름 OCR 고치기
                                     opener=kakao_inbox.open_rows_windows,  # 2026-12-15 확실하지 않은 이름은 방을 열어 창 제목으로
                                     on_new=on_new)
    viber = kakao_inbox.InboxWatcher(api, log, ROOT / "logs" / "viber_state.json", viber_inbox.default_brain_dir(),
                                     reader=viber_inbox.read_chat_list_windows, label="바이버", room_prefix="[바이버] ", source="viber")
    # 2026-12-07 - 바이버로 받은 엑셀·PDF 를 읽어 Leo-Brain raw/바이버/첨부 에 넣는다(파일만 읽음)
    vfiles = viber_files.ViberFilesWatcher(log, ROOT / "logs" / "viber_files_state.json",
                                           viber_files.default_downloads_dir(), viber_files.default_brain_dir(),
                                           db_path=viber_files.default_viber_db(),
                                           events_path=ROOT / "logs" / "viber_files_events.jsonl",
                                           docs_dir=viber_files.default_docs_dir())  # 바이버 문서(엑셀·PDF) 폴더 - 2026-12-08
    # 2026-12-08 - kf-project 업무 지식(.md)을 하루 한 번 Leo-Brain _원본/kf-project 로 복사(#213)
    kfknow = kf_knowledge.KfKnowledgeExporter(log, ROOT / "logs" / "kf_knowledge_state.json",
                                              kf_knowledge.default_project_dir(), kf_knowledge.default_dest_dir())
    # 2026-12-07 - 도우미 기록(사건 정보만)을 사이트 기록 보관소로
    shipper = log_shipper.LogShipper(api, ROOT / "logs" / "log_ship_state.json", [
        log_shipper.Source(LOG_FILE, "agent"),
        log_shipper.Source(ROOT / "logs" / "kakao_trace.log", "kakao_trace", max_chars=500),
        log_shipper.Source(ROOT / "logs" / "viber_files_events.jsonl", "viber_file", jsonl=True),
        log_shipper.Source(ROOT / "logs" / "pc_events.jsonl", "pc", jsonl=True),
    ], log=log)
    # 2026-12-07 - PC 원격 조작(도로시 앱): 원격 조작 중이면 2초마다 명령 확인. 은행·비밀번호 화면은 막는다.
    # 연결(세션)은 발송과 따로 쓴다. 어떤 오류도 도우미를 멈추지 않는다.
    try:
        pc = pc_remote.PcRemote(SiteAPI(url, token), log=log, events_path=ROOT / "logs" / "pc_events.jsonl",
                                local_stop=control.escape_held)
        pc_remote.start_thread(pc, lambda: agent.pc_active, log=log)
    except Exception as exc:
        log(f"PC 원격 조작을 시작하지 못함(발송은 계속): {type(exc).__name__}: {exc}")
    next_vfiles_check = time.time() + 90
    next_kfknow_check = time.time() + 150
    next_log_ship = time.time() + 60
    # 2026-12-06 받은 파일·사진 복사(카톡) - 바이버 첨부는 위 viber_files 가 맡는다(같은 폴더를 두 번 보지 않게)
    files = file_watch.FileWatcher(log, ROOT / "logs" / "files_state.json")
    night = night_read.NightReader(log)  # 새벽에 어제 대화 있던 방 전체 읽기 - 2026-12-06
    # 2026-12-16 밤 전체 읽기 날짜 파일(정확한 글·보낸 사람) 최근 30일 → 사이트 고객 요청·송장 장부
    _kdir, _vdir = night_read.brain_dirs()
    reqlog = reqlog_upload.ReqlogUploader(api, log, _kdir) if _kdir else None
    old_photos = photo_backfill.make(api, log, user_activity.idle_seconds)  # 2026-12-16 지난 30일 KF 방 사진 속 송장
    # 2026-12-14 정해 둔 방(기본 KF - KINGS FOOD, 월요일)의 새 사진을 낮에 서랍에서 받아 Leo-Brain 에(도로시 주문 전달용)
    photos = room_photo.RoomPhotoWatcher(log, user_activity.idle_seconds, user_activity.last_input_tick)
    # 2026-12-15 기나대표방 등에 올라온 포워더 인보이스 파일의 BL 번호를 읽어 사이트로(항차에 연결해 보여 주기만, 결제 없음)
    fwd_inv = forwarder_invoice.ForwarderInvoiceWatcher(api, log, user_activity.idle_seconds, user_activity.last_input_tick)
    # 2026-12-15 송장방 박스·라벨 사진도 받아(매일 07-21시) 글자를 읽고 송장번호·보내는 분·KF 코드를 사이트로(도로시 박스 주인 찾기)
    songjang = songjang_ocr.SongjangOcr(api, log, user_activity.idle_seconds, photos=songjang_ocr.make_photo_watcher(
        log, user_activity.idle_seconds, user_activity.last_input_tick))
    next_inbox_check = time.time() + 30
    errors = 0
    next_update_check = time.time() + 120  # 켠 직후 2분 뒤 한 번, 그 뒤로 1시간마다
    next_lalamove_check = time.time() + 60
    lalamove_warned = False
    while True:
        try:
            control.clear_stop()
            ver = self_update.current_version(ROOT)[:7] or "?"
            n = agent.tick(f"{platform.node()} · 도우미 {VERSION} ({ver})")
            errors = 0
            if n:
                log("이번 묶음을 끝냈습니다.")
                continue  # 남은 것이 있을 수 있으니 바로 다시 확인
            # 카톡 새 메시지 확인(보내는 일이 없을 때, 3분마다) - 2026-12-05
            if agent.inbox_check and time.time() >= next_inbox_check:
                next_inbox_check = time.time() + INBOX_CHECK_SECONDS
                inbox.check(agent.user_busy())  # 휠·창 꺼내기는 메시지로 보내서 사람 입력으로 잡히지 않는다
                viber.check(agent.user_busy())  # 바이버 채팅 목록도 같은 방식 - 2026-12-05
                try:
                    files.check()  # 화면을 건드리지 않으므로 PC 를 쓰는 중에도 한다
                except Exception as exc:
                    log(f"받은 파일 확인 실패(다음에 다시 시도): {exc}")
                try:
                    fwd_inv.check()  # 받은 파일 폴더만 읽는다(화면 안 건드림)
                except Exception as exc:
                    log(f"포워더 인보이스 확인 실패(다음에 다시 시도): {type(exc).__name__}: {exc}")
            if time.time() >= next_vfiles_check:
                next_vfiles_check = time.time() + VIBER_FILES_SECONDS
                try:
                    vfiles.check()
                except Exception as exc:
                    log(f"바이버 첨부 확인 실패(다음에 다시 시도): {type(exc).__name__}: {exc}")
            if time.time() >= next_kfknow_check:
                next_kfknow_check = time.time() + 3600  # 하루 한 번인지는 kf_knowledge 가 따진다
                try:
                    kfknow.check()
                except Exception as exc:
                    log(f"kf-project 업무 지식 복사 실패(다음에 다시 시도): {type(exc).__name__}: {exc}")
            if time.time() >= next_log_ship:
                next_log_ship = time.time() + LOG_SHIP_SECONDS
                shipper.ship()  # 실패해도 예외 없음
            # 밤 전체 읽기(새벽, PC 를 안 쓸 때 한 번) - 2026-12-06
            if agent.inbox_check:
                night.maybe_run(agent.user_busy)
                photos.maybe_run()  # PC 를 90초 넘게 안 쓸 때만 서랍을 만진다
                fwd_inv.maybe_fetch()  # 인보이스 방의 새 파일 받기(역시 PC 를 안 쓸 때만, 30분마다)
                songjang.maybe_run()  # 송장방 사진 받기 + 쉬는 틈에 글자 읽기(한 번에 3장까지)
                if reqlog:
                    reqlog.maybe_run()  # 밤 전체 읽기 대화 → 요청·송장 장부(30분마다 새 날짜 파일만)
                if old_photos:
                    old_photos.maybe_run()  # 지난 30일 KF 방 사진 글자 읽기(PC 를 안 쓸 때 3장씩)
                if cust_photo:
                    cust_photo[2].maybe_run()  # 고객방 사진 송장 받기 + 읽기(사진이 새로 온 방만, PC 를 안 쓸 때)
            # 라라무브 배송 완료 확인(보내는 일이 없을 때, 15분마다)
            if agent.lalamove_check and time.time() >= next_lalamove_check:
                next_lalamove_check = time.time() + LALAMOVE_CHECK_SECONDS
                try:
                    agent.check_lalamove(lambda links: lalamove.read_pages(links, log, detail=True))
                except ImportError:
                    if not lalamove_warned:
                        log("라라무브 확인에 필요한 프로그램(playwright)이 아직 없습니다. 다음 업데이트 때 설치됩니다.")
                        lalamove_warned = True
                except Exception as exc:
                    log(f"라라무브 확인 실패(다음에 다시 시도): {exc}")
            # 보내는 일이 없을 때만 업데이트한다
            if agent.update_requested or (agent.auto_update and time.time() >= next_update_check):
                requested, agent.update_requested = agent.update_requested, False
                next_update_check = time.time() + UPDATE_CHECK_SECONDS
                try:
                    if requested:
                        log("관리자 페이지에서 업데이트를 요청했습니다. 새 버전을 확인합니다...")
                    if self_update.update(ROOT, log):
                        return self_update.RESTART_CODE  # 발송도우미.bat 이 바로 다시 켠다
                    if requested:
                        log("이미 최신 버전입니다.")
                except Exception as exc:  # 업데이트 실패해도 발송은 계속
                    log(f"업데이트 확인 실패(다음에 다시 시도): {exc}")
        except SiteError as exc:
            errors += 1
            if errors in (1, 5) or errors % 30 == 0:
                log(f"사이트 연결 문제(계속 다시 시도합니다): {exc}")
        except KeyboardInterrupt:
            return 0
        except Exception as exc:  # 도우미가 꺼지지 않게: 기록만 하고 계속
            log(f"오류: {type(exc).__name__}: {exc}")
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
