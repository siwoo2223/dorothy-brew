// #134에서 chat.tsx의 ?ask= 처리가 지워져, 출항 스케줄 '도로시에게 검색'이 아무것도 보내지 못했다.
// 어느 화면이든 /chat에 ask를 넘기면 chat.tsx가 그걸 받아 한 번만 보내야 한다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });

test('schedule search hands its question to the chat via ?ask=', () => {
  const src = readFileSync(path.join(root, 'app', 'schedule.tsx'), 'utf8');
  assert.match(src, /pathname: '\/chat', params: \{ ask:/);
});

test('chat.tsx receives ?ask= when any screen sends it, and sends it once', () => {
  const senders = files(root).filter((f) => /params: \{ ask:/.test(readFileSync(f, 'utf8')));
  if (senders.length === 0) return;
  const chat = readFileSync(path.join(root, 'app', 'chat.tsx'), 'utf8');
  assert.match(chat, /useLocalSearchParams<\{[^}]*\bask\?: string/);
  assert.match(chat, /router\.setParams\(\{ ask: undefined \}\)/);
  assert.match(chat, /askedRef\.current === params\.ask/, 'same question must not be sent twice before the param clears');
});
