#!/usr/bin/env bash
# 도로시 컴퓨터용(웹) 설치: Ubuntu 서버에서 한 번 실행. 다시 실행하면 최신 화면으로 업데이트.
# - Caddy(웹 서버)가 https 인증서를 자동으로 받는다(주소: 서버IP.sslip.io)
# - 들어갈 때 아이디/비밀번호를 묻는다(처음 설치 때 정함)
set -euo pipefail
REL="https://github.com/siwoo2223/dorothy-brew/releases/download/web-latest"
WEB=/var/www/dorothy
if [ "$(id -u)" -ne 0 ]; then echo "sudo 로 실행해 주세요"; exit 1; fi
export DEBIAN_FRONTEND=noninteractive

echo "== 1/5 필요한 프로그램 설치 =="
apt-get update -y >/dev/null
apt-get install -y curl ca-certificates debian-keyring debian-archive-keyring apt-transport-https gnupg >/dev/null
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y >/dev/null
  apt-get install -y caddy >/dev/null
fi

echo "== 2/5 도로시 화면 받기 =="
TMP=$(mktemp -d)
curl -fsSL "$REL/dorothy-web.tar.gz" -o "$TMP/web.tgz"
rm -rf "$WEB.new" && mkdir -p "$WEB.new"
tar -xzf "$TMP/web.tgz" -C "$WEB.new"
rm -rf "$WEB.old"; [ -d "$WEB" ] && mv "$WEB" "$WEB.old"; mv "$WEB.new" "$WEB"
rm -rf "$TMP"

echo "== 3/5 주소 정하기 =="
IP=$(curl -fsS -m 5 http://169.254.169.254/v1/interfaces/0/ipv4/address 2>/dev/null || curl -fsS -m 5 https://api.ipify.org)
# 다른 사이트(같은 서버)와 겹치지 않게 도로시 전용 주소: dorothy.<IP>.sslip.io
HOST="dorothy.${IP//./-}.sslip.io"

echo "== 4/5 들어갈 때 쓸 아이디·비밀번호 =="
AUTH=/etc/caddy/dorothy_auth
if [ ! -s "$AUTH" ]; then
  read -rp "아이디(예: leo): " U < /dev/tty
  while true; do
    read -rsp "비밀번호(8자 이상, 화면에 안 보여요): " P1 < /dev/tty; echo
    read -rsp "비밀번호 한 번 더: " P2 < /dev/tty; echo
    [ "${#P1}" -ge 8 ] && [ "$P1" = "$P2" ] && break
    echo "8자 이상이고 두 번 같아야 해요. 다시 넣어 주세요."
  done
  H=$(caddy hash-password --plaintext "$P1")
  printf '%s %s\n' "$U" "$H" > "$AUTH"; chmod 600 "$AUTH"; chown caddy:caddy "$AUTH" 2>/dev/null || true
  unset P1 P2
else
  echo "(이미 정해 둔 아이디·비밀번호를 그대로 써요)"
fi
read -r AU AH < "$AUTH"

# 기존 Caddy 설정은 절대 덮어쓰지 않는다: 도로시 칸은 따로 파일(dorothy.caddy)에 두고 Caddyfile 끝에 import 한 줄만 붙인다.
# (2026-12-02: 예전 판이 Caddyfile을 통째로 바꿔 같은 서버의 다른 사이트가 꺼졌다.)
SITE=/etc/caddy/dorothy.caddy
cat > "$SITE" <<CADDY
# dorothy-managed: 이 파일은 도로시 설치 스크립트가 만든다(다시 실행하면 새로 씀)
$HOST {
  encode gzip
  basicauth {
    $AU $AH
  }
  root * $WEB
  try_files {path} {path}.html /index.html
  file_server
  # 화면(HTML)은 늘 새로 받게(예전 판이 브라우저에 남아 새 기능이 안 보이던 일). 이름에 해시가 붙은 JS는 오래 둬도 된다.
  @notstatic not path /_expo/static/*
  header @notstatic Cache-Control "no-cache"
  header {
    X-Frame-Options DENY
    X-Content-Type-Options nosniff
    Referrer-Policy no-referrer
  }
}
CADDY
CF=/etc/caddy/Caddyfile
if [ -f "$CF" ]; then
  cp -a "$CF" "$CF.backup-$(date +%Y%m%d-%H%M%S)"
  # 예전 판 도로시가 통째로 쓴 Caddyfile(도로시 칸만 있음)이면 그 칸만 빼고 남긴다.
  if grep -q "sslip.io {" "$CF" && grep -q "/var/www/dorothy" "$CF" && ! grep -q "import $SITE" "$CF"; then
    python3 - "$CF" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
s = re.sub(r'(?ms)^[0-9-]+\.sslip\.io \{.*?^\}\n?', '', s)
open(p, 'w').write(s)
PY
  fi
  grep -q "import $SITE" "$CF" || printf '\nimport %s\n' "$SITE" >> "$CF"
else
  printf 'import %s\n' "$SITE" > "$CF"
fi

echo "== 5/5 방화벽 열고 시작 =="
if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi
# basicauth: 우분투 기본 저장소의 옛 Caddy(2.6)도 알아듣는 이름(새 Caddy는 basic_auth와 같은 뜻으로 받음).
if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/tmp/caddy-validate.log 2>&1; then
  echo "설정 확인에서 문제가 났어요(기존 설정은 $CF.backup-* 로 백업돼 있어요). 아래 내용을 캡처해 보내 주세요:"; tail -5 /tmp/caddy-validate.log; exit 1
fi
systemctl enable caddy >/dev/null 2>&1 || true
systemctl reload caddy 2>/dev/null || systemctl restart caddy
sleep 3
echo
echo "다 됐어요! 컴퓨터 브라우저(크롬)에서 이 주소를 여세요:"
echo
echo "   https://$HOST"
echo
echo "(처음 1분 정도는 보안 인증서를 받느라 안 열릴 수 있어요. 잠시 뒤 새로고침)"
