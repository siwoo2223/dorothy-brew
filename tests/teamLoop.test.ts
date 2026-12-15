import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePhotoRows, photoUrl } from '../src/lib/cargoPhotos';
import { memberMayUse, teamMember } from '../src/lib/team';
import { isWorkOrder, loopNote, MAX_ROUNDS, parseReview, retryTask, runLoop, type Review } from '../src/lib/teamLoop';

const bad = (...missing: string[]): Review => ({ ok: false, missing });
const good: Review = { ok: true, missing: [] };

test('한 번에 통과하면 다시 하지 않고 덧붙이는 말도 없다', async () => {
  let n = 0;
  const r = await runLoop('일', async () => `보고 ${++n}`, async () => good);
  assert.deepEqual([r.text, r.rounds, r.status, loopNote(r)], ['보고 1', 1, 'passed', '']);
});

test('빠진 것이 있으면 원래 일과 빠진 것을 같이 주고 다시 시킨다', async () => {
  const tasks: string[] = [];
  const reviews = [bad('사진을 안 봤음'), good];
  const r = await runLoop('사진으로 품목 조사', async (t) => { tasks.push(t); return `보고 ${tasks.length}`; }, async () => reviews.shift()!);
  assert.equal(r.text, '보고 2');
  assert.match(tasks[1], /사진으로 품목 조사[\s\S]*사진을 안 봤음[\s\S]*보고 1/);
  assert.match(loopNote(r), /2번 만에/);
});

test('끝없이 돌지 않는다: 최대 횟수, 나아지지 않음, 멈춤', async () => {
  let n = 0;
  const r = await runLoop('일', async () => `v${++n}`, async () => bad(`빠짐 ${n}`));
  assert.deepEqual([n, r.status], [MAX_ROUNDS, 'incomplete']);
  assert.match(loopNote(r), /아직 남은 것/);
  n = 0;
  await runLoop('일', async () => `v${++n}`, async () => bad('늘 같은 것'));
  assert.equal(n, 2);
  n = 0;
  await runLoop('일', async () => `v${++n}`, async () => bad('x'), { stop: () => true });
  assert.equal(n, 1);
});

test('다시 하다 실패하면 앞 보고서를 살리고, 첫 실패는 던진다', async () => {
  let n = 0;
  const r = await runLoop('일', async () => { if (++n > 1) throw new Error('끊김'); return '첫 보고'; }, async () => bad('가격'));
  assert.deepEqual([r.text, r.status, r.missing], ['첫 보고', 'incomplete', ['가격']]);
  await assert.rejects(runLoop('일', async () => { throw new Error('끊김'); }, async () => good));
});

test('검사 답을 못 읽으면 통과로 치지 않는다', async () => {
  assert.equal(parseReview(''), null);
  assert.equal(parseReview('좋아요'), null);
  assert.equal(parseReview('{"missing":[]}'), null);
  assert.deepEqual(parseReview('결과: {"ok":false,"missing":["가격 없음"]}'), bad('가격 없음'));
  assert.equal(parseReview('{"ok":false}')!.missing.length, 1);
  assert.equal((await runLoop('일', async () => 'a', async () => null)).status, 'unchecked');
});

test('일을 시킨 말만 검사한다', () => {
  assert.ok(isWorkOrder('고객들이 주로 사서 보내는 품목 TOP100 조사해줘'));
  assert.equal(isWorkOrder('고마워'), false);
  assert.equal(isWorkOrder('확인'), false);
  assert.match(retryTask('a', 'b', ['c']), /1\. c/);
});

test('입고 사진은 회사 서버와 드라이브에서만 받는다', () => {
  const o = 'https://example.com';
  assert.equal(photoUrl('/backend/uploads/item_photos/1.jpg', o), `${o}/backend/uploads/item_photos/1.jpg`);
  assert.equal(photoUrl('https://drive.google.com/file/d/AbC_1/view', o), 'https://drive.google.com/thumbnail?id=AbC_1&sz=w1000');
  for (const u of ['//evil.test/a.jpg', 'https://evil.test/a.jpg', 'https://example.com.evil.test/a.jpg', 'file:///a', '']) assert.equal(photoUrl(u, o), '');
  assert.deepEqual(parsePhotoRows('{"rows":[{"id":"5","shipment_item_id":"9","photo_url":"/a.jpg","created_at":"2026-12-01 10:00:00"},{"id":6}]}'), [{ id: 5, item: 9, url: '/a.jpg', at: '2026-12-01' }]);
});

test('조사팀은 사진은 보지만 회사 장부·고객 자료는 못 본다', () => {
  const r = teamMember('research')!;
  assert.ok(memberMayUse(r, 'cargo_photos') && memberMayUse(r, 'get_exchange_rate'));
  for (const t of ['company_rows', 'company_finance', 'company_photos', 'customer_contacts']) assert.equal(memberMayUse(r, t), false);
});
