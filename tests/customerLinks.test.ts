// 거래처 연결: 찾기·넣기·후보·글. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { linkedRooms, linkFor, linkText, parseLinks, suggestRooms, upsertLink, type CustomerLink } from '../src/lib/customerLinks';
import { customerCard } from '../src/lib/customerCard';
import { pickDunning } from '../src/lib/dunning';

const L = (customer: string, kakaoRooms: string[], extra: Partial<CustomerLink> = {}): CustomerLink => ({ customer, kakaoRooms, emails: [], phones: [], updatedAt: '', ...extra });

test('찾기: id → 이름(한/영, 띄어쓰기 무시) → 연결된 방 이름', () => {
  const links = [L('미소치킨', ['김사장 (미소)'], { customerId: 7, nameEn: 'Miso Chicken' }), L('한빛상사', ['한빛 단톡'])];
  assert.equal(linkFor(links, { name: '엉뚱', customerId: 7 })?.customer, '미소치킨');
  assert.equal(linkFor(links, '미소 치킨')?.customer, '미소치킨');
  assert.equal(linkFor(links, 'miso chicken')?.customer, '미소치킨');
  assert.equal(linkFor(links, '김사장(미소)')?.customer, '미소치킨');
  assert.equal(linkFor(links, '없는곳'), null);
  assert.deepEqual(linkedRooms(links, { name: '한빛상사' }), ['한빛 단톡']);
});

test('넣기: 같은 거래처는 합치지 않고 바꿈, 비우면 지움, 메일은 소문자·중복 제거', () => {
  let links = upsertLink([], { customer: '미소치킨', kakaoRooms: ['A', 'A '], emails: ['X@Y.com', 'x@y.com'], phones: [] }, 't1');
  assert.deepEqual(links, [{ customer: '미소치킨', kakaoRooms: ['A'], emails: ['x@y.com'], phones: [], updatedAt: 't1' }]);
  links = upsertLink(links, { customer: '미소 치킨', kakaoRooms: ['B'], emails: [], phones: [] }, 't2');
  assert.deepEqual(links.map((l) => [l.customer, l.kakaoRooms]), [['미소 치킨', ['B']]]);
  assert.deepEqual(upsertLink(links, { customer: '미소치킨', kakaoRooms: [], emails: [], phones: [] }), []);
  assert.deepEqual(parseLinks([{ customer: '' }, null, { customer: 'a', kakaoRooms: 'x' }]).map((l) => l.kakaoRooms), [[]]);
});

test('후보: 비슷한 방만, 다른 거래처에 연결된 방은 뺌', () => {
  const rooms = ['미소치킨 사장님', '미소치킨', '한빛상사', '가족방'];
  assert.deepEqual(suggestRooms({ name: '미소치킨' }, rooms, []).slice(0, 2), ['미소치킨', '미소치킨 사장님']);
  assert.deepEqual(suggestRooms({ name: '미소치킨' }, rooms, [L('다른곳', ['미소치킨'])]), ['미소치킨 사장님']);
  assert.deepEqual(suggestRooms({ name: '전혀다름' }, rooms, []), []);
});

test('글: 연결 없으면 짐작하지 말라는 안내', () => {
  assert.match(linkText(null, '미소'), /짐작하지 말고/);
  assert.match(linkText(L('미소치킨', ['A'], { emails: ['a@b.c'], note: '김 과장' }), '미소'), /카톡 방: A\n메일: a@b\.c\n전화: 없음\n메모: 김 과장/);
});

test('거래처 한 장: 연결된 방 이름이 달라도 그 방 메시지를 보여 줌', () => {
  const msgs = [{ app: '카카오톡', conversation: '김사장님', sender: '김사장님', text: '입금했어요', time: 2 }];
  assert.equal(customerCard({ name: '미소치킨', messages: msgs, now: 10 }).messages.length, 0);
  assert.equal(customerCard({ name: '미소치킨', messages: msgs, aliases: ['김사장님'], now: 10 }).messages.length, 1);
});

test('미수 독촉: 확정한 방이 짐작보다 먼저, 메시지가 없어도 씀', () => {
  const aging = { b0: 0, b30: 0, b60: 0, b90: 0, total: 5000, notArrived: 0, count: 1, oldestDays: 40 };
  const customers = [{ customerId: 1, name: '미소치킨', nameEn: '', oldestDays: 40, byCurrency: [{ currency: 'PHP', aging }] }];
  const messages = [{ app: '카카오톡', conversation: '미소치킨 단톡', sender: 'A', text: '공지', time: 1 }];
  const base = { customers, messages, dunned: {}, settings: { on: true, minDays: 30 }, now: Date.parse('2026-12-12T10:00:00+08:00') };
  assert.equal(pickDunning(base)[0].room, '미소치킨 단톡');
  const p = pickDunning({ ...base, links: [L('미소치킨', ['김사장님'], { customerId: 1 })] })[0];
  assert.equal(p.room, '김사장님');
  assert.equal(p.korean, true);
});
