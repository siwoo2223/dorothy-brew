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
