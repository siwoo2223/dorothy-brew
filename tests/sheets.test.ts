import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sheetRange, sliceSheetRows } from '../src/lib/sheets';

const HEADER = ['날짜', '고객', 'CBM'];
const sheet = (n: number, cell = (i: number) => `고객${i}`) => [HEADER, ...Array.from({ length: n }, (_, i) => [`2026-11-${(i % 28) + 1}`, cell(i), String(i)])];

test('default: header + the bottom 200 rows, with real row numbers', () => {
  const s = sliceSheetRows(sheet(250));
  assert.deepEqual(s.header, HEADER);
  assert.equal(s.total, 250);
  assert.equal(s.rows.length, 200);
  assert.equal(s.rows[0].rowNumber, 52); // header is row 1, data rows 2..251
  assert.equal(s.rows[199].rowNumber, 251);
  assert.equal(s.truncated, true);
  assert.equal(s.cut, 'above');
});

test('small sheet: everything, not truncated', () => {
  const s = sliceSheetRows(sheet(3));
  assert.equal(s.rows.length, 3);
  assert.equal(s.truncated, false);
  assert.equal(s.cut, undefined);
  assert.deepEqual(sliceSheetRows([]), { header: [], rows: [], total: 0, truncated: false, cut: undefined });
});

test('offset reads from the top; tail wins over offset', () => {
  const s = sliceSheetRows(sheet(50), { offset: 10, limit: 5 });
  assert.deepEqual(s.rows.map((r) => r.rowNumber), [12, 13, 14, 15, 16]);
  assert.equal(s.cut, 'below');
  assert.equal(sliceSheetRows(sheet(50), { offset: 45, limit: 10 }).cut, 'above');
  assert.equal(sliceSheetRows(sheet(50), { offset: 10, limit: 5, tail: true }).rows[0].rowNumber, 47);
});

test('keyword filter (case-insensitive) and limit clamps', () => {
  const s = sliceSheetRows(sheet(30, (i) => (i % 10 === 0 ? 'KINGS Food' : '기타')), { keyword: ' kings ' });
  assert.equal(s.total, 3);
  assert.deepEqual(s.rows.map((r) => r.rowNumber), [2, 12, 22]);
  assert.equal(sliceSheetRows(sheet(600), { limit: 9999 }).rows.length, 500);
  assert.equal(sliceSheetRows(sheet(10), { limit: 0 }).rows.length, 10); // 0 → default 200
});

test('a range starting lower keeps the sheet row numbers', () => {
  assert.equal(sliceSheetRows(sheet(3), {}, 5).rows[0].rowNumber, 6);
});

test('character cap keeps the newest rows and marks the cut', () => {
  const s = sliceSheetRows(sheet(200, () => 'x'.repeat(400)));
  assert.equal(s.cut, 'chars');
  assert.equal(s.truncated, true);
  assert.equal(s.rows[s.rows.length - 1].rowNumber, 201);
  assert.ok(s.rows.length < 200);
});

test('sheetRange quotes the tab name', () => {
  assert.equal(sheetRange('2026 리스트'), '2026 리스트');
  assert.equal(sheetRange('2026 리스트', 'A1:H50'), "'2026 리스트'!A1:H50");
  assert.equal(sheetRange("Leo's", 'A:D'), "'Leo''s'!A:D");
  assert.equal(sheetRange('지출', "'다른'!A1"), "'다른'!A1");
});
