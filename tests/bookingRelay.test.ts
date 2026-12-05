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
