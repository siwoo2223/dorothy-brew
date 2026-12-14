// PC 원격 조작 — 듀얼 모니터·실시간 보기(2026-12-14): 모니터 번호 넘기기, PC 도우미의 모니터 표시 읽기,
// 실시간 박자(한 번에 한 건, 쉬기·멈추기), 늦게 온 옛 사진 버리기. 가짜 fetch, 자리표시 값만.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { setCompanyConfig } from '../src/lib/company';
import {
  describeCmd,
  isNewerShot,
  LIVE_MAX_MS,
  liveStep,
  monitorArg,
  monitorChoices,
  monitorLabel,
  normalizeCmd,
  parseMonitorTag,
  parseResult,
  parseState,
  pcSend,
  shotOf,
} from '../src/lib/pcRemote';
import { _setServerLogStoreForTests } from '../src/lib/serverLog';

type Call = { url: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
function stubFetch(body: unknown) {
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}
const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  _setServerLogStoreForTests({ getItem: async (k) => mem.get(k) ?? null, setItem: async (k, v) => void mem.set(k, v) });
  setCompanyConfig('https://example.test/backend/api/dorothy_report.php', 'test-token');
});

test('monitorArg: integers 0..16 only', () => {
  assert.equal(monitorArg(0), 0);
  assert.equal(monitorArg(2), 2);
  assert.equal(monitorArg('2'), 2);
  for (const bad of [-1, 17, 1.5, NaN, '', 'x', null, undefined, true]) assert.equal(monitorArg(bad), null, String(bad));
});

test('normalizeCmd passes monitor / live / w·h through, drops bad values', () => {
  assert.deepEqual(normalizeCmd('screen', {}), { kind: 'screen', args: {} });
  assert.deepEqual(normalizeCmd('screen', { monitor: 2, live: true }), { kind: 'screen', args: { monitor: 2, live: true } });
  assert.deepEqual(normalizeCmd('screen', { monitor: 0, live: 'yes' }), { kind: 'screen', args: { monitor: 0 } });
  assert.deepEqual(normalizeCmd('screen', { monitor: 99 }), { kind: 'screen', args: {} });
  assert.deepEqual(normalizeCmd('click', { x: 10, y: 20, monitor: 2, w: 1600, h: 900 }), {
    kind: 'click',
    args: { x: 10, y: 20, button: 'left', double: false, monitor: 2, w: 1600, h: 900 },
  });
  assert.deepEqual(normalizeCmd('scroll', { x: 1, y: 2, dy: 3, monitor: 0, w: 960 }), { kind: 'scroll', args: { x: 1, y: 2, dy: 3, monitor: 0 } });
  assert.deepEqual(normalizeCmd('drag', { x: 1, y: 2, x2: 3, y2: 4, monitor: 1, w: 960.4, h: 540 }), {
    kind: 'drag',
    args: { x: 1, y: 2, x2: 3, y2: 4, monitor: 1, w: 960, h: 540 },
  });
  assert.deepEqual(normalizeCmd('move', { x: 1, y: 2, monitor: -1 }), { kind: 'move', args: { x: 1, y: 2 } });
  // 글·키·열기에는 붙이지 않는다
  assert.deepEqual(normalizeCmd('key', { keys: 'enter', monitor: 2 }), { kind: 'key', args: { keys: 'enter' } });
});

test('pcSend puts monitor and live into the server args', async () => {
  stubFetch({ ok: true, id: 9 });
  await pcSend('screen', { monitor: 2, live: true }, { requestedBy: 'owner', clientId: 'c-9' });
  const c = calls.find((x) => x.url.includes('dorothy_pc.php'));
  assert.deepEqual(c?.body?.args, { monitor: 2, live: true });
});

test('describeCmd / monitorLabel', () => {
  assert.equal(describeCmd('screen', {}), '화면 보기');
  assert.equal(describeCmd('screen', { monitor: 2 }), '화면 보기 (모니터 2)');
  assert.equal(describeCmd('screen', { monitor: 0, live: true }), '실시간 화면 (전체)');
  assert.equal(monitorLabel(0), '전체');
  assert.equal(monitorLabel(1), '모니터 1');
});

test('parseMonitorTag reads the helper tag and leaves the rest', () => {
  assert.deepEqual(parseMonitorTag('[모니터 2/2: 1920x1080, 2560x1440]'), {
    note: '',
    monitors: { current: 2, count: 2, sizes: [{ w: 1920, h: 1080 }, { w: 2560, h: 1440 }] },
  });
  assert.deepEqual(parseMonitorTag('[모니터 전체/3: 1x1, 2x2, 3x3]').monitors?.current, 0);
  const fb = parseMonitorTag('모니터 3이(가) 없어서 1번을 보여 드려요 [모니터 1/2: 1920x1080, 1920x1080]');
  assert.equal(fb.note, '모니터 3이(가) 없어서 1번을 보여 드려요');
  assert.equal(fb.monitors?.current, 1);
  assert.deepEqual(parseMonitorTag(''), { note: '', monitors: null });
  assert.deepEqual(parseMonitorTag('실패: 모르는 키예요'), { note: '실패: 모르는 키예요', monitors: null });
  assert.equal(parseMonitorTag('[모니터 3/2: 1x1]').monitors, null); // 이상한 표시
});

test('parseResult / parseState strip the tag from notes', () => {
  const r = parseResult(5, { status: 'done', note: '[모니터 2/2: 1920x1080, 2560x1440]', w: 1600, h: 900 });
  assert.equal(r.note, '');
  assert.equal(r.monitors?.current, 2);
  assert.equal(parseResult(6, { status: 'done', note: '' }).monitors, null); // 옛 도우미·모니터 하나
  const s = parseState({ recent: [{ id: 1, kind: 'screen', args: '', status: 'done', note: '[모니터 1/2: 1x1, 2x2]' }] });
  assert.equal(s.recent[0].note, '');
});

test('monitorChoices: buttons only with 2+ monitors, 전체 last', () => {
  assert.deepEqual(monitorChoices(null), []);
  assert.deepEqual(monitorChoices({ current: 1, count: 1, sizes: [] }), []);
  assert.deepEqual(monitorChoices({ current: 1, count: 2, sizes: [] }), [1, 2, 0]);
});

test('liveStep: one at a time, pause, stop', () => {
  const base = { live: true, focused: true, on: true, busy: false, inFlight: false, startedAt: 1000, now: 3500 };
  assert.equal(liveStep(base), 'fetch');
  assert.equal(liveStep({ ...base, live: false }), 'skip');
  assert.equal(liveStep({ ...base, inFlight: true }), 'skip'); // 앞 요청이 아직
  assert.equal(liveStep({ ...base, busy: true }), 'skip'); // 다른 명령 실행 중
  assert.equal(liveStep({ ...base, focused: false }), 'skip'); // 화면 밖
  assert.equal(liveStep({ ...base, paused: true }), 'skip'); // 크게 보기 중
  assert.equal(liveStep({ ...base, on: false }), 'stop'); // 원격 조작 꺼짐·중지
  assert.equal(liveStep({ ...base, now: 1000 + LIVE_MAX_MS }), 'stop'); // 5분
  assert.equal(liveStep({ ...base, live: false, on: false }), 'skip'); // 이미 꺼져 있으면 그대로
});

test('isNewerShot drops a late older frame; shotOf drops base64', () => {
  assert.equal(isNewerShot(null, { id: 3 }), true);
  assert.equal(isNewerShot({ id: 3 }, { id: 4 }), true);
  assert.equal(isNewerShot({ id: 4 }, { id: 3 }), false);
  const m = { current: 2, count: 2, sizes: [] };
  const got = { id: 1, uri: 'file:///x.jpg', w: 960, h: 540, windowTitle: 'Notepad', monitor: 2, monitors: m, base64: 'QUJD', mime: 'image/jpeg' };
  assert.deepEqual(shotOf(got), { id: 1, uri: 'file:///x.jpg', w: 960, h: 540, windowTitle: 'Notepad', monitor: 2, monitors: m });
  assert.deepEqual(shotOf({ id: 1, uri: 'u', w: 1, h: 1, windowTitle: '' }), { id: 1, uri: 'u', w: 1, h: 1, windowTitle: '' });
});
