import assert from 'node:assert/strict';
import { test } from 'node:test';

import { computeItemized, itemizedText } from '../src/lib/quickQuote';

test('품목별 큰 값 합산이 기본, 전체 중량·CBM·R.T.도 계산', () => {
  const r = computeItemized(
    [
      { name: 'A 골조', kg: 1392.54, cbm: 2.1 },
      { name: 'B 판넬', kg: 600, cbm: 7.62 },
    ],
    900,
    260000,
  );
  assert.equal(r.lines[0].applied, 1253286); // 1392.54×900 > 2.1×260000
  assert.equal(r.lines[0].basis, '중량');
  assert.equal(r.lines[1].applied, 1981200); // 7.62×260000
  assert.equal(r.lines[1].basis, 'CBM');
  assert.equal(r.itemMaxTotal, 1253286 + 1981200);
  assert.equal(r.weightTotal, Math.round(1992.54 * 900));
  assert.equal(r.cbmTotal, Math.round(9.72 * 260000));
  assert.equal(r.rtTotal, Math.max(r.weightTotal, r.cbmTotal));
  assert.ok(r.itemMaxTotal >= r.rtTotal);
});

test('단가가 없으면 지어내지 않음, 통화 기호 하나만', () => {
  assert.match(itemizedText({ items: [{ name: 'x', kg: 1, cbm: 1 }], rate_kg: 0, rate_cbm: 0, currency: 'KRW' }), /단가가 없어요/);
  const t = itemizedText({ items: [{ name: 'x', kg: 10, cbm: 1 }], rate_kg: 900, rate_cbm: 260000, currency: 'KRW' });
  assert.ok(t.includes('₩') && !t.includes('₱'));
  assert.match(t, /품목별 큰 값 합산/);
});
