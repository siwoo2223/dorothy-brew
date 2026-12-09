import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CARRY_PDF_BUDGET, PDF_INLINE_MAX, PDF_INLINE_TOTAL, planCarry, routePdfs } from '../src/lib/attachCarry';

const pdf = (name: string, size: number) => ({ name, base64: 'A'.repeat(size) });

test('작은 PDF는 요청에 바로 싣는다', () => {
  const r = routePdfs([pdf('a.pdf', 1000), pdf('b.pdf', 2000)]);
  assert.deepEqual(r.map((x) => x.inline), [true, true]);
});

test('큰 스캔 PDF(한도 초과)는 파일로 올려 보낸다', () => {
  const r = routePdfs([pdf('scan.pdf', PDF_INLINE_MAX + 1)]);
  assert.equal(r[0].inline, false);
  assert.equal(r[0].doc.name, 'scan.pdf');
});

test('합계가 한도를 넘으면 넘치는 것만 파일로 보낸다(순서 유지)', () => {
  const big = PDF_INLINE_MAX;
  const r = routePdfs([pdf('1.pdf', big), pdf('2.pdf', big), pdf('3.pdf', 10)]);
  assert.ok(big * 2 > PDF_INLINE_TOTAL);
  assert.deepEqual(r.map((x) => [x.doc.name, x.inline]), [['1.pdf', true], ['2.pdf', false], ['3.pdf', true]]);
});

test('큰 PDF도 이어 보기 목록에 남고 다음 말에 다시 붙는다', () => {
  const file = { kind: 'pdf' as const, ...pdf('scan.pdf', CARRY_PDF_BUDGET + 10) };
  const first = planCarry([], [file], 0, false);
  assert.equal(first.next.length, 1);
  const second = planCarry(first.next, [], 1000, false);
  assert.deepEqual(second.names, ['scan.pdf']);
  assert.equal(second.docs.length, 1);
});
