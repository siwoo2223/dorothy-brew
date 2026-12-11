// 미수 자동 독촉: 고르기·문구·설정. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { amountsOf, dunningText, parseDunningSettings, pickDunning, type RoomMsg } from '../src/lib/dunning';
import type { CustomerReceivable } from '../src/lib/homeSummary';

const aging = (total: number, oldestDays: number) => ({ b0: 0, b30: 0, b60: 0, b90: 0, total, notArrived: 0, count: 1, oldestDays });
const cust = (id: number, name: string, nameEn: string, days: number, php = 0, krw = 0): CustomerReceivable => ({
  customerId: id,
  name,
  nameEn,
  oldestDays: days,
  byCurrency: [...(php ? [{ currency: 'PHP', aging: aging(php, days) }] : []), ...(krw ? [{ currency: 'KRW', aging: aging(krw, days) }] : [])],
});
const msg = (conversation: string, text: string, time = 1, sender = conversation, app = '카카오톡'): RoomMsg => ({ app, conversation, sender, text, time });
const NOW = Date.parse('2026-12-10T10:00:00+08:00');
const ON = { on: true, minDays: 30 };

test('통화별 금액은 따로 적고 더하지 않음', () => {
  assert.equal(amountsOf(cust(1, '미소치킨', '', 40, 12345.5, 1200000)), '₱12,345.50 · ₩1,200,000');
  assert.equal(amountsOf(cust(1, 'x', '', 40)), '');
});

test('고르기: 오래된 순, 기준일 미만·최근 독촉·방 없음·카톡 아님은 빼고, 최대 3곳', () => {
  const customers = [
    cust(1, '미소치킨', 'Miso Chicken', 45, 5000),
    cust(2, '한빛상사', '', 90, 0, 300000),
    cust(3, '새로운', '', 10, 1000), // 기준 미만
    cust(4, '바다물산', '', 60, 2000), // 방 없음
    cust(5, '최근독촉', '', 70, 3000), // 사흘 전에 독촉함
    cust(6, '비버고객', '', 80, 3000), // 바이버 방뿐
  ];
  const messages = [msg('미소치킨 사장님', '네 확인할게요'), msg('한빛상사', 'Thanks'), msg('최근독촉', '네'), msg('비버고객', 'ok', 1, '비버고객', 'Viber'), msg('새로운', '안녕')];
  const picks = pickDunning({ customers, messages, dunned: { 5: NOW - 3 * 86_400_000 }, settings: ON, now: NOW });
  assert.deepEqual(picks.map((p) => [p.customer.customerId, p.room, p.korean]), [
    [2, '한빛상사', false],
    [1, '미소치킨 사장님', true],
  ]);
  assert.deepEqual(pickDunning({ customers, messages, dunned: {}, settings: { on: false, minDays: 30 }, now: NOW }), []);
});

test('1:1 방을 단체방보다 먼저', () => {
  const customers = [cust(1, '미소치킨', '', 45, 5000)];
  const messages = [msg('미소치킨 단톡', '공지', 5, 'A'), msg('미소치킨 단톡', '네', 6, 'B'), msg('미소치킨', '네', 2)];
  assert.equal(pickDunning({ customers, messages, dunned: {}, settings: ON, now: NOW })[0].room, '미소치킨');
});

test('문구: 금액·일수 그대로, 한국어/영어', () => {
  const c = cust(1, '미소치킨', 'Miso Chicken', 45, 5000);
  const ko = dunningText({ customer: c, room: '미소치킨', app: '카카오톡', korean: true, amounts: '₱5,000.00' });
  assert.match(ko, /₱5,000\.00/);
  assert.match(ko, /45일/);
  const en = dunningText({ customer: c, room: 'Miso', app: '카카오톡', korean: false, amounts: '₱5,000.00' });
  assert.match(en, /^Hi Miso Chicken, .*₱5,000\.00 .*45 days/);
});

test('설정: 깨진 값은 기본값', () => {
  assert.deepEqual(parseDunningSettings(null), { on: false, minDays: 30 });
  assert.deepEqual(parseDunningSettings({ on: false, minDays: 15 }), { on: false, minDays: 15 });
  assert.deepEqual(parseDunningSettings({ on: 'yes', minDays: 7 }), { on: false, minDays: 30 });
});
