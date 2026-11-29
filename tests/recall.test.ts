// 지난 대화·기억 찾기(recall): 한국어 정규화, 날짜 출처 인용, 기억 출처 표시, '기억하지 마' 감지.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  asksToRemember,
  dayLabel,
  formatChatSearch,
  formatMemorySearch,
  manilaYmd,
  matchQuery,
  memorySourceLabel,
  memoryTurnRef,
  normalize,
  parseQuery,
  searchMemories,
  searchTurns,
  termVariants,
  turnIdFromUrl,
  wantsNoMemory,
  whenLabel,
} from '../src/lib/recall';

const NOW = Date.parse('2026-11-29T04:00:00Z');
const turn = (id: string, role: 'user' | 'assistant', text: string, createdAt: string) => ({ id, role, text, createdAt });

test('normalize strips spaces, punctuation, case, full-width', () => {
  assert.equal(normalize('FROZEN 17'), 'frozen17');
  assert.equal(normalize('ＦＲＯＺＥＮ１７'), 'frozen17');
  assert.equal(normalize('B/L: MNL-12345'), 'blmnl12345');
  assert.equal(normalize('DRY 34차!'), 'dry34차');
  assert.equal(normalize('킹스 푸드 😀'), '킹스푸드');
});

test('particles', () => {
  assert.deepEqual(termVariants('킹스푸드에서'), ['킹스푸드에서', '킹스푸드']);
  assert.deepEqual(termVariants('회의'), ['회의']);
  assert.deepEqual(termVariants('FROZEN17은'), ['frozen17은', 'frozen17']);
});

test('query matching', () => {
  const q = parseQuery('FROZEN 17')!;
  assert.ok(matchQuery(normalize('frozen17 출항 금요일'), q));
  assert.ok(matchQuery(normalize('FROZEN-17 ETA'), q));
  const q2 = parseQuery('DRY 34차')!;
  assert.ok(matchQuery(normalize('dry34차 마감은 내일'), q2));
  assert.equal(matchQuery(normalize('dry 33차'), q2), null);
  const q3 = parseQuery('bl mnl12345')!;
  assert.ok(matchQuery(normalize('B/L No. MNL-12345 확인'), q3));
  const q4 = parseQuery('킹스푸드 단가')!;
  assert.ok(matchQuery(normalize('킹스푸드는 CBM 단가 27만'), q4));
  assert.equal(matchQuery(normalize('킹스푸드 출항'), q4), null);
});

test('manila dates', () => {
  assert.equal(manilaYmd('2026-11-19T17:30:00Z'), '2026-11-20');
  assert.equal(dayLabel('2026-11-19T17:30:00Z', NOW), '11월 20일');
  assert.equal(dayLabel('2025-11-19T17:30:00Z', NOW), '2025년 11월 20일');
  assert.equal(whenLabel('2026-11-20T07:12:00Z', NOW), '11월 20일(금) 오후 3:12');
  assert.equal(whenLabel('bad', NOW), '날짜 모름');
});

test('chat search with citations and pairs', () => {
  const turns = [
    turn('a1', 'user', '킹스푸드 냉동 단가 얼마로 했지?', '2026-11-20T07:12:00Z'),
    turn('a2', 'assistant', 'CBM당 270,000원으로 하셨어요.', '2026-11-20T07:12:30Z'),
    turn('a3', 'user', 'FROZEN 17 출항 금요일 맞지?', '2026-11-25T01:00:00Z'),
    turn('a4', 'assistant', '네, FROZEN17은 금요일 출항이에요.', '2026-11-25T01:00:10Z'),
  ];
  const r = searchTurns(turns, { keyword: 'frozen17' });
  assert.equal(r.matched, 2);
  const out = formatChatSearch(turns, { keyword: '킹스푸드 단가' }, NOW);
  assert.match(out, /\[turn:a1\] 11월 20일\(금\) 오후 3:12 · 사장/);
  assert.match(out, /↳ 도로시: "CBM당 270,000원/);
  assert.match(out, /turn:ID/);
  const none = formatChatSearch(turns, { keyword: '세부' }, NOW);
  assert.match(none, /찾지 못했어요/);
  const range = formatChatSearch(turns, { from: '2026-11-25', to: '2026-11-25' }, NOW);
  assert.match(range, /a3/);
  assert.doesNotMatch(range, /a1/);
  assert.match(formatChatSearch(turns, {}, NOW), /keyword/);
});

test('cite url', () => {
  assert.equal(turnIdFromUrl('turn:mi3k2x-ab12cd'), 'mi3k2x-ab12cd');
  assert.equal(turnIdFromUrl('https://x.com'), null);
  assert.equal(turnIdFromUrl('turn:../../etc'), null);
});

test('memory search and sources', () => {
  const mems = [
    { id: 'm1', category: '관계', content: '기나글로벌은 콜로더다', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'm2', category: '일', content: 'FROZEN 항차는 금요일 출항', createdAt: '2026-11-20T00:00:00Z', source: { kind: 'said' as const, ref: 'a3', at: '2026-11-20T07:00:00Z' } },
    { id: 'm3', category: '일', content: '직접 쓴 것', createdAt: '2026-11-20T00:00:00Z', source: { kind: 'said' as const, ref: 'manual', at: '2026-11-20T07:00:00Z' } },
  ];
  assert.deepEqual(searchMemories(mems, '기나').map((m) => m.id), ['m1']);
  assert.equal(memorySourceLabel(mems[0], NOW), '예전 기억');
  assert.equal(memorySourceLabel(mems[1], NOW), '11월 20일 대화에서');
  assert.equal(memorySourceLabel(mems[2], NOW), '11월 20일 · 직접 적음');
  assert.equal(memorySourceLabel({ source: { kind: 'inferred', at: '2026-11-21T00:00:00Z' } }, NOW), '11월 21일 · 도로시가 알아냄(사장님 확인)');
  assert.equal(memorySourceLabel({ source: { kind: 'bogus' } }, NOW), '예전 기억');
  assert.equal(memoryTurnRef(mems[1]), 'a3');
  assert.equal(memoryTurnRef(mems[2]), null);
  assert.match(formatMemorySearch(mems, 'frozen', NOW), /\[m2\].*11월 20일 대화에서 \[turn:a3\]/);
  assert.match(formatMemorySearch(mems, '없는말', NOW), /맞는 게 없어요/);
  assert.match(formatMemorySearch([], null, NOW), /하나도 없어요/);
});

test('no-memory and explicit remember', () => {
  for (const s of ['이건 기억하지 마', '기억하지마', '저장하지 말아줘', '기억 안 해도 돼', '이건 메모하지 마세요', '기억해두지 마', "don't remember this"]) {
    assert.ok(wantsNoMemory(s), s);
  }
  for (const s of ['기억해?', '그거 기억하지 못해', '기억 정리해줘', '잊어줘']) assert.ok(!wantsNoMemory(s), s);
  for (const s of ['이거 기억해', '기억해 둬', '잊지 마', '저장해 둬', 'remember this', '기억해줘']) assert.ok(asksToRemember(s), s);
  for (const s of ['기억해?', '기억하지 마', '이 메일 읽어줘']) assert.ok(!asksToRemember(s), s);
});
