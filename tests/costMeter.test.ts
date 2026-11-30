// 사용료 계기판(추정): 정가 계산, 날짜(마닐라)·두뇌별 합계, 대화 한 번 비용, 월 한도·알림. 순수 함수(저장소 없음).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addUsage, partsOf, rateFor, capNotice, dayTotals, emptyMeter, familyOf, lastDays, manilaDay, monthTotals, overCap, parseMeter, tokOf, usd, usdOf, type MeterData } from '../src/lib/costMeter';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
const at = (s: string) => Date.parse(s + '+08:00');

test('모델 이름 → 두뇌 종류', () => {
  assert.equal(familyOf('claude-opus-5-5'), 'opus');
  assert.equal(familyOf('claude-haiku-5-5'), 'haiku');
  assert.equal(familyOf('claude-sonnet-5-5'), 'sonnet');
  assert.equal(familyOf(undefined), 'other');
});

test('Opus 5.5 정가: 입력 $4, 출력 $20, 캐시 읽기 $0.20, 캐시 쓰기 5분 1.25배·1시간 2배, 웹 검색 1번 $0.01', () => {
  // 100만 토큰씩이면 금액이 곧 단가.
  close(usdOf('claude-opus-5-5', { in: 1e6, cw5: 0, cw1h: 0, cr: 0, out: 0, ws: 0 }), 4);
  close(usdOf('claude-opus-5-5', { in: 0, cw5: 0, cw1h: 0, cr: 0, out: 1e6, ws: 0 }), 20);
  close(usdOf('claude-opus-5-5', { in: 0, cw5: 0, cw1h: 0, cr: 1e6, out: 0, ws: 0 }), 0.2);
  close(usdOf('claude-opus-5-5', { in: 0, cw5: 1e6, cw1h: 0, cr: 0, out: 0, ws: 0 }), 5);
  close(usdOf('claude-opus-5-5', { in: 0, cw5: 0, cw1h: 1e6, cr: 0, out: 0, ws: 0 }), 8);
  close(usdOf('claude-opus-5-5', { in: 0, cw5: 0, cw1h: 0, cr: 0, out: 0, ws: 3 }), 0.03);
});

test('Haiku 5.5: 10만 토큰 이하 $0.10/$0.50, 넘으면 $0.50/$2.50', () => {
  close(usdOf('claude-haiku-5-5', { in: 50_000, cw5: 0, cw1h: 0, cr: 0, out: 1_000, ws: 0 }), (50_000 * 0.1 + 1_000 * 0.5) / 1e6);
  close(usdOf('claude-haiku-5-5', { in: 120_000, cw5: 0, cw1h: 0, cr: 0, out: 1_000, ws: 0 }), (120_000 * 0.5 + 1_000 * 2.5) / 1e6);
});

test('응답 usage → 토큰 묶음: 1시간 캐시 몫을 5분 몫과 나눈다, 빈 값은 0', () => {
  const t = tokOf('claude-opus-5-5', {
    input_tokens: 10,
    output_tokens: 500,
    cache_creation_input_tokens: 30_000,
    cache_creation: { ephemeral_5m_input_tokens: 2_000, ephemeral_1h_input_tokens: 28_000 },
    cache_read_input_tokens: null,
    server_tool_use: { web_search_requests: 1 },
  });
  assert.deepEqual({ ...t, usd: 0 }, { in: 10, cw5: 2_000, cw1h: 28_000, cr: 0, out: 500, ws: 1, n: 1, usd: 0 });
  close(t.usd, (10 * 4 + 2_000 * 5 + 28_000 * 8 + 500 * 20) / 1e6 + 0.01);
  assert.equal(tokOf('claude-haiku-5-5', null).usd, 0);
});

test('마닐라 날짜로 묶고, 대화 한 번(turn:id)의 비용을 모은다', () => {
  let d = emptyMeter();
  // 마닐라 11/30 07:30 = UTC 11/29 23:30 → 11/30에 들어가야 한다.
  d = addUsage(d, { model: 'claude-opus-5-5', usage: { input_tokens: 1e6 }, at: at('2026-11-30T07:30:00'), tag: 'turn:u1' });
  d = addUsage(d, { model: 'claude-opus-5-5', usage: { output_tokens: 1e5 }, at: at('2026-11-30T07:30:05'), tag: 'turn:u1' });
  d = addUsage(d, { model: 'claude-haiku-5-5', usage: { input_tokens: 1e5 }, at: at('2026-11-30T09:00:00'), tag: 'bg' }); // 10만 이하 → $0.01
  assert.equal(manilaDay(at('2026-11-30T07:30:00')), '2026-11-30');
  const day = dayTotals(d, '2026-11-30');
  close(day.usd, 4 + 2 + 0.01);
  close(day.byFamily.opus ?? 0, 6);
  close(day.byFamily.haiku ?? 0, 0.01);
  assert.equal(day.calls, 3);
  assert.equal(d.turns.length, 1);
  close(d.turns[0].usd, 6);
  assert.equal(d.turns[0].opus, true);
  // 토큰이 하나도 없는 응답은 적지 않는다.
  assert.equal(addUsage(d, { model: 'claude-opus-5-5', usage: {}, at: Date.now() }), d);
});

test('이번 달 합계·최근 7일·한도 도달', () => {
  let d: MeterData = { ...emptyMeter(), capUsd: 10 };
  d = addUsage(d, { model: 'claude-opus-5-5', usage: { input_tokens: 1e6 }, at: at('2026-10-31T12:00:00') }); // 지난달 $4
  d = addUsage(d, { model: 'claude-opus-5-5', usage: { input_tokens: 2e6 }, at: at('2026-11-02T12:00:00') }); // $8
  const now = at('2026-11-30T12:00:00');
  close(monthTotals(d, '2026-11').usd, 8);
  assert.equal(overCap(d, now), false);
  const week = lastDays(d, now, 7);
  assert.equal(week.length, 7);
  assert.equal(week[6].day, '2026-11-30');
  d = addUsage(d, { model: 'claude-opus-5-5', usage: { input_tokens: 5e5 }, at: at('2026-11-30T11:00:00') }); // +$2 → $10
  assert.equal(overCap(d, now), true);
  // 다음 달 1일(마닐라)에는 풀린다.
  assert.equal(overCap(d, at('2026-12-01T00:30:00')), false);
  // 한도가 꺼져 있으면 막지 않는다.
  assert.equal(overCap({ ...d, capUsd: null }, now), false);
});

test('한도 알림: 80%에서 한 번, 100%에서 한 번, 같은 달에 다시 안 함', () => {
  let d: MeterData = { ...emptyMeter(), capUsd: 10 };
  const now = at('2026-11-30T12:00:00');
  assert.equal(capNotice(d, now), null);
  d = addUsage(d, { model: 'claude-opus-5-5', usage: { input_tokens: 2.1e6 }, at: now }); // $8.4 = 84%
  const w = capNotice(d, now);
  assert.ok(w && /80%/.test(w.text));
  d = w!.next;
  assert.equal(capNotice(d, now), null);
  d = addUsage(d, { model: 'claude-opus-5-5', usage: { input_tokens: 5e5 }, at: now }); // $10.4
  const c = capNotice(d, now);
  assert.ok(c && /한도 \$10\.00에 닿았어요/.test(c.text) && /기본 두뇌로만/.test(c.text));
  d = c!.next;
  assert.equal(capNotice(d, now), null);
  // 한 번에 100%를 넘으면 80% 알림은 건너뛰고 100%만.
  let e: MeterData = { ...emptyMeter(), capUsd: 1 };
  e = addUsage(e, { model: 'claude-opus-5-5', usage: { input_tokens: 1e6 }, at: now });
  assert.match(capNotice(e, now)!.text, /닿았어요/);
});

test('저장된 값 읽기: 이상한 값은 빈 계기판', () => {
  assert.deepEqual(parseMeter(null), emptyMeter());
  assert.deepEqual(parseMeter('{bad'), emptyMeter());
  assert.deepEqual(parseMeter('{"v":2}'), emptyMeter());
  const ok = parseMeter(JSON.stringify({ v: 1, days: {}, turns: [], capUsd: 30, notified: {} }));
  assert.equal(ok.capUsd, 30);
  assert.equal(parseMeter(JSON.stringify({ v: 1, days: {}, capUsd: -5 })).capUsd, null);
});

test('금액 표시', () => {
  assert.equal(usd(0), '$0.00');
  assert.equal(usd(0.004), '$0.01 미만');
  assert.equal(usd(23.656), '$23.66');
});

test('안전 대체 모델(Opus 4.8·5)은 Opus 5.5보다 비싼 단가, 모르는 모델도 비싼 쪽', () => {
  assert.deepEqual(rateFor('claude-opus-4-8'), { in: 5, out: 25, cr: 0.5 });
  assert.deepEqual(rateFor('claude-opus-5'), { in: 5, out: 25, cr: 0.5 });
  assert.deepEqual(rateFor('claude-opus-5-5'), { in: 4, out: 20, cr: 0.2 });
  assert.deepEqual(rateFor('mystery'), { in: 5, out: 25, cr: 0.5 });
});

test('usage.iterations: 칸마다 자기 모델·자기 크기로 값을 매긴다(Haiku 10만 기준은 칸마다)', () => {
  // Haiku 웹 검색 3칸, 칸마다 4만 토큰 — 합치면 12만이지만 각 칸은 10만 이하라 싼 요금.
  const it = { type: 'message', model: 'claude-haiku-5-5', input_tokens: 2_000, cache_read_input_tokens: 38_000, output_tokens: 200 };
  const parts = partsOf('claude-haiku-5-5', { input_tokens: 6_000, cache_read_input_tokens: 114_000, output_tokens: 600, server_tool_use: { web_search_requests: 2 }, iterations: [it, it, it] });
  assert.equal(parts.length, 3);
  const total = parts.reduce((a, p) => a + p.tok.usd, 0);
  close(total, 3 * ((2_000 * 0.1 + 38_000 * 0.01 + 200 * 0.5) / 1e6) + 2 * 0.01);
  assert.equal(parts.reduce((a, p) => a + p.tok.n, 0), 1);
  // 거절된 Opus 5.5 시도 + 대체 모델: 둘 다 적고, 각자 단가.
  const fb = partsOf('claude-opus-4-8', { input_tokens: 10, output_tokens: 10, iterations: [
    { type: 'message', model: 'claude-opus-5-5', input_tokens: 1e6, output_tokens: 0 },
    { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 1e6, output_tokens: 0 },
  ] });
  close(fb[0].tok.usd, 4);
  close(fb[1].tok.usd, 5);
  let d = addUsage(emptyMeter(), { model: 'claude-opus-4-8', usage: { iterations: [
    { type: 'message', model: 'claude-opus-5-5', input_tokens: 1e6 },
    { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 1e6 },
  ] }, at: at('2026-11-30T10:00:00'), tag: 'turn:x' });
  close(d.turns[0].usd, 9);
  assert.equal(dayTotals(d, '2026-11-30').calls, 1);
});
