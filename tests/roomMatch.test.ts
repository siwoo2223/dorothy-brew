// 2026-12-10 #241 사진에서 읽은 방 이름이 실제 방과 다르면 카드 대신 후보.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pickRoom } from '../src/lib/officePc';
import { editDistance, matchRoom } from '../src/lib/roomMatch';

const rooms = ['빨통 (마닐라)', '빨통 (세부)', '세부 통관팀', 'KF 고객방'];

test('editDistance: 한글 음절 하나 차이 = 1', () => {
  assert.equal(editDistance('끌통', '빨통'), 1);
  assert.equal(editDistance('', 'ab'), 2);
  assert.equal(editDistance('같음', '같음'), 0);
});

test('matchRoom: 띄어쓰기·괄호만 다르면 같은 방', () => {
  assert.deepEqual(matchRoom(rooms, '빨통(마닐라)'), { exact: '빨통 (마닐라)', candidates: [] });
  assert.deepEqual(matchRoom(rooms, 'kf고객방'), { exact: 'KF 고객방', candidates: [] });
});

test('matchRoom: 글자 하나 잘못 읽으면 카드 없이 가까운 후보', () => {
  const m = matchRoom(rooms, '끌통 (마닐라)');
  assert.equal(m.exact, null);
  assert.equal(m.candidates[0], '빨통 (마닐라)');
  assert.ok(!m.candidates.includes('KF 고객방'));
});

test('matchRoom: 전혀 다른 이름은 후보 없음, 빈 이름도', () => {
  assert.deepEqual(matchRoom(rooms, '김사장님'), { exact: null, candidates: [] });
  assert.deepEqual(matchRoom(rooms, '  '), { exact: null, candidates: [] });
});

test('pickRoom(사무실 PC): 잘못 읽은 이름에도 가까운 후보가 나옴', () => {
  const office = rooms.map((room) => ({ room, who: '', from: 'pc_list' })) as never[];
  const p = pickRoom(office, '끌통 (마닐라)');
  assert.equal(p.exact, null);
  assert.ok(p.candidates.some((c: { room: string }) => c.room === '빨통 (마닐라)'));
});
