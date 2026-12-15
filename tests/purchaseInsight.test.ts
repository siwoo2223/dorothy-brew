// 구매팀 분석: 구매 주기·다음 구매일·단가 변화·실을 항차·공급사 합계(₩·₱ 따로), 서버 행 바꾸기. 가짜 자료만, 네트워크 없음.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadPurchaseData, toPurchases, toSales, toVoyages, type FetchRows } from '../src/lib/purchaseData';
import { analyzePurchases, insightText, isIrregular, kindOf, median, normCurrency, normItem, pickVoyage, type PurchaseLine, type VoyageSlot } from '../src/lib/purchaseInsight';

const TODAY = '2026-12-15'; // 화요일

const VOYAGES: VoyageSlot[] = [
  { code: 'FROZEN90', mode: 'FROZEN', departure: '2026-12-01', arrival: '2026-12-08' },
  { code: 'FROZEN91', mode: 'FROZEN', departure: '2027-01-08', arrival: '2027-01-15' },
  { code: 'FROZEN92', mode: 'FROZEN', departure: '2027-01-22', arrival: '2027-01-29' },
  { code: 'AIR80', mode: 'AIR', departure: '2026-12-16', arrival: '2026-12-17' },
  { code: 'AIR81', mode: 'AIR', departure: '2026-12-23', arrival: '2026-12-24' },
  { code: 'DRY50', mode: 'DRY', departure: '2026-12-22', arrival: '2027-01-12' },
  { code: 'DRY51', mode: 'DRY', departure: '2026-12-29', arrival: '2027-01-19' },
];

const P = (o: Partial<PurchaseLine> & { date: string; item: string }): PurchaseLine => ({ currency: 'KRW', ...o });

const PURCHASES: PurchaseLine[] = [
  // 2주마다, 마지막에 단가 +11.5%, 지난번 냉동 항차에 실음
  P({ date: '2026-11-03', item: '고등어 10kg', supplier: '가나수산', qty: 100, unitPrice: 26000, voyages: ['FROZEN89'] }),
  P({ date: '2026-11-17', item: '고등어 10kg', supplier: '가나수산', qty: 100, unitPrice: 26000, voyages: ['FROZEN90'] }),
  P({ date: '2026-12-01', item: '고등어  10KG', supplier: '가나수산', qty: 60, unitPrice: 29000 }),
  P({ date: '2026-12-01', item: '고등어 10kg', supplier: '가나수산', qty: 40, unitPrice: 29000, fxKrwPerPhp: 24 }), // 나눠 싣기로 쪼개진 같은 매입
  // 들쭉날쭉
  P({ date: '2026-10-01', item: '상온 소스 1L', supplier: '다라식품', qty: 10, amount: 50000 }),
  P({ date: '2026-10-05', item: '상온 소스 1L', supplier: '다라식품', qty: 10, amount: 50000 }),
  P({ date: '2026-11-20', item: '상온 소스 1L', supplier: '다라식품', qty: 10, amount: 50000 }),
  P({ date: '2026-11-25', item: '상온 소스 1L', supplier: '다라식품', qty: 10, amount: 50000 }),
  // 한 번만
  P({ date: '2026-10-12', item: '물티슈 70매', supplier: '마바상사', qty: 160, unitPrice: 13000 }),
  // 우유(이름으로 항공 추정), 주 1회
  P({ date: '2026-12-01', item: '바나나우유 200ml', supplier: '사아유업', qty: 20, unitPrice: 1000 }),
  P({ date: '2026-12-08', item: '바나나우유 200ml', supplier: '사아유업', qty: 20, unitPrice: 1000 }),
  // 같은 공급사에서 ₱로도 산 품목
  P({ date: '2026-11-10', item: '라면 멀티팩', supplier: '마바상사', qty: 5, unitPrice: 300, currency: 'PHP' }),
  P({ date: '2026-12-10', item: '라면 멀티팩', supplier: '마바상사', qty: 5, unitPrice: 330, currency: 'PHP' }),
  // 날짜·이름 없는 줄은 버림
  P({ date: '', item: '빈 날짜' }),
  P({ date: '2026-12-01', item: '  ' }),
];

test('작은 도구: 중앙값·들쭉날쭉·품목 열쇠·통화 이름', () => {
  assert.equal(median([14, 14]), 14);
  assert.equal(median([4, 46, 5]), 5);
  assert.equal(median([]), null);
  assert.equal(isIrregular([4, 46, 5]), true);
  assert.equal(isIrregular([14, 14, 15]), false);
  assert.equal(isIrregular([4, 46]), false); // 간격 3개 미만은 판단 안 함
  assert.equal(normItem('고등어  10KG'), normItem('고등어 10kg'));
  assert.equal(normCurrency('원'), 'KRW');
  assert.equal(normCurrency('₱'), 'PHP');
  assert.equal(normCurrency('php'), 'PHP');
});

test('종류: 지난번 항차 → 서버 분류 → 이름(추정) → 드라이', () => {
  assert.deepEqual(kindOf('소스', undefined, ['FROZEN21', 'FROZEN22', 'DRY3']), { kind: 'frozen', from: 'voyage' });
  assert.deepEqual(kindOf('고등어', '드라이', []), { kind: 'dry', from: 'category' });
  assert.deepEqual(kindOf('냉동 고등어', undefined, []), { kind: 'frozen', from: 'name' });
  assert.deepEqual(kindOf('바나나우유', undefined, []), { kind: 'air', from: 'name' });
  assert.deepEqual(kindOf('불닭 치즈 라면', undefined, []), { kind: 'dry', from: 'name' });
  assert.deepEqual(kindOf('뭔지 모름', undefined, []), { kind: 'dry', from: 'default' });
});

test('주기·다음 구매일·단가 변화(같은 날 쪼개진 줄은 한 번 산 것)', () => {
  const ins = analyzePurchases({ purchases: PURCHASES, voyages: VOYAGES }, { today: TODAY });
  assert.equal(ins.used.purchases, 13);
  const fish = ins.items.find((i) => i.key === normItem('고등어 10kg'))!;
  assert.equal(fish.purchases, 3);
  assert.deepEqual(fish.intervals, [14, 14]);
  assert.equal(fish.cycleDays, 14);
  assert.equal(fish.irregular, false);
  assert.equal(fish.lastQty, 100); // 60 + 40
  assert.equal(fish.next, '2026-12-15');
  assert.equal(fish.nextBasis, 'cycle');
  assert.equal(fish.daysUntilNext, 0);
  const krw = fish.prices.find((p) => p.currency === 'KRW')!;
  assert.equal(krw.last, 29000);
  assert.equal(krw.prev, 26000);
  assert.equal(krw.changeVsPrevPct, 11.5);
  assert.equal(krw.lastPhpRef, 1208.33); // 저장 환율 24, 참고만
  assert.equal(fish.kind, 'frozen');
  assert.equal(fish.kindFrom, 'voyage');

  const sauce = ins.items.find((i) => i.key === normItem('상온 소스 1L'))!;
  assert.equal(sauce.irregular, true);
  assert.equal(sauce.cycleDays, 5);
  assert.equal(sauce.prices[0].last, 5000); // amount ÷ qty

  const wipes = ins.items.find((i) => i.key === normItem('물티슈 70매'))!;
  assert.equal(wipes.cycleDays, null);
  assert.equal(wipes.next, null);
  // 곧 살 것 먼저, 한 번만 산 것은 끝
  assert.equal(ins.items[ins.items.length - 1].key, wipes.key);
  assert.ok(ins.items.findIndex((i) => i.key === fish.key) < ins.items.findIndex((i) => i.key === sauce.key) || sauce.daysUntilNext! < 0);
});

test('실을 항차: 김포 입고(구매 + 3영업일) 뒤 마감이 남은 같은 종류 중 제일 빠른 것', () => {
  const ins = analyzePurchases({ purchases: PURCHASES, voyages: VOYAGES }, { today: TODAY });
  const fish = ins.items.find((i) => i.key === normItem('고등어 10kg'))!;
  assert.equal(fish.inbound, '2026-12-18');
  assert.equal(fish.voyage?.code, 'FROZEN91'); // 마감 1/6(출항 2영업일 전)
  assert.equal(fish.voyage?.cutoff, '2027-01-06');
  assert.equal(fish.voyage?.beforeRunOut, null); // 재고 자료 없음
  assert.deepEqual(fish.alternatives.map((v) => v.code), ['FROZEN92']);
  const milk = ins.items.find((i) => i.key === normItem('바나나우유 200ml'))!;
  assert.equal(milk.kind, 'air');
  assert.equal(milk.next, '2026-12-15');
  assert.equal(milk.voyage?.code, 'AIR81'); // AIR80(12/16 당일 마감)은 입고 12/18보다 이름
});

test('재고·판매가 있으면 바닥날 날로 다음 구매일을 당기고, 바닥나기 전에 도착하는 배를 고른다', () => {
  const purchases = [
    P({ date: '2026-09-01', item: '건조 미역', qty: 100, unitPrice: 5000 }),
    P({ date: '2026-10-01', item: '건조 미역', qty: 100, unitPrice: 5000 }),
    P({ date: '2026-11-01', item: '건조 미역', qty: 100, unitPrice: 5000 }),
  ];
  const sales = Array.from({ length: 9 }, (_, i) => ({ date: `2026-1${i < 5 ? 1 : 2}-0${(i % 5) + 1}`, item: '건조 미역', qty: 10 })); // 90일 안 90개 → 하루 1
  const ins = analyzePurchases({ purchases, sales, stock: { [normItem('건조 미역')]: { kr: 0, ph: 30 } }, voyages: VOYAGES }, { today: TODAY });
  const it = ins.items[0];
  assert.equal(it.salesPerDay, 1);
  assert.equal(it.stockNow, 30);
  assert.equal(it.runOut, '2027-01-14');
  assert.equal(it.cycleDays, 31); // 간격 30·31 → 중앙값 30.5 → 31
  // 재고 기준: 1/14 전에 도착하는 마지막 드라이 = DRY50(마감 12/18) → 3영업일 전 = 12/15. 주기 기준은 12/2 → 이른 날.
  assert.equal(it.nextBasis, 'cycle+stock');
  assert.equal(it.next, '2026-12-02');
  assert.ok(it.daysUntilNext! < 0);
  // 오늘 사면 입고 12/18 → DRY50 마감 12/18(같은 날) → 1/12 도착, 바닥(1/14) 전
  assert.equal(it.voyage?.code, 'DRY50');
  assert.equal(it.voyage?.beforeRunOut, true);
});

test('pickVoyage: 남은 CBM 0이면 빼고, 바닥 전 도착이 없으면 제일 빠른 것을 늦음으로', () => {
  const vs: VoyageSlot[] = [
    { code: 'DRY60', mode: 'DRY', departure: '2027-01-05', arrival: '2027-01-26', remainingCbm: 0 },
    { code: 'DRY61', mode: 'DRY', departure: '2027-01-12', arrival: '2027-02-02', remainingCbm: 12.5 },
  ];
  const r = pickVoyage('dry', '2026-12-20', '2027-01-20', vs, TODAY);
  assert.equal(r.pick?.code, 'DRY61');
  assert.equal(r.pick?.beforeRunOut, false);
  assert.equal(r.pick?.remainingCbm, 12.5);
  assert.equal(pickVoyage('frozen', '2026-12-20', null, vs, TODAY).pick, null);
});

test('보고서 글: 곧 살 것 먼저, 단가 변화, ₩와 ₱는 공급사 합계에서도 따로', () => {
  const ins = analyzePurchases({ purchases: PURCHASES, voyages: VOYAGES }, { today: TODAY });
  const t = insightText(ins);
  assert.match(t, /## 14일 안에 다시 살 것/);
  assert.match(t, /■ 고등어/);
  assert.match(t, /지난번 \+11\.5%/);
  assert.match(t, /FROZEN91 마감 1\/6\(수\)/);
  assert.match(t, /주기 기준/);
  assert.match(t, /마바상사: .*₩2,080,000 \/ ₱3,150/);
  assert.match(t, /라면 멀티팩/);
  assert.doesNotMatch(t, /합계 ₩[\d,]+ \+ ₱/);
  // 품목 좁히기
  const q = insightText(ins, { query: '우유' });
  assert.match(q, /바나나우유/);
  assert.doesNotMatch(q, /고등어/);
  assert.match(insightText(ins, { query: '없는것' }), /맞는 매입 품목이 없어요/);
  assert.match(insightText(analyzePurchases({ purchases: [] }, { today: TODAY })), /하나도 못 읽었어요/);
});

/* ───────────── 서버 행 → 줄 ───────────── */

const VOY_ROWS = [
  { id: 7, voyage_code: 'FROZEN91', mode: 'FROZEN', departure_date: '2027-01-08', arrival_date: '2027-01-15' },
  { id: 6, voyage_code: 'FROZEN90', mode: 'FROZEN', departure_date: '2026-12-01', arrival_date: null, mict_arrival_date: '2026-12-08' },
  { id: 5, voyage_code: 'DRY49', mode: 'DRY', departure_date: null },
];
const PUR_ROWS = [
  { id: 1, purchase_date: '2026-11-17', supplier: '가나수산', item_name: '고등어', spec: '10kg', qty: '50.00', unit: '박스', unit_cost: '26000.00', total_cost: '1300000.00', currency: 'KRW', qty_remaining: '0.00', location: 'manila', voyage_id: 6 },
  { id: 2, purchase_date: '2026-11-17', supplier: '가나수산', item_name: '고등어', spec: '10kg', qty: '50.00', unit: '박스', unit_cost: '26000.00', total_cost: '1300000.00', currency: 'KRW', qty_remaining: '20.00', location: 'korea', voyage_id: null },
  { id: 3, purchase_date: '2026-12-01', supplier: '가나수산', item_name: '고등어', spec: '10kg', qty: '100', unit: '박스', unit_cost: '29000', total_cost: '2900000', currency: 'KRW', qty_remaining: '100', location: 'manila', voyage_id: 7, fx_krw_per_php: '24.0000' },
  { id: 4, purchase_date: null, item_name: '날짜 없음' },
];

test('서버 행 바꾸기: 항차 id → 코드, 로트 잔량 → 한국·마닐라 재고, 판매 → 품목', () => {
  const { slots, byId } = toVoyages(VOY_ROWS);
  assert.deepEqual(slots.map((v) => v.code), ['FROZEN91', 'FROZEN90']); // 출항일 없는 항차는 추천 후보에서 뺌
  assert.equal(byId.get('6')?.arrival, '2026-12-08');
  const { lines, stock, itemByPurchaseId } = toPurchases(PUR_ROWS, byId);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0].voyages, ['FROZEN90']);
  assert.equal(lines[1].voyages, undefined);
  assert.deepEqual(stock[normItem('고등어 10kg')], { kr: 20, ph: 100 });
  const sales = toSales(
    [{ id: 10, sale_date: '2026-12-10' }, { id: 11, sale_date: null }],
    [{ sale_id: 10, purchase_id: 3, qty: '5' }, { sale_id: 11, purchase_id: 3, qty: 1 }, { sale_id: 10, purchase_id: 999, qty: 1 }],
    itemByPurchaseId,
  );
  assert.deepEqual(sales, [{ date: '2026-12-10', item: normItem('고등어 10kg'), qty: 5 }]);
  const ins = analyzePurchases({ purchases: lines, voyages: slots }, { today: TODAY });
  assert.equal(ins.items[0].purchases, 2);
  assert.equal(ins.items[0].lastQty, 100);
  assert.equal(ins.items[0].kind, 'frozen');
});

test('loadPurchaseData: 매입 표를 쪽마다 읽고(has_more), 판매가 실패해도 주기로 계속', async () => {
  const calls: string[] = [];
  const fetchRows: FetchRows = async (o) => {
    calls.push(`${o.table}@${o.offset ?? 0}${o.q ? `?${o.q}` : ''}${o.sinceVal ? `>${o.sinceVal}` : ''}`);
    if (o.table === 'voyages') return JSON.stringify({ ok: true, rows: VOY_ROWS, has_more: false });
    if (o.table === 'trade_purchases') {
      const page = (o.offset ?? 0) / 500;
      return JSON.stringify({ ok: true, rows: page === 0 ? PUR_ROWS.slice(0, 2) : PUR_ROWS.slice(2), has_more: page === 0 });
    }
    throw new Error('table_not_found_or_blocked');
  };
  const d = await loadPurchaseData(fetchRows, { today: TODAY, query: '고등어' });
  assert.ok(calls.includes('trade_purchases@0?고등어>2024-12-15'));
  assert.ok(calls.includes('trade_purchases@500?고등어>2024-12-15'));
  assert.equal(d.purchases.length, 3);
  assert.deepEqual(d.sales, []);
  assert.deepEqual(d.stock, {}); // 판매가 없으면 재고 기준 예측을 안 함
  assert.match(d.notes.join(' '), /판매 기록을 못 읽음/);
  assert.equal(d.voyages.length, 2);
});
