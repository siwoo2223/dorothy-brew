// 회사 서버 기록장(serverLog): 대기 줄·묶어 보내기·다시 보내기·비밀 가리기. 메모리 저장소 + 가짜 fetch.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { setCompanyConfig } from '../src/lib/company';
import {
  _setServerLogStoreForTests,
  BATCH,
  flushServerLog,
  logEvent,
  logLine,
  makeEntry,
  MAX_QUEUE,
  pendingLogCount,
  pushQueue,
  redactSecrets,
  searchParams,
  searchServerLog,
} from '../src/lib/serverLog';

const KEY = 'dorothy.serverLog.queue';
let mem: Map<string, string>;
const store = {
  getItem: async (k: string) => mem.get(k) ?? null,
  setItem: async (k: string, v: string) => {
    mem.set(k, v);
  },
};

type Call = { url: string; method: string; headers: Record<string, string>; body: { entries?: Record<string, unknown>[] } | null };
let calls: Call[] = [];
/** 가짜 fetch: 차례대로 답한다(목록이 다 떨어지면 마지막 답을 되풀이). 'throw'면 연결 실패. */
function stubFetch(...answers: ({ status: number; body: unknown } | 'throw')[]) {
  calls = [];
  let i = 0;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: String(init?.method ?? 'GET'),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const a = answers[Math.min(i++, answers.length - 1)];
    if (a === 'throw') throw new TypeError('Network request failed');
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as typeof fetch;
}

const queue = () => JSON.parse(mem.get(KEY) ?? '[]') as Record<string, unknown>[];

beforeEach(() => {
  mem = new Map();
  _setServerLogStoreForTests(store);
  setCompanyConfig('https://example.test/backend/api/dorothy_report.php', 'test-token');
});

test('makeEntry trims to the server contract and fixes bad values', () => {
  const e = makeEntry('  booking   relay  ', 'loud', 'x'.repeat(3000), undefined, new Date('2026-12-07T03:00:00Z'));
  assert.equal(e.kind, 'booking relay');
  assert.equal(e.level, 'info');
  assert.equal(e.source, 'app');
  assert.equal(e.message.length, 2000);
  assert.equal(e.at, '2026-12-07T03:00:00.000Z');
  assert.equal(e.data, undefined);
  assert.equal(makeEntry('k'.repeat(80), 'error', 'm').kind.length, 60);
  const big = makeEntry('k', 'warn', 'm', { list: Array.from({ length: 50 }, () => 'y'.repeat(900)) });
  assert.equal((big.data as { truncated?: boolean }).truncated, true);
});

test('secrets are masked in messages and data', () => {
  const m = redactSecrets('key sk-ant-abc123_XYZ and https://x.test/a?token=SECRET1&b=2 password=hunter2 Bearer abc.def');
  assert.ok(!m.includes('abc123_XYZ'));
  assert.ok(!m.includes('SECRET1'));
  assert.ok(!m.includes('hunter2'));
  assert.ok(!m.includes('abc.def'));
  assert.ok(m.includes('b=2'));
  const e = makeEntry('k', 'info', 'ok', { room: 'Manila office', password: 'p1', nested: { apiKey: 'k1', note: 'token=zzz' } });
  assert.deepEqual(e.data, { room: 'Manila office', password: '***', nested: { apiKey: '***', note: 'token=***' } });
});

test('pushQueue keeps the newest entries when over the cap', () => {
  assert.deepEqual(pushQueue([1, 2, 3], [4, 5], 4), [2, 3, 4, 5]);
  assert.equal(MAX_QUEUE, 5000);
});

test('logEvent queues locally and flush sends one batch with the dorothy token', async () => {
  stubFetch({ status: 200, body: { ok: true, saved: 2 } });
  logEvent('bookingRelay', 'info', '3건 보냄', { count: 3 });
  logEvent('bg.run', 'warn', '실패 1단계');
  assert.equal(await pendingLogCount(), 2);
  const r = await flushServerLog();
  assert.deepEqual(r, { sent: 2, left: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://example.test/backend/api/dorothy_log.php?action=append');
  assert.equal(calls[0].headers['X-Dorothy-Token'], 'test-token');
  const sent = calls[0].body?.entries ?? [];
  assert.deepEqual(sent.map((e) => [e.kind, e.level, e.source]), [['bookingRelay', 'info', 'app'], ['bg.run', 'warn', 'app']]);
  assert.ok(sent.every((e) => !('qid' in e)), 'the local id is not sent');
  assert.deepEqual(queue(), []);
});

test('offline or server error keeps the queue for the next try', async () => {
  logEvent('a', 'error', 'one');
  stubFetch('throw');
  assert.deepEqual(await flushServerLog(), { sent: 0, left: 1 });
  stubFetch({ status: 500, body: { ok: false, error: 'server_error' } });
  assert.deepEqual(await flushServerLog(), { sent: 0, left: 1 });
  stubFetch({ status: 200, body: { ok: true, saved: 1 } });
  assert.deepEqual(await flushServerLog(), { sent: 1, left: 0 });
});

test('a batch the server cannot read is dropped instead of blocking the queue forever', async () => {
  logEvent('a', 'info', 'bad');
  stubFetch({ status: 400, body: { ok: false, error: 'bad_request' } });
  assert.deepEqual(await flushServerLog(), { sent: 0, left: 0 });
});

test('large queues go in batches of 200; entries added during a send are kept', async () => {
  const many = Array.from({ length: BATCH + 50 }, (_, i) => ({ ...makeEntry('k', 'info', `m${i}`), qid: `q${i}` }));
  mem.set(KEY, JSON.stringify(many));
  let first = true;
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: 'POST', headers: {}, body: JSON.parse(String(init?.body)) });
    if (first) {
      first = false;
      logEvent('late', 'info', 'added while sending');
    }
    return new Response('{"ok":true}', { status: 200 });
  }) as typeof fetch;
  const r = await flushServerLog();
  assert.equal(calls[0].body?.entries?.length, BATCH);
  assert.equal(r.sent, BATCH + 51);
  assert.equal(r.left, 0);
  assert.deepEqual(
    calls.flatMap((c) => c.body?.entries ?? []).slice(-1).map((e) => e.kind),
    ['late'],
  );
});

test('flush does nothing (and keeps the queue) when the company is not connected', async () => {
  setCompanyConfig('', '');
  logEvent('a', 'info', 'x');
  stubFetch({ status: 200, body: { ok: true } });
  const r = await flushServerLog();
  assert.equal(calls.length, 0);
  assert.equal(r.sent, 0);
  assert.equal(queue().length, 1);
});

test('search builds the contract query and reads items', async () => {
  assert.deepEqual(searchParams({ q: ' 실패 ', kind: '', source: 'pc', level: 'nope', from: '2026-12-01', to: 'bad', limit: 999, beforeId: 40 }), {
    action: 'search',
    q: '실패',
    source: 'pc',
    from: '2026-12-01',
    limit: '200',
    before_id: '40',
  });
  stubFetch({
    status: 200,
    body: { items: [{ id: 9, at: '2026-12-07 11:02:00', source: 'app', kind: 'bookingRelay', level: 'error', message: '방 못 찾음', data: null }], next_before_id: 9 },
  });
  const r = await searchServerLog({ q: '방' });
  assert.equal(calls[0].method, 'GET');
  assert.ok(calls[0].url.startsWith('https://example.test/backend/api/dorothy_log.php?action=search&q=%EB%B0%A9'));
  assert.equal(r.nextBeforeId, 9);
  assert.equal(logLine(r.items[0]), '12/7 11:02 [app·⚠️오류] bookingRelay — 방 못 찾음');
});
