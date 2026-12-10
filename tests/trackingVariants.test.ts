// 2026-12-10 #226 사진 속 조회번호 표기가 회사 기록과 다를 때.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cargoSuffix, quoteNotFound, trackingVariants } from '../src/lib/trackingVariants';

test('trackingVariants: DRY-2636M-C292 → DRY36-C292 먼저', () => {
  const v = trackingVariants('DRY-2636M-C292');
  assert.equal(v[0], 'DRY36-C292');
  assert.ok(v.includes('DRY2636-C292'));
  assert.ok(!v.includes('DRY-2636M-C292'));
  assert.ok(v.length <= 4);
});

test('trackingVariants: 이미 회사 표기면 자기 자신은 빠짐', () => {
  assert.ok(!trackingVariants('DRY36-C292').includes('DRY36-C292'));
  assert.deepEqual(trackingVariants(''), []);
  assert.equal(trackingVariants('frz-1712-c05')[0], 'FROZEN12-C05');
});

test('cargoSuffix', () => {
  assert.equal(cargoSuffix('DRY-2636M-C292'), 'C292');
  assert.equal(cargoSuffix('abc'), '');
});

test('quoteNotFound: 못 찾음만 참, 단가 미설정·정상은 거짓', () => {
  assert.equal(quoteNotFound(JSON.stringify({ ok: true, found: false, message: '해당 조회번호의 화물을 찾지 못했습니다.' })), true);
  assert.equal(quoteNotFound(JSON.stringify({ ok: true, found: false, message: '금액을 계산하지 못했습니다(단가 미설정일 수 있음).' })), false);
  assert.equal(quoteNotFound(JSON.stringify({ ok: true, found: true })), false);
  assert.equal(quoteNotFound('not json'), false);
});
