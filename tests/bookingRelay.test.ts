import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bookingKey, dueSlot, parseBookings, relayText } from '../src/lib/bookingRelay';

test('dueSlot: 11시·17시 차례, 11시 전·21시 이후는 없음 (마닐라 시각)', () => {
  assert.equal(dueSlot(new Date('2026-12-04T10:30:00+08:00')), null);
  assert.equal(dueSlot(new Date('2026-12-04T11:05:00+08:00')), '2026-12-04-11');
  assert.equal(dueSlot(new Date('2026-12-04T16:59:00+08:00')), '2026-12-04-11');
  assert.equal(dueSlot(new Date('2026-12-04T17:00:00+08:00')), '2026-12-04-17');
  assert.equal(dueSlot(new Date('2026-12-04T21:10:00+08:00')), null);
});

test('parseBookings: JSON 배열만, 고객·양 없는 것은 버림', () => {
  const raw = '결과: [{"customer":"오선영","kind":"냉동","amount":"30kg","note":"","time":"12/4 20:15","room":"오선영"},{"customer":"","amount":"5kg"},{"customer":"이지혜","amount":""}]';
  assert.deepEqual(parseBookings(raw), [{ customer: '오선영', kind: '냉동', amount: '30kg', note: '', time: '12/4 20:15', room: '오선영' }]);
  assert.deepEqual(parseBookings('없음'), []);
  assert.deepEqual(parseBookings('[broken'), []);
});

test('relayText / bookingKey', () => {
  const t = relayText([{ customer: '이정윤', kind: '냉동', amount: '50kg', note: '다음주' }], '2026-12-04-17');
  assert.match(t, /^📋 고객 예약 요청 \(12\/4 오후 5시 정리\)\n1\. 이정윤 · 냉동 50kg \(다음주\)/);
  assert.match(relayText([{ customer: 'A', kind: '', amount: '1박스', note: '' }], '2026-12-04-11'), /오전 11시[\s\S]*1\. A · 1박스\n/);
  const full = relayText([{ time: '12/4 20:15', customer: '오선영', room: '오선영', kind: '냉동', amount: '30kg', note: '' }], '2026-12-04-17');
  assert.match(full, /\n1\. 12\/4 20:15 · 오선영 · 💬 오선영 · 냉동 30kg\n/);
  assert.equal(bookingKey({ customer: '오 선영', amount: '30 kg', kind: '냉동', note: 'x' }), '오선영|30kg|냉동');
});

test('bookingRelayIfDue: PC가 못 보내면 알리고 다음 차례에 다시 넣는다', async () => {
  const mem = new Map<string, string>();
  const store = {
    getItem: async (k: string) => mem.get(k) ?? null,
    setItem: async (k: string, v: string) => { mem.set(k, v); },
    removeItem: async (k: string) => { mem.delete(k); },
  };
  const { bookingRelayIfDue } = await import('../src/lib/bookingRelay');
  const posts: string[] = [];
  const sends: string[] = [];
  let status = 'pending';
  const msg = { app: '카카오톡', conversation: 'KF - 오선영 (세부)', sender: '오선영', text: '30키로 예약부탁드립니다', time: Date.parse('2026-12-05T08:00:00Z') };
  const deps = {
    messages: async () => [msg as never],
    format: () => 'x',
    ask: async () => '[{"customer":"오선영","kind":"냉동","amount":"30kg","note":"","time":"12/5 16:00","room":"KF - 오선영 (세부)"}]',
    send: async (_room: string, text: string) => { sends.push(text); return { ok: true, via: 'PC', message: '', queuedId: 7 }; },
    status: async () => ({ status, note: '방 못 찾음' }),
    post: async (t: string) => { posts.push(t); },
    store: store as never,
  };
  await bookingRelayIfDue(deps, new Date('2026-12-05T17:05:00+08:00'));
  assert.equal(sends.length, 1);
  status = 'failed';
  await bookingRelayIfDue(deps, new Date('2026-12-05T17:40:00+08:00'));
  assert.match(posts.at(-1) ?? '', /못 보냈어요 — 방 못 찾음/);
  await bookingRelayIfDue(deps, new Date('2026-12-06T11:10:00+08:00'));
  assert.equal(sends.length, 2); // 다시 넣음
  status = 'sent';
  await bookingRelayIfDue(deps, new Date('2026-12-06T11:40:00+08:00'));
  await bookingRelayIfDue(deps, new Date('2026-12-06T17:05:00+08:00'));
  assert.equal(sends.length, 2); // 보낸 건은 다시 안 보냄
});

function memStore() {
  const mem = new Map<string, string>();
  return {
    mem,
    store: {
      getItem: async (k: string) => mem.get(k) ?? null,
      setItem: async (k: string, v: string) => { mem.set(k, v); },
      removeItem: async (k: string) => { mem.delete(k); },
    },
  };
}
const ONE = '[{"customer":"오선영","kind":"냉동","amount":"30kg","note":"","time":"12/5 16:00","room":"KF - 오선영"}]';
const MSG = { app: '카카오톡', conversation: 'KF - 오선영', sender: '오선영', text: '30키로 예약', time: 0 };

test('bookingRelayIfDue: AI 오류·보내기 실패는 사유를 남기고 알린 뒤 다음 실행 때 다시 한다(3번까지)', async () => {
  const { bookingRelayIfDue, bookingRelayLast, lastLine } = await import('../src/lib/bookingRelay');
  const { store, mem } = memStore();
  const posts: string[] = [];
  const alerts: string[] = [];
  const errors: string[] = [];
  const ids: string[] = [];
  let askFails = true;
  let sendOk = false;
  const deps = {
    messages: async () => [MSG as never],
    format: () => 'x',
    ask: async () => { if (askFails) throw new Error('network'); return ONE; },
    send: async (_r: string, _t: string, id: string) => { ids.push(id); return sendOk ? { ok: true, via: '휴대폰', message: '' } : { ok: false, via: '', message: '사무실 PC: 쉬는 시간' }; },
    post: async (t: string) => { posts.push(t); },
    alert: async (title: string, body: string) => { alerts.push(`${title} ${body}`); },
    logError: (_w: string, e: unknown) => { errors.push(String(e)); },
    store: store as never,
  };
  await bookingRelayIfDue(deps, new Date('2026-12-06T17:05:00+08:00'));
  assert.match(posts.at(-1) ?? '', /못 보냈어요 — 오류: network\n다음 실행 때/);
  assert.equal(alerts.length, 1);
  assert.equal(errors.length, 1);
  assert.match(lastLine(await bookingRelayLast(store as never)), /12\/6 17시 차례 · ⚠️ 실패\(1\/3번째\): 오류: network/);
  askFails = false;
  await bookingRelayIfDue(deps, new Date('2026-12-06T17:35:00+08:00'));
  assert.deepEqual(ids, ['br-2026-12-06-17-r1']);
  assert.match(posts.at(-1) ?? '', /1건을 못 보냈어요 — 사무실 PC: 쉬는 시간[\s\S]*직접 보내 주세요/);
  await bookingRelayIfDue(deps, new Date('2026-12-06T18:05:00+08:00'));
  assert.match(posts.at(-1) ?? '', /이번 차례는 접고 다음 차례/);
  await bookingRelayIfDue(deps, new Date('2026-12-06T18:35:00+08:00'));
  assert.equal(ids.length, 2); // 3번 실패한 차례는 접음
  sendOk = true;
  await bookingRelayIfDue(deps, new Date('2026-12-07T11:05:00+08:00'));
  assert.deepEqual(ids.at(-1), 'br-2026-12-07-11'); // 놓친 메시지까지 다음 차례에 보냄
  assert.match(lastLine(await bookingRelayLast(store as never)), /11시 차례 · 1건 보냄/);
  // 팀 레벨: 실제로 보낸 1건만 물류운영팀 자동 업무로 센다(실패한 시도는 안 셈).
  assert.deepEqual(JSON.parse(mem.get('dorothy.teamAutos.v1') ?? '{}').total, { bookingRelay: 1 });
});

test('bookingRelayIfDue: 예약 없음도 마지막 실행에 남고, PC 실패는 같은 차례를 다음 실행 때 다시 넣는다', async () => {
  const { bookingRelayIfDue, bookingRelayLast } = await import('../src/lib/bookingRelay');
  const { store } = memStore();
  const ids: string[] = [];
  let raw = '[]';
  let status = 'pending';
  const deps = {
    messages: async () => [MSG as never],
    format: () => 'x',
    ask: async () => raw,
    send: async (_r: string, _t: string, id: string) => { ids.push(id); return { ok: true, via: 'PC', message: '', queuedId: 9 }; },
    status: async () => ({ status, note: '방을 못 찾음' }),
    post: async () => {},
    store: store as never,
  };
  await bookingRelayIfDue(deps, new Date('2026-12-06T11:05:00+08:00'));
  assert.equal((await bookingRelayLast(store as never))?.result, '예약 요청 0건(메시지 1개 확인)');
  raw = ONE;
  await bookingRelayIfDue(deps, new Date('2026-12-06T17:05:00+08:00'));
  status = 'failed';
  await bookingRelayIfDue(deps, new Date('2026-12-06T17:35:00+08:00'));
  assert.equal(ids.length, 1);
  assert.match((await bookingRelayLast(store as never))?.result ?? '', /사무실 PC가 못 보냄: 방을 못 찾음/);
  await bookingRelayIfDue(deps, new Date('2026-12-06T18:05:00+08:00'));
  assert.deepEqual(ids, ['br-2026-12-06-17', 'br-2026-12-06-17-r1']);
});
