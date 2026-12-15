import assert from 'node:assert/strict';
import { test } from 'node:test';

import { diffLists, looksLikeStockFile, parseExpiry, parseStockSheet, sheetDate, stockText, type Cell } from '../src/lib/kingsStock';

const LIST_HEAD: Cell[] = [null, '분류', '제조사', '품목명(규격)', 'ITEM NAME(Spec)', '주문수량 \r\nOrder▼', '입수량\r\nPCS', '박스단가\r\nPrice/Box', '낱개단가\r\nPcs/Price', '주문\r\n합계', null, '유통기한\r\nExpriy'];
const li = (name: string, price: number, exp: Cell = null): Cell[] => [null, '라면(Noodle)', '농심', name, 'x', null, 40, price, price / 40, 0, null, exp];
const list = (date: string, ...items: Cell[][]) => parseStockSheet([[null, date, null, "킹스푸드(King's Food)  재고리스트"], LIST_HEAD, [null, '라면 (Noodle)'], ...items], `${date}.xlsx`, '2026-12-11')!;
const COUNT_HEAD: Cell[] = ['품목코드', '분류', '제조사', '품목명[규격]', 'ITEM NAME', '입수량', '단가', '출고단가', '재고수량', '출고금액', '입고단가'];
const count = parseStockSheet(
  [
    ['회사명 : 가나다 / 본사창고 외 / 2026/12/09  / 재고현황'],
    COUNT_HEAD,
    ['00006', '기타', null, '12% VAT', null, 1, null, null, 1, null, null],
    ['A1', '라면', '농심', '신라면 40/120g', 'x', 40, 1590, 39.75, 11520, 457920, 30],
    ['A2', '라면', '농심', '너구리 40/120g', 'x', 40, 1900, 47.5, 20, 950, 50],
    ['합계', null, null, null, null, 1, 1, 1, 1, 1, 1],
  ],
  '1209재고.xlsx',
  '2026-12-10',
)!;

test('유통기한: 엑셀 숫자·여러 날짜는 이른 날, 제조일은 유통기한이 아님', () => {
  assert.equal(parseExpiry(46495), '2027-04-18');
  assert.equal(parseExpiry('2027-06-17 / 2027-05-14'), '2027-05-14');
  assert.equal(parseExpiry('28-01-19(5),27-6-21(5)'), '2027-06-21');
  assert.equal(parseExpiry('26-07-19제조'), null);
  assert.equal(parseExpiry('2027-02-30'), null);
  for (const v of [null, ' ', 0.2, '고정가격']) assert.equal(parseExpiry(v), null);
});

test('파일 날짜: 시트 → 파일 이름 → 폴더, 해를 넘긴 파일은 지난해', () => {
  assert.equal(sheetDate('2026.12.10', 'a.xlsx', '2026-12-11'), '2026-12-10');
  assert.equal(sheetDate('12월 03일 현 재고', 'a.xlsx', '2026-12-10'), '2026-12-03');
  assert.equal(sheetDate('', '11.30 킹스푸드 재고리스트.xlsx', '2026-12-11'), '2026-11-30');
  assert.equal(sheetDate('', '1230 재고.xlsx', '2027-01-02'), '2026-12-30');
  assert.equal(sheetDate('', '재고.xlsx', '2026-12-11'), '2026-12-11');
});

test('재고 파일 고르기: 분리된 한글(NFD) 이름도, 다른 엑셀은 아님', () => {
  assert.ok(looksLikeStockFile('1210 킹스푸드 재고리스트.xlsx'.normalize('NFD')));
  assert.equal(looksLikeStockFile('킹스푸드 거래처.xlsx'), false);
  assert.equal(parseStockSheet([['회사명', '전화'], ['가', '1']], '재고 담당.xlsx', '2026-12-11'), null);
});

test('두 재고리스트 견주기: 빠짐·새로·단가', () => {
  const a = list('2026.12.07', li('신라면', 1590), li('육개장', 900), li('죽순채', 1700));
  const b = list('2026.12.10', li('신라면', 1590), li('빼빼로', 1000), li('죽순채', 170));
  const d = diffLists(a, b);
  assert.deepEqual(d.gone.map((x) => x.name), ['육개장']);
  assert.deepEqual(d.added.map((x) => x.name), ['빼빼로']);
  assert.deepEqual(d.price.map((x) => [x.before, x.after]), [[1700, 170]]);
  const t = stockText([b, a], { today: '2026-12-15' });
  assert.match(t, /5일 전 자료 ⚠️/);
  assert.match(t, /품절 추정\): 1개\n- 육개장/);
  assert.match(t, /1,700 → 170 ⚠️ 크게 바뀜/);
});

test('유통기한 임박: 지난 것과 남은 날, 범위 밖은 빠짐', () => {
  const t = stockText([list('2026.12.10', li('지난것', 1, '2026-12-13'), li('곧', 1, '2027-01-05'), li('멀다', 1, '2027-12-01'), li('모름', 1))], { today: '2026-12-15' });
  assert.match(t, /60일 안: 2개 \(유통기한이 적힌 품목 3개 중, 안 적힌 품목 1개는 모름\)/);
  assert.match(t, /지난것 · 2026-12-13 \(2일 지남\)/);
  assert.match(t, /곧 · 2027-01-05 \(21일 남음\)/);
  assert.doesNotMatch(t, /멀다/);
});

test('재고현황: 수량은 낱개(박스로 환산), 장부용 줄·합계 줄은 뺌, 밑지는 단가 표시', () => {
  const t = stockText([count], { today: '2026-12-09' });
  assert.match(t, /한 박스 이하로 남은 품목\(2026-12-09 수량\): 1개\n- 너구리 40\/120g · 20개\(약 0\.5박스\)/);
  assert.match(t, /낮은 품목\(낱개, 2026-12-09\): 1개\n- 너구리/);
  assert.doesNotMatch(t, /VAT/);
  assert.match(stockText([count], { today: '2026-12-09', query: '신라면' }), /11,520개\(약 288박스\)/);
});

test('자료가 없거나 못 찾으면 지어내지 않게 그렇다고', () => {
  assert.match(stockText([], { today: '2026-12-15' }), /찾지 못함/);
  assert.match(stockText([count], { today: '2026-12-15', query: '없는것' }), /맞는 품목 없음/);
});
