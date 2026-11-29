import assert from 'node:assert/strict';
import { test } from 'node:test';

import { computeQuickQuote, quickQuoteText } from '../src/lib/quickQuote';
import type { PricingProfile } from '../src/lib/types';

// The owner's default rates (store.tsx DEFAULT_PRICING), written out so a change there doesn't silently move these numbers.
const P: PricingProfile = {
  cbmOnce: 300000,
  kgOnce: 1500,
  cbmRegular: 270000,
  kgRegular: 1400,
  exportDecl: 50000,
  koreaPickup: 135000,
  phDelivery: 20000,
  vatKoreaPct: 10,
  vatPhPct: 12,
  note: '',
};

test('CBM only: one-off rate, Korean VAT 10%, PH 12%, defaults filled in', () => {
  const q = computeQuickQuote({ cbm: 20 }, P);
  assert.equal(q.freight, 6_000_000);
  assert.equal(q.byWeight, false);
  assert.equal(q.koreaSupply, 6_000_000 + 50_000 + 135_000);
  assert.equal(q.koreaVatPct, 10);
  assert.equal(q.koreaVat, 618_500);
  assert.equal(q.phDelivery, 20_000);
  assert.equal(q.phVat, 2_400);
  assert.equal(q.destination, '필리핀');
  assert.equal(q.item, '');
  assert.equal(q.vatMode, 'korea');
});

test('W/M: the bigger of CBM and kg wins', () => {
  const light = computeQuickQuote({ cbm: 20, kg: 3000 }, P); // 4.5M by kg < 6M by CBM
  assert.equal(light.freight, 6_000_000);
  assert.equal(light.byWeight, false);
  const heavy = computeQuickQuote({ cbm: 2, kg: 900 }, P); // 1.35M by kg > 0.6M by CBM
  assert.equal(heavy.freight, 1_350_000);
  assert.equal(heavy.byWeight, true);
});

test('recurring uses the regular rates', () => {
  const q = computeQuickQuote({ cbm: 10, kg: 500, recurring: true }, P);
  assert.equal(q.rateCbm, 270_000);
  assert.equal(q.rateKg, 1_400);
  assert.equal(q.freight, 2_700_000);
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
  const q = computeQuickQuote({ cbm: -5, kg: 'abc', ph_delivery_override: 'x' }, P);
  assert.equal(q.cbm, 0);
  assert.equal(q.kg, null);
  assert.equal(q.phDelivery, 20_000);
  assert.ok(Number.isFinite(q.koreaVat) && Number.isFinite(q.phVat));
  assert.equal(computeQuickQuote({ cbm: 1, ph_delivery_override: 35000 }, P).phDelivery, 35_000);
});

test('text: ₩ and ₱ tables are separate and never added together', () => {
  const t = quickQuoteText({ cbm: 20, destination: ' 세부 ', item: '화장품' }, P);
  assert.ok(t.startsWith('⚡ 즉석 견적 — 서울 → 세부 · 화장품'));
  assert.ok(t.includes('| **한국 합계** | **₩6,185,000** | **₩618,500** | **₩6,803,500** |'));
  assert.ok(t.includes('| 현지 배송 (세부) | ₱20,000 | ₱2,400 | ₱22,400 |'));
  assert.ok(t.includes('(중량 미정)'));
  assert.ok(t.includes('※ 중량 미정'));
  // No line mixes the two currencies.
  for (const line of t.split('\n')) assert.ok(!(line.includes('₩') && line.includes('₱')), line);
  const withKg = quickQuoteText({ cbm: 2, kg: 900 }, P);
  assert.ok(withKg.includes('해상운임 (kg 기준(900kg × ₩1,500))'));
  assert.ok(withKg.includes('※ W/M: CBM 기준과 kg 기준 중 큰 값으로 계산했습니다.'));
});
