@echo off
chcp 65001 > nul
cd /d "%~dp0"
title 카톡·바이버 전체 읽기 (지금 한 번)
echo 어제 대화가 있던 카톡·바이버 방을 지금 열어 Leo-Brain 에 남깁니다.
echo 방을 열면 안 읽음 숫자와 상대 화면의 1 이 지워집니다. 도중에 마우스를 움직이면 멈춥니다.
echo 끝날 때까지 마우스·키보드를 쓰지 마세요.
timeout /t 5
.venv\Scripts\python agent.py --night-read-now %*
pause
