import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { setCompanyConfig } from '../src/lib/company';
import { applyRateUpdate, compareServerTable, computeQuickQuote, quickQuoteAuto, quickQuoteText } from '../src/lib/quickQuote';
import type { PricingProfile } from '../src/lib/types';

// Made-up round test rates (not the owner's real ones — the repo is public).
const P: PricingProfile = {
  cbmOnce: 100000,
  kgOnce: 1000,
  cbmRegular: 90000,
  kgRegular: 800,
  exportDecl: 10000,
  koreaPickup: 20000,
  phDelivery: 5000,
  vatKoreaPct: 10,
  vatPhPct: 12,
  note: '',
  fclKrw: 0,
  fclVatIncluded: false,
  customerRates: [],
};
const ZERO: PricingProfile = { ...P, cbmOnce: 0, kgOnce: 0, cbmRegular: 0, kgRegular: 0, exportDecl: 0, koreaPickup: 0, phDelivery: 0 };

const noMixedLine = (t: string) => {
  for (const line of t.split('\n')) assert.ok(!(line.includes('₩') && line.includes('₱')), line);
};

test('CBM only: one-off rate, Korean VAT 10%, PH 12%, defaults filled in', () => {
  const q = computeQuickQuote({ cbm: 20 }, P);
  assert.equal(q.freight, 2_000_000);
  assert.equal(q.byWeight, false);
  assert.equal(q.koreaSupply, 2_000_000 + 10_000 + 20_000);
  assert.equal(q.koreaVatPct, 10);
  assert.equal(q.koreaVat, 203_000);
  assert.equal(q.phDelivery, 5_000);
  assert.equal(q.phVat, 600);
  assert.equal(q.destination, '필리핀');
  assert.equal(q.item, '');
  assert.equal(q.vatMode, 'korea');
  assert.deepEqual(q.missing, []);
});

test('W/M: the bigger of CBM and kg wins', () => {
  const light = computeQuickQuote({ cbm: 20, kg: 1000 }, P); // 1M by kg < 2M by CBM
  assert.equal(light.freight, 2_000_000);
  assert.equal(light.byWeight, false);
  const heavy = computeQuickQuote({ cbm: 2, kg: 900 }, P); // 900k by kg > 200k by CBM
  assert.equal(heavy.freight, 900_000);
  assert.equal(heavy.byWeight, true);
});

test('recurring uses the regular rates', () => {
  const q = computeQuickQuote({ cbm: 10, kg: 500, recurring: true }, P);
  assert.equal(q.rateCbm, 90_000);
  assert.equal(q.rateKg, 800);
  assert.equal(q.freight, 900_000);
  assert.equal(q.rateLabel, '정기 단가');
});

test('VAT modes: ph = 12% on both legs, none = no VAT, unknown = korea', () => {
  const ph = computeQuickQuote({ cbm: 1, vat_mode: 'ph' }, P);
  assert.equal(ph.koreaVatPct, 12);
  assert.equal(ph.phVatPct, 12);
  const none = computeQuickQuote({ cbm: 1, vat_mode: 'none' }, P);
  assert.equal(none.koreaVat, 0);
  assert.equal(none.phVat, 0);
  assert.equal(computeQuickQuote({ cbm: 1, vat_mode: 'weird' }, P).vatMode, 'korea');
});

test('bad input never produces NaN', () => {
  const q = computeQuickQuote({ cbm: -5, kg: 'abc', ph_delivery_override: 'x', fcl_count: 'z' }, P);
  assert.equal(q.cbm, 0);
  assert.equal(q.kg, null);
  assert.equal(q.fcl, 0);
  assert.equal(q.phDelivery, 5_000);
  assert.ok(Number.isFinite(q.koreaVat) && Number.isFinite(q.phVat));
  assert.equal(computeQuickQuote({ cbm: 1, ph_delivery_override: 35000 }, P).phDelivery, 35_000);
  // A broken saved list doesn't crash.
  assert.equal(computeQuickQuote({ cbm: 1, customer: 'x' }, { ...P, customerRates: null as unknown as [] }).customerSet, '');
});

test('text: ₩ and ₱ tables are separate and never added together', () => {
  const t = quickQuoteText({ cbm: 20, destination: ' 세부 ', item: '화장품' }, P);
  assert.ok(t.startsWith('⚡ 즉석 견적 — 서울 → 세부 · 화장품'));
  assert.ok(t.includes('| **한국 합계** | **₩2,030,000** | **₩203,000** | **₩2,233,000** |'));
  assert.ok(t.includes('| 현지 배송 (세부) | ₱5,000 | ₱600 | ₱5,600 |'));
  assert.ok(t.includes('(중량 미정)'));
  assert.ok(t.includes('※ 중량 미정'));
  assert.ok(t.includes('실중량 확인'));
  noMixedLine(t);
  const withKg = quickQuoteText({ cbm: 2, kg: 900 }, P);
  assert.ok(withKg.includes('해상운임 (kg 기준(900kg × ₩1,000))'));
  assert.ok(withKg.includes('※ W/M: CBM 기준과 kg 기준 중 큰 값으로 계산했습니다.'));
});

test('zero (unset) rates give the 단가 미설정 message, never a ₩0 quote', () => {
  const t = quickQuoteText({ cbm: 20 }, ZERO);
  assert.ok(t.includes('단가 미설정'), t);
  assert.ok(t.includes('설정 → 즉석 견적 단가'));
  assert.ok(t.includes('set_quote_rates'));
  assert.ok(!t.includes('₩0'));
  // kg given but its rate unset: still not computed (W/M would under-quote).
  const k = computeQuickQuote({ cbm: 2, kg: 900 }, { ...P, kgOnce: 0 });
  assert.deepEqual(k.missing, ['일회성 kg당 운임']);
  // Rates set but extras unset: quote shows, with a note.
  const extras = quickQuoteText({ cbm: 1 }, { ...ZERO, cbmOnce: 100000 });
  assert.ok(extras.includes('면장·한국 픽업·현지 배송 단가가 아직 0원(미설정)'));
});

test('the shipped defaults hold no real rates (all 0 except statutory VAT)', () => {
  const src = readFileSync(new URL('../src/lib/store.tsx', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('export const DEFAULT_PRICING'), src.indexOf('};', src.indexOf('export const DEFAULT_PRICING')));
  for (const k of ['cbmOnce', 'kgOnce', 'cbmRegular', 'kgRegular', 'exportDecl', 'koreaPickup', 'phDelivery', 'fclKrw']) {
    assert.match(block, new RegExp(`\\b${k}: 0,`), k);
  }
  assert.match(block, /customerRates: \[\]/);
});

test('a named customer uses its own rate set and says so', () => {
  const p = { ...P, customerRates: [{ customer: '○○상사', cbm: 80000, kg: 0, fcl: 0 }] };
  const q = computeQuickQuote({ cbm: 10, kg: 100, customer: '○○ 상사' }, p);
  assert.equal(q.rateCbm, 80_000);
  assert.equal(q.rateKg, 1_000); // kg left 0 → standard
  assert.equal(q.freight, 800_000);
  assert.equal(q.customerSet, '○○상사');
  assert.ok(q.rateLabel.startsWith('거래처 전용 단가(○○상사)'));
  const t = quickQuoteText({ cbm: 10, kg: 100, customer: '○○ 상사' }, p);
  assert.ok(t.includes('적용 단가: 거래처 전용 단가(○○상사)'));
  // Another customer → standard rates.
  assert.equal(computeQuickQuote({ cbm: 10, customer: '△△무역' }, p).rateCbm, 100_000);
});

test('FCL: VAT excluded adds VAT on top; VAT included keeps the stated price as the total', () => {
  const ex = computeQuickQuote({ cbm: 0, fcl_count: 2 }, { ...P, fclKrw: 1_000_000, fclVatIncluded: false });
  assert.equal(ex.freight, 2_000_000);
  assert.equal(ex.koreaVat, (2_000_000 + 30_000) * 0.1);
  const t = quickQuoteText({ cbm: 0, fcl_count: 2 }, { ...P, fclKrw: 1_000_000 });
  assert.ok(t.includes('| 해상운임 (FCL 2대 × ₩1,000,000) | ₩2,000,000 | ₩200,000 | ₩2,200,000 |'), t);
  noMixedLine(t);
  const inc = computeQuickQuote({ cbm: 0, fcl_count: 1 }, { ...P, fclKrw: 1_100_000, fclVatIncluded: true });
  assert.equal(Math.round(inc.freight), 1_000_000);
  const ti = quickQuoteText({ cbm: 0, fcl_count: 1 }, { ...P, fclKrw: 1_100_000, fclVatIncluded: true });
  assert.ok(ti.includes('| 해상운임 (FCL 1대 × ₩1,100,000 부가세 포함) | ₩1,000,000 | ₩100,000 | ₩1,100,000 |'), ti);
  // Customer FCL override, and unset FCL → 미설정.
  const own = computeQuickQuote({ cbm: 0, fcl_count: 1, customer: '○○상사' }, { ...P, fclKrw: 1_000_000, customerRates: [{ customer: '○○상사', cbm: 0, kg: 0, fcl: 900_000 }] });
  assert.equal(own.freight, 900_000);
  assert.ok(quickQuoteText({ cbm: 0, fcl_count: 1 }, P).includes('단가 미설정 — FCL 컨테이너 운임'));
});

const SERVER_OK = {
  ok: true,
  as_of: '2026-11-30 10:00:00',
  kind: 'dry',
  customer: '○○상사',
  rate_source: '고객 계약단가',
  rates: { per_kg: 900, per_cbm: 150000, currency: 'KRW' },
  basis: '드라이: CBM기준 3m3 x 150,000원 = 450,000원',
  min_charge_note: null,
  extra_lines: [{ label: '세부 배송비', amount: 9000, currency: 'PHP' }],
  totals: [
    { currency: 'KRW', amount: 450000 },
    { currency: 'PHP', amount: 9000 },
  ],
  warnings: ['부가세·면장·한국 픽업은 이 금액에 들어 있지 않습니다.'],
};

function stubFetch(fn: (url: string, init?: RequestInit) => Promise<Response>) {
  const orig = globalThis.fetch;
  globalThis.fetch = fn as typeof fetch;
  return () => {
    globalThis.fetch = orig;
  };
}

test('server preview: parsed, labelled KF 서버, currencies on separate lines', async () => {
  setCompanyConfig('https://kf.example/backend/api/dorothy_report.php', 'tok');
  let seen = '';
  let header = '';
  const restore = stubFetch(async (url, init) => {
    seen = url;
    header = String((init?.headers as Record<string, string>)['X-Dorothy-Token']);
    return new Response(JSON.stringify(SERVER_OK), { status: 200 });
  });
  try {
    const t = await quickQuoteAuto({ cbm: 3, kg: null, customer: '○○상사', destination: '세부' }, P);
    assert.ok(seen.includes('mode=quote_preview') && seen.includes('kind=dry') && seen.includes('cbm=3'), seen);
    assert.ok(!seen.includes('kg='), 'a missing kg is never sent as a guess');
    assert.equal(header, 'tok');
    assert.ok(t.includes('운임 기준: KF 서버(고객 계약단가 · ○○상사) · 2026-11-30 10:00:00 기준'), t);
    assert.ok(t.includes('| 원화 | ₩450,000 |'));
    assert.ok(t.includes('| 페소 | ₱9,000 |'));
    assert.ok(t.includes('실중량 확인'));
    noMixedLine(t);
  } finally {
    restore();
    setCompanyConfig('', '');
  }
});

test('server down or not deployed → phone rates, labelled 폰 저장 단가(서버 연결 안 됨)', async () => {
  setCompanyConfig('https://kf.example/backend/api/dorothy_report.php', 'tok');
  let restore = stubFetch(async () => {
    throw new Error('offline');
  });
  try {
    const t = await quickQuoteAuto({ cbm: 20 }, P);
    assert.ok(t.includes('운임 기준: 폰 저장 단가(서버 연결 안 됨)'), t);
    assert.ok(t.includes('₩2,233,000'));
  } finally {
    restore();
  }
  // An old server ignores mode=quote_preview and returns its report: not a quote → fallback too.
  restore = stubFetch(async () => new Response(JSON.stringify({ ok: true, as_of: 'x', voyages: [] }), { status: 200 }));
  try {
    assert.ok((await quickQuoteAuto({ cbm: 20 }, P)).includes('폰 저장 단가(서버 연결 안 됨)'));
  } finally {
    restore();
    setCompanyConfig('', '');
  }
  // Not connected at all; and FCL always uses the phone.
  const deps = { configured: () => false, preview: async () => SERVER_OK };
  assert.ok((await quickQuoteAuto({ cbm: 20 }, P, deps)).includes('운임 기준: 폰 저장 단가\n'));
  const fcl = await quickQuoteAuto({ cbm: 0, fcl_count: 1 }, { ...P, fclKrw: 1_000_000 }, { configured: () => true, preview: async () => SERVER_OK });
  assert.ok(fcl.includes('FCL 1대'));
  // Server has only its default table but the phone has this customer's own rates → phone customer rates.
  const p = { ...P, customerRates: [{ customer: '○○상사', cbm: 80000, kg: 0, fcl: 0 }] };
  const own = await quickQuoteAuto({ cbm: 1, customer: '○○상사' }, p, { configured: () => true, preview: async () => ({ ...SERVER_OK, rate_source: '기본 요금표' }) });
  assert.ok(own.includes('폰 저장 거래처 단가'), own);
  // Ambiguous customer → asks which one, no numbers.
  const amb = await quickQuoteAuto({ cbm: 1, customer: '거래처' }, P, { configured: () => true, preview: async () => ({ ok: true, ambiguous: true, candidates: ['거래처A', '거래처B'] }) });
  assert.ok(amb.includes('거래처A, 거래처B') && !amb.includes('₩'));
});

test('set_quote_rates: old → new preview, untouched fields stay, customer rows added/removed', () => {
  const { next, changes } = applyRateUpdate(ZERO, { cbm_once: 120000, kg_once: null, fcl_krw: 2_000_000, fcl_vat_included: false });
  assert.equal(next.cbmOnce, 120_000);
  assert.equal(next.kgOnce, 0);
  assert.deepEqual(changes, ['일회성 CBM당: 미설정 → ₩120,000', 'FCL 1대: 미설정 → ₩2,000,000']);
  assert.equal(ZERO.cbmOnce, 0, 'input not mutated');
  const same = applyRateUpdate(next, { cbm_once: 120000 });
  assert.deepEqual(same.changes, []);
  const c = applyRateUpdate(P, { customer: '○○상사', customer_cbm: 80000 });
  assert.deepEqual(c.next.customerRates, [{ customer: '○○상사', cbm: 80000, kg: 0, fcl: 0 }]);
  assert.deepEqual(c.changes, ['거래처 ○○상사(새로 추가): CBM당 미설정 → ₩80,000']);
  assert.deepEqual(P.customerRates, []);
  const upd = applyRateUpdate(c.next, { customer: '○○상사', customer_kg: 700 });
  assert.equal(upd.next.customerRates.length, 1);
  assert.equal(upd.next.customerRates[0].kg, 700);
  const rm = applyRateUpdate(upd.next, { customer: '○○상사', remove_customer: true });
  assert.deepEqual(rm.next.customerRates, []);
  // Peso for PH delivery only.
  assert.deepEqual(applyRateUpdate(ZERO, { ph_delivery: 3000 }).changes, ['현지 배송 기본: 미설정 → ₱3,000']);
  // Negative / garbage ignored.
  assert.deepEqual(applyRateUpdate(ZERO, { cbm_once: -1, kg_once: 'x' as unknown as number }).changes, []);
});

test('settings comparison marks phone values that differ from the KF default table', () => {
  const rows = compareServerTable(P, { dryKg: 1200, dryCbm: 100000, dryCurrency: 'KRW', frozenKg: 50, airKg: 9000, asOf: '' });
  assert.deepEqual(rows.map((r) => [r.label, r.differs]), [
    ['드라이 CBM당(폰: 일회성)', false],
    ['드라이 kg당(폰: 일회성)', true],
    ['냉동 kg당', false],
    ['항공 kg당', false],
  ]);
  assert.equal(compareServerTable(ZERO, { dryKg: 1200, dryCbm: null, dryCurrency: 'KRW', frozenKg: null, airKg: null, asOf: '' })[0].phone, '미설정');
});

test('cargo kind: airfood maps to the server kind air_food; frozen/air never use the phone sea rates', async () => {
  let kind = '';
  await quickQuoteAuto({ cbm: 0, kg: 5, cargo_kind: 'airfood' }, P, {
    configured: () => true,
    preview: async (q) => {
      kind = q.kind;
      return { ...SERVER_OK, kind: 'air_food', totals: [{ currency: 'KRW', amount: 65000 }] };
    },
  });
  assert.equal(kind, 'air_food');
  const off = await quickQuoteAuto({ cbm: 1, kg: 5, cargo_kind: 'frozen' }, P, { configured: () => false, preview: async () => SERVER_OK });
  assert.ok(off.includes('회사 서버') && !off.includes('₩'), off);
});
