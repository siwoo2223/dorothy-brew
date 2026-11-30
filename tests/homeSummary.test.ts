import assert from 'node:assert/strict';
import { test } from 'node:test';

import { financeBrief, money, parseFinance, parseReceivables, receivablesBrief } from '../src/lib/homeSummary';

const NOV29 = new Date(2026, 10, 29, 10, 0);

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
  const brief = financeBrief(parseFinance(JSON.stringify(FINANCE)), { accounts: true, now: NOV29 });
  assert.ok(brief.includes('- 지금 자금: ₱1,250,000.50 · ₩3,400,000 · USD 120.00'));
  assert.ok(brief.includes('- 이번 달 손익(매출−지출): ₱300,000.00 · -₩50,000'));
  assert.ok(brief.includes('- 계좌 BDO: ₱900,000.00'));
  assert.ok(brief.includes('₱와 ₩는 따로 말하고 절대 더하지 않음'));
  // A real empty month (the server computed it and found nothing) is '없음'.
  const empty = financeBrief(
    parseFinance(JSON.stringify({ month: '2026-11', funds: {}, revenue: {}, expense: [], net: { PHP: 0 }, cash_in_out: { income: {}, expense: {} }, expense_by_category: { PHP: [], KRW: [] }, months: [] })),
    { now: NOV29 },
  );
  assert.ok(empty.includes('- 이번 달 매출: 없음'));
  assert.ok(empty.includes('- 이번 달 지출: 없음'));
  assert.ok(!empty.includes('못 불러왔어요'));
});

test('financeBrief: a failed server section says 못 불러왔어요, never 없음', () => {
  // What dorothy_finance.php sends when section() throws: {error}, null, and net {PHP:null,KRW:null}.
  const failed = {
    as_of: '2026-11-29 09:00:00',
    month: '2026-11',
    funds: { error: 'unavailable' },
    accounts: [],
    cash_in_out: { error: 'SQLSTATE[HY000]' },
    revenue: null,
    expense: null,
    net: { PHP: null, KRW: null },
    expense_by_category: { error: 'x' },
    months: [{ ym: '2026-10', revenue: null, expense: null, net: null }, { ym: '2026-11', revenue: { PHP: 5 }, expense: { PHP: 1 }, net: { PHP: 4, KRW: 0 } }],
  };
  const f = parseFinance(JSON.stringify(failed));
  assert.equal(f.fundsMissing, true);
  assert.equal(f.revenueMissing, true);
  assert.equal(f.expenseMissing, true);
  assert.equal(f.netMissing, true);
  assert.equal(f.depositsMissing, true);
  assert.equal(f.withdrawalsMissing, true);
  assert.equal(f.categoriesMissing, true);
  assert.equal(f.months[0].netMissing, true);
  assert.equal(f.months[1].netMissing, false);
  const brief = financeBrief(f, { now: NOV29 });
  const fail = '못 불러왔어요(서버 계산 실패 — 숫자를 말하지 말 것)';
  assert.ok(brief.includes(`- 지금 자금: ${fail}`));
  assert.ok(brief.includes(`- 이번 달 매출: ${fail}`));
  assert.ok(brief.includes(`- 이번 달 지출: ${fail}`));
  assert.ok(brief.includes(`- 이번 달 손익(매출−지출): ${fail}`));
  assert.ok(brief.includes(`- 이번 달 통장 입금: ${fail} / 출금: ${fail}`));
  assert.ok(brief.includes('2026-10 못 불러옴 / 2026-11 ₱4.00 · ₩0'));
  assert.ok(!/: 없음/.test(brief));
  // A whole-months failure
  const noMonths = financeBrief(parseFinance(JSON.stringify({ ...failed, months: { error: 'x' } })), { now: NOV29 });
  assert.ok(noMonths.includes(`- 월별 손익: ${fail}`));
});

test('financeBrief: an ym payload is labelled with its month; funds stays 지금 자금', () => {
  const oct = financeBrief(parseFinance(JSON.stringify({ ...FINANCE, month: '2026-10' })), { now: NOV29 });
  assert.ok(oct.includes('- 2026-10 매출: ₱500,000.00 · ₩1,000,000'));
  assert.ok(oct.includes('- 2026-10 손익(매출−지출)'));
  assert.ok(oct.includes('- 2026-10 통장 입금'));
  assert.ok(oct.includes('- 지금 자금: ₱1,250,000.50'));
  assert.ok(!oct.includes('이번 달'));
  // The same payload read in December is no longer '이번 달' either.
  const dec = financeBrief(parseFinance(JSON.stringify(FINANCE)), { now: new Date(2026, 11, 2, 10, 0) });
  assert.ok(dec.includes('- 2026-11 매출'));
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
      { customer_id: 7, name: '○○상사', name_en: 'Sample Trading', PHP: { b0: 7000, b90: 50000, total: '57000', oldest_days: 120 }, oldest_days: 120 },
      { customer_id: 0, name: '번호 없음', PHP: { total: 10 } },
      { customer_id: 8, name: '다 받음', PHP: { total: 0 } },
    ],
    counts: { unpriced: '2' },
    // Exact server shape: storage carries a fixed KRW 0.0 and a contract count, FCL a bill count.
    other: { storage: { PHP: 1500, KRW: 0.0, contracts: 3 }, fcl: { PHP: 0.0, KRW: 300000, bills: 2 } },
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
    storageMissing: false,
    fclMissing: false,
    grandTotalMissing: false,
  });
  assert.equal(r.customer, null);
  const brief = receivablesBrief(r);
  assert.ok(brief.includes('- 화물 미수 합계: ₱57,000.00 (0~30일 ₱7,000.00 · 90일+ ₱50,000.00)'));
  assert.ok(brief.includes('- 전체 미수(화물+보관료+FCL, 재무상태표 미수금과 같은 기준): ₱58,500.00 · ₩300,000'));
  assert.ok(brief.includes('- 단가가 안 정해진 화물 2건'));
  assert.ok(brief.includes('- 그 밖에 보관료 미수 ₱1,500.00 · FCL 미수 ₩300,000'));
  assert.ok(!/contracts|bills/.test(brief));
});

test('parseReceivables: a failed storage/FCL part says 못 불러왔어요, not 없음', () => {
  const bad = structuredClone(RECEIVABLES) as { receivables: Record<string, unknown> };
  bad.receivables.other = { storage: { error: 'storage_unavailable' }, fcl: { PHP: 0.0, KRW: 0.0, bills: 0 } };
  bad.receivables.grand_total = null;
  const r = parseReceivables(JSON.stringify(bad));
  assert.ok(r?.extra);
  assert.equal(r.extra.storageMissing, true);
  assert.equal(r.extra.fclMissing, false);
  assert.equal(r.extra.grandTotalMissing, true);
  assert.deepEqual(r.extra.fcl, []);
  const brief = receivablesBrief(r);
  assert.ok(brief.includes('보관료 미수 못 불러왔어요'));
  assert.ok(brief.includes('FCL 미수 없음'));
  assert.ok(brief.includes('재무상태표 미수금과 같은 기준): 못 불러왔어요'));
});

test('parseReceivables: an older server without grand_total gives extra = null; one customer has items', () => {
  const old = structuredClone(RECEIVABLES) as { receivables: Record<string, unknown> };
  delete old.receivables.grand_total;
  delete old.receivables.other;
  old.receivables.customer = { customer_id: 7, name: '○○상사', name_en: 'Sample Trading' };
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
  assert.ok(brief.includes('- ○○상사 미수 화물 2건:'));
});

test('parseReceivables: the plain finance payload (old server) is null', () => {
  assert.equal(parseReceivables(JSON.stringify(FINANCE)), null);
  assert.equal(parseReceivables('{}'), null);
});
