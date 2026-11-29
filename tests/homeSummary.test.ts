import assert from 'node:assert/strict';
import { test } from 'node:test';

import { financeBrief, money, parseFinance, parseReceivables, receivablesBrief } from '../src/lib/homeSummary';

// A dorothy_finance.php payload as the server sends it (numbers sometimes as strings).
const FINANCE = {
  as_of: '2026-11-29 09:00:00',
  month: '2026-11',
  fx_krw_per_php: '24.85',
  funds: { PHP: '1250000.50', KRW: 3400000, USD: 120 },
  accounts: [
    { id: 1, name: 'BDO', currency: 'PHP', balance: '900000' },
    { id: 2, name: '', currency: 'PHP', balance: 5 },
  ],
  revenue: { KRW: 1000000, PHP: 500000 },
  expense: { PHP: 200000 },
  net: { PHP: 300000, KRW: -50000 },
  cash_in_out: { income: { PHP: 450000 }, expense: { KRW: 70000 } },
  expense_by_category: { PHP: [{ category: '임대료', amount: 80000 }, { category: '', amount: 1 }, { category: '식대', amount: 0 }], KRW: [] },
  months: [{ ym: '2026-10', revenue: { PHP: 1 }, expense: {}, net: { PHP: 1 } }],
};

test('parseFinance: per-currency lists, PHP first, missing currencies dropped', () => {
  const f = parseFinance(JSON.stringify(FINANCE));
  assert.equal(f.fx, 24.85);
  assert.deepEqual(f.funds, [
    { currency: 'PHP', amount: 1250000.5 },
    { currency: 'KRW', amount: 3400000 },
    { currency: 'USD', amount: 120 },
  ]);
  assert.deepEqual(f.revenue.map((m) => m.currency), ['PHP', 'KRW']);
  assert.deepEqual(f.accounts.map((a) => a.name), ['BDO']);
  assert.deepEqual(f.deposits, [{ currency: 'PHP', amount: 450000 }]);
  assert.deepEqual(f.withdrawals, [{ currency: 'KRW', amount: 70000 }]);
  assert.deepEqual(f.expenseByCategory, [{ currency: 'PHP', items: [{ category: '임대료', amount: 80000 }] }]);
  assert.equal(f.months[0].ym, '2026-10');
  assert.equal(f.revenueMissing, false);
  assert.equal(f.expenseMissing, false);
});

test('parseFinance: a missing 매출/지출 block is flagged, not shown as zero', () => {
  const f = parseFinance(JSON.stringify({ month: '2026-11', revenue: null }));
  assert.equal(f.revenueMissing, true);
  assert.equal(f.expenseMissing, true);
  assert.deepEqual(f.revenue, []);
  assert.equal(f.fx, 24.7); // default when the server sent none
  assert.deepEqual(f.accounts, []);
  assert.deepEqual(f.months, []);
  assert.throws(() => parseFinance('not json'));
});

test('financeBrief keeps ₱ and ₩ apart', () => {
  const brief = financeBrief(parseFinance(JSON.stringify(FINANCE)), { accounts: true });
  assert.ok(brief.includes('- 지금 자금: ₱1,250,000.50 · ₩3,400,000 · USD 120.00'));
  assert.ok(brief.includes('- 이번 달 손익(매출−지출): ₱300,000.00 · -₩50,000'));
  assert.ok(brief.includes('- 계좌 BDO: ₱900,000.00'));
  assert.ok(brief.includes('₱와 ₩는 따로 말하고 절대 더하지 않음'));
  const empty = financeBrief(parseFinance('{}'));
  assert.ok(empty.includes('- 이번 달 매출: 없음'));
});

test('money formats like the admin pages', () => {
  assert.equal(money({ currency: 'PHP', amount: 1234.5 }), '₱1,234.50');
  assert.equal(money({ currency: 'KRW', amount: -1234.4 }), '-₩1,234');
  assert.equal(money({ currency: 'PHP', amount: -0.001 }), '₱0.00');
  assert.equal(money({ currency: 'PHP', amount: NaN }), '₱0.00');
});

const RECEIVABLES = {
  as_of: '2026-11-29 09:00:00',
  mode: 'receivables',
  receivables: {
    totals: {
      PHP: { b0: 7000, b30: 0, b60: 0, b90: 50000, total: 57000, not_arrived: 0, count: 3, oldest_days: 120 },
      KRW: { b0: 0, b30: 0, b60: 0, b90: 0, total: 0, not_arrived: 0, count: 0, oldest_days: 0 },
    },
    customers: [
      { customer_id: 7, name: '킹스푸드', name_en: 'Kings Food', PHP: { b0: 7000, b90: 50000, total: '57000', oldest_days: 120 }, oldest_days: 120 },
      { customer_id: 0, name: '번호 없음', PHP: { total: 10 } },
      { customer_id: 8, name: '다 받음', PHP: { total: 0 } },
    ],
    counts: { unpriced: '2' },
    other: { storage: { PHP: 1500 }, fcl: { KRW: 300000 } },
    grand_total: { PHP: 58500, KRW: 300000 },
    customer: null,
    items: [],
  },
};

test('parseReceivables: totals and customers with money owed only; extra dues read', () => {
  const r = parseReceivables(JSON.stringify(RECEIVABLES));
  assert.ok(r);
  assert.deepEqual(r.totals.map((t) => t.currency), ['PHP']); // ₩0 left out
  assert.equal(r.totals[0].aging.b90, 50000);
  assert.deepEqual(r.customers.map((c) => c.customerId), [7]);
  assert.equal(r.customers[0].byCurrency[0].aging.total, 57000);
  assert.equal(r.unpriced, 2);
  assert.deepEqual(r.extra, {
    storage: [{ currency: 'PHP', amount: 1500 }],
    fcl: [{ currency: 'KRW', amount: 300000 }],
    grandTotal: [
      { currency: 'PHP', amount: 58500 },
      { currency: 'KRW', amount: 300000 },
    ],
  });
  assert.equal(r.customer, null);
  const brief = receivablesBrief(r);
  assert.ok(brief.includes('- 화물 미수 합계: ₱57,000.00 (0~30일 ₱7,000.00 · 90일+ ₱50,000.00)'));
  assert.ok(brief.includes('- 전체 미수(화물+보관료+FCL, 재무상태표 미수금과 같은 기준): ₱58,500.00 · ₩300,000'));
  assert.ok(brief.includes('- 단가가 안 정해진 화물 2건'));
});

test('parseReceivables: an older server without grand_total gives extra = null; one customer has items', () => {
  const old = structuredClone(RECEIVABLES) as { receivables: Record<string, unknown> };
  delete old.receivables.grand_total;
  delete old.receivables.other;
  old.receivables.customer = { customer_id: 7, name: '킹스푸드', name_en: 'Kings Food' };
  old.receivables.items = [
    { shipment_id: 11, tracking_no: 'KF-1', voyage_code: 'DRY34', status: '배송완료', arrival_date: '2026-08-01', arrived: true, age_days: '120', currency: 'PHP', total: 50000, paid: 0, outstanding: 50000 },
    { shipment_id: 12, tracking_no: 'KF-2', currency: 'USD', arrived: 'yes', outstanding: 1 },
  ];
  const r = parseReceivables(JSON.stringify(old));
  assert.ok(r);
  assert.equal(r.extra, null);
  assert.equal(r.customer?.customerId, 7);
  assert.equal(r.items[0].ageDays, 120);
  assert.equal(r.items[1].currency, 'PHP'); // only KRW or PHP
  assert.equal(r.items[1].arrived, false); // only literal true
  const brief = receivablesBrief(r);
  assert.ok(!brief.includes('전체 미수'));
  assert.ok(brief.includes('- 킹스푸드 미수 화물 2건:'));
});

test('parseReceivables: the plain finance payload (old server) is null', () => {
  assert.equal(parseReceivables(JSON.stringify(FINANCE)), null);
  assert.equal(parseReceivables('{}'), null);
});
