import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shipmentKeys, facts, mentions, findConflicts, formatConflicts, type ChatMsg } from '../src/lib/mismatch';

test('shipmentKeys: 종류+번호, 한글, 차수만', () => {
  assert.deepEqual(shipmentKeys('FROZEN 17 컨테이너 들어갑니다'), ['FROZEN17']);
  assert.deepEqual(shipmentKeys('냉동17차 입고'), ['FROZEN17']);
  assert.deepEqual(shipmentKeys('드라이-35 서류'), ['DRY35']);
  assert.deepEqual(shipmentKeys('이번 17차 물량'), ['17차']);
  assert.deepEqual(shipmentKeys('15박스 보냅니다'), []);
});

test('facts: 박스·CBM·kg·날짜', () => {
  const f = facts('FROZEN17 15박스 3.2cbm 1,250kg 12/19 출항');
  assert.deepEqual(f, [
    { field: 'box', value: '15' },
    { field: 'cbm', value: '3.2' },
    { field: 'kg', value: '1250' },
    { field: 'date', value: '12-19' },
  ]);
  assert.deepEqual(facts('12월 22일 도착'), [{ field: 'date', value: '12-22' }]);
});

const H = 3_600_000;
const msgs: ChatMsg[] = [
  { time: 1 * H, app: '카카오톡', room: '다래정 x KF', text: 'FROZEN17 다래정 15박스 맞죠?' },
  { time: 2 * H, app: '카카오톡', room: '한국지사 손팀장', text: 'FROZEN 17 다래정 12박스 실었습니다' },
  { time: 3 * H, app: '바이버', room: 'Manila ops', text: 'DRY35 ETA 12/20' },
  { time: 4 * H, app: '바이버', room: 'Manila ops', text: 'sorry DRY35 ETA 12/22' },
  { time: 5 * H, app: '카카오톡', room: '세부방', text: 'FROZEN17 DRY35 둘 다 20박스' },
];

test('findConflicts: 방마다 다름 먼저, 같은 방 정정은 changed', () => {
  const cs = findConflicts(mentions(msgs));
  assert.equal(cs.length, 2);
  assert.equal(cs[0].kind, 'rooms');
  assert.equal(cs[0].key, 'FROZEN17');
  assert.equal(cs[0].field, 'box');
  assert.deepEqual(cs[0].values.map((v) => v.value).sort(), ['12', '15']);
  assert.equal(cs[1].kind, 'changed');
  assert.equal(cs[1].key, 'DRY35');
  assert.deepEqual(cs[1].values.map((v) => v.value), ['12-20', '12-22']);
});

test('키 둘인 글은 비교에서 뺀다, 같은 값은 어긋남 아님', () => {
  const same: ChatMsg[] = [
    { time: 1, app: 'a', room: 'x', text: 'FROZEN17 15박스' },
    { time: 2, app: 'a', room: 'y', text: '냉동 17차 15 box' },
  ];
  assert.equal(findConflicts(mentions(same)).length, 0);
  assert.match(formatConflicts([], 2), /찾지 못했어요/);
});

test('formatConflicts: 근거 줄과 다음 할 일', () => {
  const out = formatConflicts(findConflicts(mentions(msgs)), msgs.length);
  assert.match(out, /⚠️ 방마다 다름 · FROZEN17 박스/);
  assert.match(out, /12박스 — 한국지사 손팀장/);
  assert.match(out, /company_lookup/);
});
