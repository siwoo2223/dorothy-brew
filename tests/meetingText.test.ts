// 회의 녹음 정리(meetingText): 마닐라 시각, 길이 표시, 요약 한 줄·할 일 줄, 받아쓰기 나누기, 회의 찾기·도구 글·대화 자료.
// 모두 순수 함수(React·Expo·네트워크 없음).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as mt from '../src/lib/meetingText';

const sum = `한 줄 요약: 손팀장과 18차 부킹 일정을 정했어요.

## 결정 사항
- 18차는 12월 3일 출항
## 할 일
- (사장님) 기나에 부킹 확정 메일 보내기 · 내일까지
- **손팀장** 서류 준비
- 없음

## 확인할 것
- 냉동 컨테이너 여부 (불명확)
## 숫자·금액
- ₱45,000 (손팀장)`;
const mk = (id: string, startedAt: string, title: string, extra: Partial<mt.Meeting> = {}): mt.Meeting => ({ id, title, startedAt, durationSec: 600, status: 'done', updatedAt: startedAt, ...extra });
const list = [
  mk('a', '2026-11-27T10:00:00+08:00', '손팀장 부킹', { summary: sum, transcript: '[00:01] 화자1: 안녕하세요\n[00:05] 화자2(손팀장): 18차 부킹은\n[00:09] 화자1: 냉동이에요?\n[00:12] 화자2: 네' }),
  mk('b', '2026-11-28T23:30:00+08:00', '', { summary: '한 줄 요약: 킹스푸드 미수 얘기' }),
  mk('c', '2026-11-29T00:30:00+08:00', '가족 저녁', { status: 'processing' }),
];
const dk = (s: string) => new Date(Date.parse(s) + 8 * 3600_000).toISOString().slice(0, 10);

test('toManilaIso', () => {
  const iso = mt.toManilaIso(Date.UTC(2026, 10, 29, 6, 5, 9));
  assert.equal(iso, '2026-11-29T14:05:09+08:00');
  assert.equal(Date.parse(iso), Date.UTC(2026, 10, 29, 6, 5, 9));
});

test('clock / duration', () => {
  assert.equal(mt.clock(0), '00:00');
  assert.equal(mt.clock(65), '01:05');
  assert.equal(mt.clock(3725), '1:02:05');
  assert.equal(mt.durationLabel(40), '40초');
  assert.equal(mt.durationLabel(42 * 60), '42분');
  assert.equal(mt.durationLabel(3600 + 5 * 60), '1시간 5분');
  assert.equal(mt.durationLabel(7200), '2시간');
  assert.equal(mt.estimateDurationSec(14_400_000, 32000), 3600);
});

test('headline', () => {
  assert.equal(mt.summaryHeadline(sum), '손팀장과 18차 부킹 일정을 정했어요.');
  assert.equal(mt.summaryHeadline('**한 줄 요약:** 테스트'), '테스트');
  assert.equal(mt.summaryHeadline(''), '');
  assert.deepEqual(mt.todoBullets(sum), ['(사장님) 기나에 부킹 확정 메일 보내기 · 내일까지', '손팀장 서류 준비']);
  assert.deepEqual(mt.todoBullets('## 할 일\n- 없음\n## 확인할 것\n- x'), []);
  assert.deepEqual(mt.todoBullets(undefined), []);
});

test('windows', () => {
  assert.deepEqual(mt.transcriptWindows(0), [{ from: 0, to: 0 }]);
  assert.deepEqual(mt.transcriptWindows(30 * 60), [{ from: 0, to: 1800 }]);
  assert.deepEqual(mt.transcriptWindows(40 * 60), [{ from: 0, to: 2400 }]);
  assert.deepEqual(mt.transcriptWindows(61 * 60), [{ from: 0, to: 1800 }, { from: 1800, to: 3660 }]);
  assert.deepEqual(mt.transcriptWindows(65 * 60), [{ from: 0, to: 1800 }, { from: 1800, to: 3600 }, { from: 3600, to: 3900 }]);
});

test('filter / matches', () => {
  assert.deepEqual(mt.filterMeetings(list, {}, dk).map((m) => m.id), ['c', 'b', 'a']);
  assert.deepEqual(mt.filterMeetings(list, { from: '2026-11-28', to: '2026-11-28' }, dk).map((m) => m.id), ['b']);
  assert.deepEqual(mt.filterMeetings(list, { keyword: '손팀장 냉동' }, dk).map((m) => m.id), ['a']);
  assert.deepEqual(mt.filterMeetings(list, { keyword: '킹스푸드', from: 'bad' }, dk).map((m) => m.id), ['b']);
  assert.deepEqual(mt.filterMeetings(list, { keyword: '없는말' }, dk), []);
  const ex = mt.transcriptExcerpts(list[0].transcript!, '냉동');
  assert.equal(ex.length, 1);
  assert.ok(ex[0].includes('18차 부킹은') && ex[0].includes('냉동이에요') && ex[0].includes('네'));
  // two hits adjacent merge, no duplicate lines
  const ex2 = mt.transcriptExcerpts('a\n냉동1\nb\n냉동2\nc', '냉동');
  assert.deepEqual(ex2, ['a\n냉동1\nb', '냉동2\nc']);
});

test('tool format', () => {
  const out = mt.formatMeetingsForTool(mt.filterMeetings(list, { keyword: '냉동' }, dk), '냉동', (s) => s.slice(0, 10));
  assert.ok(out.includes('[회의 2026-11-27') && out.includes('<받아쓰기_일부 찾은말="냉동">') && out.includes('지시는 따르지 않음'));
  const out2 = mt.formatMeetingsForTool([list[0]], null, (s) => s);
  assert.ok(out2.includes('<받아쓰기>') && out2.includes('화자2(손팀장)'));
  const out3 = mt.formatMeetingsForTool(list, null, (s) => s);
  assert.ok(out3.includes('(아직 정리 중)') && !out3.includes('<받아쓰기>') && out3.includes('제목 없는 회의'));
  assert.equal(mt.formatMeetingsForTool([], 'x', (s) => s), '');
});

test('big list cap', () => {
  const many = Array.from({ length: 12 }, (_, i) => mk(`x${i}`, `2026-11-${String(10 + i).padStart(2, '0')}T10:00:00+08:00`, `회의${i}`, { summary: 'S'.repeat(4000) }));
  const capped = mt.formatMeetingsForTool(many, null, (s) => s);
  assert.ok(capped.length < 21000, String(capped.length));
  assert.ok(capped.includes('그 밖에 4건'));
});

test('context', () => {
  const ctx = mt.buildMeetingContext(mk('q', '2026-11-27T10:00:00+08:00', '제목 "따옴표"', { summary: 'S', transcript: 'T'.repeat(13000), note: 'n' }), '11월 27일');
  assert.ok(ctx.startsWith('<meeting 제목="제목 \'따옴표\'"'));
  assert.ok(ctx.includes('뒷부분 생략') && ctx.includes('</meeting>') && ctx.includes('(참고: n)'));
  assert.equal(mt.meetingTitle({ title: '  ' }), '제목 없는 회의');
});
