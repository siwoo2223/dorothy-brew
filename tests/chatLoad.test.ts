// 저장된 대화 읽기: 모양이 깨진 말 하나 때문에 화면 전체가 오류 화면이 되지 않게(글은 늘 글자, 나쁜 줄은 뺀다).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sanitizeChat } from '../src/lib/chatWindow';

const ok = { id: 'a', role: 'assistant', text: '안녕하세요', createdAt: '2026-11-30T01:00:00.000Z' };

test('non-arrays give an empty chat', () => {
  assert.deepEqual(sanitizeChat(null), []);
  assert.deepEqual(sanitizeChat({}), []);
  assert.deepEqual(sanitizeChat('x'), []);
});

test('text is always a string', () => {
  const out = sanitizeChat([{ ...ok, id: 'u', text: undefined }, { ...ok, id: 'n', text: 5 }, { ...ok, id: 'z', text: null }]);
  assert.deepEqual(out.map((t) => t.text), ['', '5', '']);
  for (const t of out) assert.equal(typeof t.text, 'string');
});

test('invalid rows are dropped, good ones kept with their fields', () => {
  const out = sanitizeChat([null, 7, { ...ok, id: undefined }, { ...ok, id: 3 }, { ...ok, id: 'r', role: 'system' }, { ...ok, model: 'haiku', costTurnId: 'q' }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(out[0].model, 'haiku');
  assert.equal(out[0].costTurnId, 'q');
});

test('a broken reply quote is removed, a good one kept', () => {
  const out = sanitizeChat([
    { ...ok, id: 'b', replyTo: { role: 'user', text: 5 } },
    { ...ok, id: 'c', replyTo: { role: 'user', text: '원문' } },
    { ...ok, id: 'd', createdAt: undefined },
  ]);
  assert.equal(out[0].replyTo, undefined);
  assert.deepEqual(out[1].replyTo, { role: 'user', text: '원문' });
  assert.equal(out[2].createdAt, '');
});
