#!/usr/bin/env node
// 공개 저장소 검사: src/·tests/ 에 실제 거래처·사람 이름, 메일 주소 같은 업무 자료가 들어가지 않았는지 본다.
// 막을 낱말 목록은 저장소에 적지 않는다(그 자체가 업무 자료라서). 대신 SHA-256 해시 목록을
// 환경 변수 PUBLIC_DATA_DENYLIST(쉼표·공백·줄바꿈으로 구분한 hex)로 받는다 — CI 에서는 저장소 시크릿.
// 목록이 비어 있으면 알림만 남기고 통과한다.
//
// 해시 만드는 법(목록에 넣을 값): node scripts/check-public-data.mjs --hash 낱말
//   낱말은 NFC 정규화 + 소문자로 바꾼 뒤 해시한다. 소스의 각 토큰은 앞부분(2~40자)마다 비교하므로
//   '○○는', '○○한테' 처럼 조사가 붙어도 걸린다.
//
// 사용: node scripts/check-public-data.mjs [폴더 ...]   (기본: src tests)
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const EXTS = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|txt)$/;
const MAX_PREFIX = 40;

const norm = (s) => String(s).normalize('NFC').toLowerCase();
const sha = (s) => createHash('sha256').update(norm(s), 'utf8').digest('hex');

const args = process.argv.slice(2);
if (args[0] === '--hash') {
  for (const w of args.slice(1)) console.log(sha(w));
  process.exit(0);
}

const deny = new Set(
  String(process.env.PUBLIC_DATA_DENYLIST ?? '')
    .split(/[\s,]+/)
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^[0-9a-f]{64}$/.test(h)),
);
if (!deny.size) {
  console.log('check-public-data: PUBLIC_DATA_DENYLIST 가 비어 있어 건너뜀 (notice: no denylist hashes set).');
  process.exit(0);
}

const dirs = args.length ? args : ['src', 'tests'];
function* files(p) {
  let st;
  try {
    st = statSync(p);
  } catch {
    return;
  }
  if (st.isDirectory()) {
    for (const name of readdirSync(p)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      yield* files(join(p, name));
    }
  } else if (EXTS.test(p)) {
    yield p;
  }
}

// 토큰: 글자·숫자와 메일 주소에 쓰이는 @ . _ + - 로 이어진 덩어리.
const TOKEN = /[\p{L}\p{N}@._+-]+/gu;
const hits = [];
for (const d of dirs) {
  for (const f of files(join(ROOT, d))) {
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const m of line.matchAll(TOKEN)) {
        const tok = norm(m[0]);
        const chars = Array.from(tok);
        const n = Math.min(chars.length, MAX_PREFIX);
        let pre = chars[0] ?? '';
        for (let k = 1; k < n; k++) {
          pre += chars[k];
          if (deny.has(createHash('sha256').update(pre, 'utf8').digest('hex'))) {
            // 이름 자체는 찍지 않는다(로그도 공개될 수 있음) — 파일·줄만.
            hits.push(`${relative(ROOT, f)}:${i + 1}`);
            break;
          }
        }
      }
    });
  }
}

if (hits.length) {
  console.error(`check-public-data: 막힌 업무 자료로 보이는 낱말 ${hits.length}곳 (낱말은 표시하지 않음):`);
  for (const h of [...new Set(hits)]) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`check-public-data: OK (해시 ${deny.size}개, ${dirs.join(' ')})`);
