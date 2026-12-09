// PC 원격 조작(pcRemote): 서버 요청 모양, 결과 기다리기·시간 초과, 오류 글, 화면 누른 자리 → 스크린샷 좌표,
// 도로시 카드는 [실행] 전에 아무것도 보내지 않음. 가짜 fetch, 자리표시 값만.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { setCompanyConfig } from '../src/lib/company';
import {
  describeCmd,
  mapTap,
  modelSize,
  modelToShot,
  normalizeCmd,
  normalizeKeys,
  parseState,
  pcEnable,
  pcScreenBase64,
  pcScreenUri,
  pcSend,
  pcState,
  pcStop,
  pcWait,
  proposePcAction,
  runApprovedPcAction,
  screenFileOf,
  shotToBox,
  statusText,
  type PcModelShot,
} from '../src/lib/pcRemote';
import { _setServerLogStoreForTests } from '../src/lib/serverLog';

type Call = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null };
let calls: Call[] = [];
type Answer = { status: number; body: unknown; type?: string } | 'throw';
/** 가짜 fetch: 차례대로 답한다(다 떨어지면 마지막 답을 되풀이). 'throw' 면 연결 실패. */
function stubFetch(...answers: Answer[]) {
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
    if (a.body instanceof Uint8Array) return new Response(a.body.buffer as ArrayBuffer, { status: a.status, headers: { 'content-type': a.type ?? 'image/jpeg' } });
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as typeof fetch;
}
/** 기록장(logEvent)이 서버로 보내는 요청은 빼고 PC 요청만. */
const pcCalls = () => calls.filter((c) => c.url.includes('dorothy_pc.php'));

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  _setServerLogStoreForTests({ getItem: async (k) => mem.get(k) ?? null, setItem: async (k, v) => void mem.set(k, v) });
  setCompanyConfig('https://example.test/backend/api/dorothy_report.php', 'test-token');
});

/* ── 요청 모양 ── */

test('pcSend posts the command with token header, client_id and requested_by', async () => {
  stubFetch({ status: 200, body: { ok: true, id: 41 } });
  const id = await pcSend('click', { x: 10.4, y: 20.6 }, { requestedBy: 'owner', clientId: 'c-1' });
  assert.equal(id, 41);
  const c = pcCalls()[0];
  assert.equal(c.method, 'POST');
  assert.match(c.url, /^https:\/\/example\.test\/backend\/api\/dorothy_pc\.php\?action=cmd$/);
  assert.equal(c.headers['X-Dorothy-Token'], 'test-token');
  assert.ok(!c.url.includes('test-token'), 'token never in the URL');
  assert.deepEqual(c.body, { action: 'cmd', kind: 'click', args: { x: 10, y: 21, button: 'left', double: false }, client_id: 'c-1', requested_by: 'owner' });
});

test('pcSend refuses a bad command without calling the server', async () => {
  stubFetch({ status: 200, body: { ok: true, id: 1 } });
  await assert.rejects(pcSend('type', { text: '' }, { requestedBy: 'owner' }), /입력할 글이 비었어요/);
  await assert.rejects(pcSend('click', {}, { requestedBy: 'owner' }), /x, y/);
  await assert.rejects(pcSend('type', { text: 'a'.repeat(2001) }, { requestedBy: 'owner' }), /2000자/);
  assert.equal(pcCalls().length, 0);
});

test('pcSend shows the server refusal text (disabled / stopped)', async () => {
  stubFetch({ status: 200, body: { ok: false, error: 'DISABLED', message: 'PC 원격 조작이 꺼져 있어요…' } });
  await assert.rejects(pcSend('screen', {}, { requestedBy: 'owner' }), /PC 원격 조작이 꺼져 있어요…/);
  stubFetch({ status: 200, body: { ok: false, error: 'STOPPED' } });
  await assert.rejects(pcSend('screen', {}, { requestedBy: 'owner' }), /중지돼 있어요/);
  stubFetch({ status: 401, body: {} });
  await assert.rejects(pcSend('screen', {}, { requestedBy: 'owner' }), /토큰 불일치/);
  stubFetch('throw');
  await assert.rejects(pcSend('screen', {}, { requestedBy: 'owner' }), /연결할 수 없어요/);
});

test('state / enable / stop request shapes', async () => {
  stubFetch({
    status: 200,
    body: {
      ok: true,
      enabled: true,
      stopped: false,
      agent: { last_seen_sec: 5, info: 'PC-1' },
      recent: [{ id: 3, kind: 'key', args: { keys: 'ctrl+c' }, status: 'done', note: '', window_title: 'Notepad', requested_by: 'owner', created_at: '2026-01-01 09:00:00' }],
    },
  });
  const s = await pcState();
  assert.equal(pcCalls()[0].method, 'GET');
  assert.match(pcCalls()[0].url, /\?action=state$/);
  assert.equal(s.enabled, true);
  assert.equal(s.agent.lastSeenSec, 5);
  assert.equal(s.recent[0].args, '키 누르기: Ctrl+C');

  stubFetch({ status: 200, body: { ok: true } });
  await pcEnable(true);
  assert.deepEqual(pcCalls()[0].body, { action: 'enable', on: true });
  assert.match(pcCalls()[0].url, /\?action=enable$/);

  stubFetch({ status: 200, body: { ok: true } });
  await pcStop();
  assert.match(pcCalls()[0].url, /\?action=stop$/);
  assert.equal(pcCalls()[0].method, 'POST');

  stubFetch('throw');
  await assert.rejects(pcStop(), /사무실 PC에서 직접 꺼 주세요/);
});

/* ── 기다리기 ── */

test('pcWait polls until a final status', async () => {
  stubFetch(
    { status: 200, body: { ok: true, status: 'queued' } },
    { status: 200, body: { ok: true, status: 'taken' } },
    { status: 200, body: { ok: true, status: 'done', note: '', window_title: 'Notepad', screen_url: '?action=screen&file=pc_7_ab.jpg', w: 1600, h: 900, done_at: '2026-01-01 09:00:01' } },
  );
  const seen: string[] = [];
  const r = await pcWait(7, { intervalMs: 1, onStatus: (x) => seen.push(x.status) });
  assert.equal(r.status, 'done');
  assert.deepEqual(seen, ['queued', 'taken', 'done']);
  assert.equal(r.w, 1600);
  assert.equal(r.windowTitle, 'Notepad');
  assert.ok(pcCalls().every((c) => /\?action=result&id=7$/.test(c.url)));
});

test('pcWait gives up with timeout, and rides over a network blip', async () => {
  stubFetch('throw', { status: 200, body: { ok: true, status: 'blocked', note: '은행 화면이라 막았어요' } });
  const r = await pcWait(8, { intervalMs: 1 });
  assert.equal(r.status, 'blocked');
  assert.equal(statusText(r), '막힘: 은행 화면이라 막았어요');

  let t = 0;
  stubFetch({ status: 200, body: { ok: true, status: 'taken' } });
  const late = await pcWait(9, { timeoutMs: 3000, intervalMs: 1, now: () => (t += 1000) });
  assert.equal(late.status, 'timeout');
  assert.match(statusText(late), /PC 도우미가 켜져 있는지/);
});

test('status texts', () => {
  assert.equal(statusText({ status: 'taken', note: '' }), '실행 중…');
  assert.equal(statusText({ status: 'done', note: '' }), '완료');
  assert.equal(statusText({ status: 'failed', note: '창을 못 찾음' }), '실패: 창을 못 찾음');
  assert.match(statusText({ status: 'stopped', note: '' }), /중지됨/);
  assert.match(statusText({ status: 'expired', note: '' }), /실행 안 함/);
});

/* ── 스크린샷 ── */

test('screenshot file name and authenticated download', async () => {
  assert.equal(screenFileOf('?action=screen&file=pc_7_ab.jpg'), 'pc_7_ab.jpg');
  assert.equal(screenFileOf('?action=screen&file=..%2F..%2Fetc%2Fpasswd'), 'passwd');
  assert.equal(screenFileOf(null), null);
  assert.equal(pcScreenUri({ screenUrl: '?action=screen&file=pc_7_ab.jpg' }), 'https://example.test/backend/api/dorothy_pc.php?action=screen&file=pc_7_ab.jpg');

  stubFetch({ status: 200, body: new Uint8Array([0xff, 0xd8, 0xff, 0x00]) });
  const got = await pcScreenBase64({ screenUrl: '?action=screen&file=pc_7_ab.jpg' });
  assert.deepEqual(got, { base64: Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString('base64'), mime: 'image/jpeg' });
  assert.equal(pcCalls()[0].headers['X-Dorothy-Token'], 'test-token');
  assert.ok(!pcCalls()[0].url.includes('test-token'));

  stubFetch({ status: 404, body: {} });
  await assert.rejects(pcScreenBase64({ screenUrl: '?action=screen&file=gone.jpg' }), /서버에 없어요/);
});

/* ── 좌표 ── */

test('a tap on the displayed image maps to screenshot pixels', () => {
  // 1600×900 그림을 400×225 칸에 꽉 채워 보임(1/4).
  assert.deepEqual(mapTap({ x: 100, y: 50 }, { w: 400, h: 225 }, { w: 1600, h: 900 }), { x: 400, y: 200 });
  assert.deepEqual(mapTap({ x: 400, y: 225 }, { w: 400, h: 225 }, { w: 1600, h: 900 }), { x: 1599, y: 899 });
  // 400×400 칸이면 위아래가 비어 있다(그림은 y 87.5~312.5).
  assert.equal(mapTap({ x: 200, y: 20 }, { w: 400, h: 400 }, { w: 1600, h: 900 }), null);
  assert.deepEqual(mapTap({ x: 200, y: 200 }, { w: 400, h: 400 }, { w: 1600, h: 900 }), { x: 800, y: 450 });
  // 되돌리면 같은 자리.
  assert.deepEqual(shotToBox({ x: 800, y: 450 }, { w: 400, h: 400 }, { w: 1600, h: 900 }), { x: 200, y: 200 });
  assert.equal(mapTap({ x: 1, y: 1 }, { w: 0, h: 0 }, { w: 1600, h: 900 }), null);
});

test('model image size and model → screenshot coordinates', () => {
  assert.deepEqual(modelSize(1280, 720), { w: 1280, h: 720 });
  const m = modelSize(1600, 900);
  assert.ok(m.w <= 1568 && m.w * m.h <= 1_150_000);
  assert.deepEqual(modelToShot({ x: 715, y: 402 }, { w: 1600, h: 900, mw: 1430, mh: 804 }), { x: 800, y: 450 });
});

test('command normalising and labels', () => {
  assert.equal(normalizeKeys('Ctrl + C'), 'ctrl+c');
  assert.deepEqual(normalizeCmd('scroll', { x: 1, y: 2, dy: -99 }), { kind: 'scroll', args: { x: 1, y: 2, dy: -30 } });
  assert.deepEqual(normalizeCmd('click', { x: 5, y: 6, button: 'right' }), { kind: 'click', args: { x: 5, y: 6, button: 'right', double: false } });
  assert.equal(describeCmd('click', { x: 5, y: 6, button: 'left', double: true }), '더블클릭 (5, 6)');
  assert.equal(describeCmd('key', { keys: 'alt+tab' }), '키 누르기: Alt+Tab');
  assert.equal(parseState({ enabled: '1', stopped: 0 }).enabled, true);
});

/* ── 도로시 카드: [실행] 전에는 보내지 않음 ── */

const shot: PcModelShot = { id: 7, uri: 'file:///cache/pc_7.jpg', w: 1600, h: 900, windowTitle: 'Notepad', mw: 1430, mh: 804 };

test('proposePcAction builds a card and never calls the server', async () => {
  stubFetch({ status: 200, body: { ok: true, id: 99 } });
  const p = proposePcAction({ kind: 'click', description: '저장 버튼 누르기', x: 715, y: 402, button: null, double: null }, shot, 'card1');
  assert.ok('action' in p);
  assert.deepEqual(p.action.args, { x: 800, y: 450, button: 'left', double: false });
  assert.equal(p.action.kind, 'pcAction');
  assert.equal(p.action.shot?.uri, shot.uri);
  // 기다려도 아무 요청 없음.
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(pcCalls().length, 0);
});

test('proposePcAction refuses without a screenshot, off-screen points or a description', () => {
  assert.match(String((proposePcAction({ kind: 'click', description: 'x', x: 1, y: 1 }, null, 'a') as { error: string }).error), /pc_screen/);
  assert.match(String((proposePcAction({ kind: 'click', description: 'x', x: 5000, y: 1 }, shot, 'a') as { error: string }).error), /화면 밖/);
  assert.match(String((proposePcAction({ kind: 'key', description: '', keys: 'enter' }, shot, 'a') as { error: string }).error), /설명/);
  // 좌표가 필요 없는 동작은 스크린샷 없이도 카드가 된다.
  assert.ok('action' in proposePcAction({ kind: 'key', description: '엔터', keys: 'Enter' }, null, 'a'));
});

test('only the approved card sends, as requested_by dorothy with the card id', async () => {
  const p = proposePcAction({ kind: 'key', description: '복사', keys: 'ctrl+c' }, shot, 'card2');
  assert.ok('action' in p);
  stubFetch(
    { status: 200, body: { ok: true, id: 12 } },
    { status: 200, body: { ok: true, status: 'done', screen_url: null, w: 1600, h: 900 } },
  );
  const r = await runApprovedPcAction(p.action);
  assert.equal(r.result.status, 'done');
  const sent = pcCalls()[0];
  assert.equal(sent.body?.requested_by, 'dorothy');
  assert.equal(sent.body?.client_id, 'card-card2');
  assert.deepEqual(sent.body?.args, { keys: 'ctrl+c' });
});
