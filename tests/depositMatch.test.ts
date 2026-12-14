// 입금 확인 → 미수 정리: 은행 글 읽기(잔액·출금 빼기), 미수와 맞추기(이름 우선, 금액만은 하나일 때만), 닫아도 되는지. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canClose, matchDeposits, mergeSeen, nameIn, parseDeposit, thanksText, type Deposit } from '../src/lib/depositMatch';
import type { CustomerReceivable } from '../src/lib/homeSummary';

const T = Date.parse('2026-12-14T10:00:00+08:00');
const aging = (total: number) => ({ b0: total, b30: 0, b60: 0, b90: 0, total, notArrived: 0, count: 1, oldestDays: 10 });
const C = (customerId: number, name: string, nameEn: string, list: [string, number][]): CustomerReceivable => ({
  customerId,
  name,
  nameEn,
  oldestDays: 10,
  byCurrency: list.map(([currency, total]) => ({ currency, aging: aging(total) })),
});
const KINGS = C(1, '킹스푸드', 'KINGS FOOD', [['KRW', 300000]]);
const MANGO = C(2, '망고상사', 'Mango Trading', [['PHP', 12400]]);
const OTHER = C(3, '대한물산', 'Daehan', [['PHP', 5000]]);
const dep = (text: string, source = '문자 1588') => parseDeposit({ time: T, source, text });

test('한국 은행 문자: 원 없이 와도 금액, 잔액은 빼기', () => {
  const d = dep('[Web발신] 신한 12/14 10:23 110-***-123456 입금 300,000 잔액 1,500,000 킹스푸드');
  assert.ok(d);
  assert.equal(d.cur, 'KRW');
  assert.equal(d.amount, 300000);
});

test('필리핀 은행 문자: PHP credited, balance 빼기', () => {
  const d = dep('BDO: PHP 12,400.00 has been credited to your acct ****1234 from MANGO TRADING. Avail bal PHP 80,000.00');
  assert.ok(d);
  assert.equal(d.cur, 'PHP');
  assert.equal(d.amount, 12400);
});

test('출금·결제·인증번호·은행 표시 없는 글은 무시', () => {
  assert.equal(dep('[Web발신] 신한 110-***-1234 출금 50,000원 잔액 1,000,000'), null);
  assert.equal(dep('[Web발신] 국민 카드 결제 승인 32,000원'), null);
  assert.equal(dep('입금했습니다 30만원 확인 부탁드려요'), null); // 거래처가 보낸 말(은행 표시 없음)
  assert.equal(dep('[Web발신] 인증번호 123456 입금 확인'), null);
});

test('이름이 있으면 이름으로(금액이 달라도 일부 입금)', () => {
  const d = dep('[Web발신] 신한 110-***-1234 입금 100,000원 킹스푸드')!;
  const r = matchDeposits([d], [KINGS, MANGO]);
  assert.equal(r.hits.length, 1);
  assert.equal(r.hits[0].customer.name, '킹스푸드');
  assert.equal(r.hits[0].how, 'name');
  assert.equal(r.hits[0].full, false);
  assert.equal(canClose(r.hits[0]), false);
});

test('이름·금액 다 맞으면 닫아도 됨', () => {
  const d = dep('BDO: PHP 12,400.00 credited to acct ****1234 from MANGO TRADING')!;
  const [h] = matchDeposits([d], [KINGS, MANGO, OTHER]).hits;
  assert.equal(h.how, 'both');
  assert.ok(canClose(h));
  assert.match(thanksText(h), /₱12,400 입금 확인/);
});

test('금액만 같으면 하나일 때만 맞추고, 닫지는 않음', () => {
  const d = dep('BDO: PHP 5,000.00 credited to acct ****1234')!;
  const r = matchDeposits([d], [KINGS, MANGO, OTHER]);
  assert.equal(r.hits[0].customer.name, '대한물산');
  assert.equal(r.hits[0].how, 'amount');
  assert.equal(canClose(r.hits[0]), false);
  const twin = C(4, '다른곳', 'Other Co', [['PHP', 5000]]);
  const r2 = matchDeposits([d], [OTHER, twin]);
  assert.equal(r2.hits.length, 0);
  assert.equal(r2.unknown.length, 1);
});

test('통화가 다르면 안 맞춤, 본 것은 건너뜀', () => {
  const d = dep('[Web발신] 신한 110-***-1234 입금 12,400원')!;
  assert.equal(matchDeposits([d], [MANGO]).unknown.length, 1);
  assert.equal(matchDeposits([d], [MANGO], [d.key]).unknown.length, 0);
});

test('짧은 영문 이름은 아무 글에나 걸리지 않음', () => {
  assert.equal(nameIn('BDO credited to your acct KF', { name: 'KF', nameEn: 'KF' }), false);
  assert.ok(nameIn('입금 킹스푸드(주)', KINGS));
});

test('본 입금 기억: 14일 지나면 버림', () => {
  const day = 86_400_000;
  const out = mergeSeen({ old: T - 20 * day, mid: T - 3 * day }, ['new'], T);
  assert.deepEqual(Object.keys(out).sort(), ['mid', 'new']);
});

test('같은 입금이 두 번 와도 한 번만', () => {
  const d = dep('BDO: PHP 12,400.00 credited to acct ****1234 from MANGO TRADING') as Deposit;
  assert.equal(matchDeposits([d, { ...d }], [MANGO]).hits.length, 1);
});
