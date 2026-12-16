// 매일 아침 구매 파일: 주기 판정, 모르는 값은 '미정', 온전하지 않은 자료는 거절. 값은 모두 지어낸 것.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildPurchaseDaily, cycleOf, parseLots, priceOf, PURCHASE_DOC_ID, type PurchaseLot } from '../src/lib/purchaseDaily';

let seq = 0;
const lot = (p: Partial<PurchaseLot>): PurchaseLot => ({
  id: ++seq, date: '2026-12-09', item: '물건', spec: '', label: p.item ?? '물건', group: p.label ?? p.item ?? '물건', qty: 1, unit: '개', unit_cost: null, total_cost: null, currency: 'KRW', voyage: '', mode: '',
  logistics_php: null, price_php: null, price_kind: 'none', opening: false, first_sale: null, ...p,
});
const onDates = (item: string, dates: string[]) => dates.map((date) => lot({ item, date }));

test('주기 판정', () => {
  const c = (d: string[], today = '2026-12-16') => cycleOf('x', onDates('x', d), today);
  const weekly = c(['2026-11-25', '2026-12-02', '2026-12-09']);
  assert.equal(weekly.verdict, '매주 수요일');
  assert.equal(weekly.next, '2026-12-16');
  // 한 주 빠져도 매주 사는 물건으로 본다
  const skip = c(['2026-10-07', '2026-10-14', '2026-10-21', '2026-10-28', '2026-11-11', '2026-11-18']);
  assert.equal(skip.verdict, '대체로 매주 수요일');
  assert.equal(skip.next, '2026-11-25');
  assert.equal(c(['2026-07-31', '2026-09-17', '2026-10-13', '2026-12-04']).verdict, '불규칙 (26~52일)');
  const two = c(['2026-09-01', '2026-10-01']);
  assert.match(two.verdict, /2번뿐.*이미 지남/);
  assert.equal(two.firm, false);
  assert.equal(c(['2026-12-09', '2026-12-09']).verdict, '1번만 구매');
});

test('기초재고 줄·산 날보다 먼저 팔린 줄은 주기에서 뺌', () => {
  const c = cycleOf('x', [lot({ date: '2026-08-01', opening: true }), lot({ date: '2026-12-01', first_sale: '2026-11-01' }), lot({ date: '2026-12-09' })], '2026-12-16');
  assert.deepEqual(c.dates, ['2026-12-09']);
});

test('파일: 시트 5장, 모르는 값은 미정, 보관함에는 늘 같은 문서', () => {
  const lots = [...['2026-12-02', '2026-11-25'].map((date) => lot({ item: '가 1L', label: '가', group: '가 묶음', date })), lot({ item: '가1L', label: '가', group: '가 묶음', logistics_php: 12.345, price_php: 150, price_kind: 'sold', qty: 10 }), lot({ item: '새 물건', date: '2026-12-15' })];
  const d = buildPurchaseDaily(lots, '2026-12-16', '2026-12-16 08:00(마닐라)');
  assert.deepEqual(d.sheets.map((s) => s.name), ['구매주기', '품목별주기', '날짜별구매', '구매목록', '안내']);
  assert.equal(d.doc.id, PURCHASE_DOC_ID);
  assert.deepEqual(d.items.map((c) => c.name), ['가', '새 물건']);
  const list = d.sheets[3];
  assert.deepEqual(list.rows.map((r) => r[0]), ['2026-11-25', '2026-12-02', '2026-12-09', '2026-12-15']);
  assert.equal(list.rows[0][7], '미정'); // 구매가
  assert.equal(list.rows[0][11], '미정');
  assert.equal(list.rows[0][12], '미정');
  assert.equal(list.rows[2][11], 12.35);
  for (const s of d.sheets) for (const r of s.rows) assert.equal(r.length, s.headers.length, s.name);
  assert.match(d.text, /^매입 4줄 · 마지막 구매 12\/15\(화\) · 살 때가 된 묶음 1개/);
  assert.match(d.text, /가 묶음: 12\/16\(수\) 오늘 · 매주 수요일/);
  assert.match(d.text, /물류비 미정 3줄 · 판매가 미정 3줄/);
});

test('온전하지 않은 응답은 거절(옛 파일을 빈 것으로 덮지 않음), 물류비 0은 모름', () => {
  const row = { id: 1, date: '2026-12-09', item: 'a', qty: 2, logistics_php: 0, price_php: 5, price_kind: 'sold' };
  const ok = parseLots({ ok: true, count: 1, lots: [row] });
  assert.equal(ok.lots[0].logistics_php, null);
  assert.equal(ok.lots[0].price_php, 5);
  assert.deepEqual([ok.lots[0].label, ok.lots[0].group], ['a', 'a']); // 서버가 묶은 이름을 안 주면 적힌 이름
  assert.throws(() => parseLots({ ok: false, message: '없음' }), /못 읽었어요/);
  assert.throws(() => parseLots({ ok: true, count: 0, lots: [] }), /온전하지/);
  assert.throws(() => parseLots({ ok: true, count: 2, lots: [row] }), /온전하지/);
  assert.throws(() => parseLots({ ok: true, count: 1, lots: [{ ...row, date: '' }] }), /온전하지/);
  assert.throws(() => parseLots({ ok: true, count: 1, lots: [{ ...row, qty: null }] }), /온전하지/);
});

test('구매가: 개↔박스는 1개당으로 맞추고, 통화가 다르거나 입수를 모르면 비교 안 함', () => {
  const p = (a: Partial<PurchaseLot>, b: Partial<PurchaseLot>) => priceOf([lot({ date: '2026-10-01', ...a }), lot({ date: '2026-12-01', ...b })]);
  const up = p({ unit_cost: 1000 }, { unit_cost: 1200 });
  assert.equal(Math.round(up.change! * 100), 20);
  assert.equal(up.memo, '');
  const box = p({ unit_cost: 1400 }, { unit_cost: 123200, unit: '박스', spec: '100 / 80입' });
  assert.equal(box.last, 123200);
  assert.equal(Math.round(box.change! * 1000), 100);
  assert.match(box.memo, /1개당 ₩1,400 → ₩1,540 \(80입\).*부가세/);
  const unknown = p({ unit_cost: 1400 }, { unit_cost: 123200, unit: 'box' });
  assert.equal(unknown.change, null);
  assert.match(unknown.memo, /비교 안 함/);
  const cur = p({ unit_cost: 3000, currency: 'PHP' }, { unit_cost: 33000 });
  assert.equal(cur.prev, null);
  assert.equal(cur.change, null);
  assert.equal(priceOf([lot({})]).last, null);
});

test('같은 날 여러 줄은 수량 가중 평균, 원화·페소 합계는 따로', () => {
  const lots = [lot({ unit_cost: 100, qty: 1, total_cost: 100 }), lot({ unit_cost: 200, qty: 3, total_cost: 600 }), lot({ item: '나', unit_cost: 50, qty: 2, total_cost: 100, currency: 'PHP' })];
  assert.equal(priceOf(lots.slice(0, 2)).last, 175);
  const d = buildPurchaseDaily(lots, '2026-12-16', 'x');
  assert.deepEqual(d.sheets[2].rows[0].slice(4, 6), [700, 100]);
});
