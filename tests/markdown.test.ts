import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isNumericCell, parseBlocks, parseInline, plainText, splitRow, tableWidths, type Block } from '../src/lib/markdown';

const REPLY = [
  '## 견적 (20CBM)',
  '',
  '받는 분: 가나푸드',
  '주소: Makati City',
  '',
  '| 항목 | 공급가액 | 부가세 |',
  '|---|---:|:-:|',
  '| 해상운임 | ₱120,000 | ₱14,400 |',
  '| 통관 \\| 서류 | ₱5,000 | ₱600 |',
  '| **합계** | **₱125,000** | ₱15,000 |',
  '',
  '> 부가세 12% 기준이에요.',
  '> 한국 지출은 별도.',
  '',
  '---',
  '',
  '- 첫째',
  '  - 둘째',
  '1. 하나',
  '2) 둘',
  '',
  '```',
  'CODE | not a table',
  '**not bold**',
  '```',
  '',
  '```chart',
  '{"x":1}',
  '```',
  '마지막 줄 https://example.com/a',
].join('\n');

const of = <T extends Block['t']>(blocks: Block[], t: T) => blocks.filter((b): b is Extract<Block, { t: T }> => b.t === t);

test('parseBlocks: headings, joined paragraph, table, quote, rule, lists', () => {
  const b = parseBlocks(REPLY);
  assert.equal(b[0].t, 'h');
  assert.equal(of(b, 'p')[0].text, '받는 분: 가나푸드\n주소: Makati City');
  const [table] = of(b, 'table');
  assert.deepEqual(table.header, ['항목', '공급가액', '부가세']);
  assert.equal(table.rows.length, 3);
  assert.deepEqual(table.rows[1], ['통관 | 서류', '₱5,000', '₱600']);
  assert.deepEqual(table.align, [null, 'right', 'center']);
  assert.equal(of(b, 'quote')[0].text, '부가세 12% 기준이에요.\n한국 지출은 별도.');
  assert.equal(of(b, 'hr').length, 1);
  const lis = of(b, 'li');
  assert.equal(lis.length, 4);
  assert.equal(lis[1].indent, 1);
  assert.equal(lis[3].marker, '2.');
});

test('parseBlocks: fences keep text as is (no table, no bold), chart fence keeps its lang', () => {
  const codes = of(parseBlocks(REPLY), 'code');
  assert.equal(codes[0].text, 'CODE | not a table\n**not bold**');
  assert.equal(codes[1].lang, 'chart');
  // Still streaming: an unclosed fence runs to the end.
  const open = parseBlocks('설명\n```\nline1\nline2');
  assert.equal(open[1].t, 'code');
  assert.equal(parseBlocks('```abc```')[0].t, 'code');
});

test('parseBlocks: table edge cases', () => {
  const noLead = parseBlocks('a | b\n---|---\n1 | 2');
  assert.equal(noLead[0].t, 'table');
  assert.deepEqual(of(noLead, 'table')[0].rows, [['1', '2']]);
  assert.equal(parseBlocks('| 메모')[0].t, 'p'); // one cell is not a table
  assert.equal(of(parseBlocks('| a | b |\n| c | d |'), 'table')[0].header, null);
  assert.deepEqual(of(parseBlocks('| a | b | c |\n|---|---|---|\n| 1 |'), 'table')[0].rows[0], ['1', '', '']);
  assert.equal(parseBlocks('A | B 중 골라 주세요')[0].t, 'p');
  assert.deepEqual(splitRow('| a<br>b | c |'), ['a\nb', 'c']);
});

test('parseBlocks: rules, bold line, empty input', () => {
  assert.equal(parseBlocks('***')[0].t, 'hr');
  assert.equal(parseBlocks('- - -')[0].t, 'hr');
  assert.equal(parseBlocks('**굵게** 시작')[0].t, 'p');
  assert.deepEqual(parseBlocks(''), []);
  assert.deepEqual(parseBlocks('\n\n'), []);
});

test('plainText: no marks, tables as "a | b", chart and ⚠️ dropped', () => {
  const t = plainText('⚠️ ' + REPLY);
  assert.ok(t.startsWith('견적 (20CBM)'));
  assert.ok(!t.includes('**합계**'));
  assert.ok(t.includes('**not bold**')); // code stays exactly as written
  assert.ok(!t.includes('|---'));
  assert.ok(t.includes('항목 | 공급가액 | 부가세'));
  assert.ok(t.includes('합계 | ₱125,000 | ₱15,000'));
  assert.ok(!t.includes('"x":1'));
  assert.ok(t.includes('CODE | not a table'));
  assert.equal(plainText('[지도](https://maps.app.goo.gl/x) 확인'), '지도 (https://maps.app.goo.gl/x) 확인');
  assert.equal(plainText(''), '');
});

test('parseInline: bold, code, links and bare URLs', () => {
  assert.deepEqual(parseInline('**a** `b` [c](https://x.y) https://maps.app.goo.gl/q'), [
    { text: 'a', bold: true },
    { text: ' ' },
    { text: 'b', code: true },
    { text: ' ' },
    { text: 'c', url: 'https://x.y' },
    { text: ' ' },
    { text: '🗺️ 지도에서 열기', url: 'https://maps.app.goo.gl/q' },
  ]);
});

test('tables: widths fit, amounts are numeric cells', () => {
  const fit = tableWidths([['a'.repeat(50), 'b'.repeat(50), 'c'.repeat(50)]], 14, { fit: 324 });
  assert.ok(fit.reduce((a, b) => a + b, 0) <= 330);
  for (const v of ['₱120,000', '**₱125,000**', '12%', 'PHP 1,200', '20 CBM']) assert.ok(isNumericCell(v), v);
  for (const v of ['해상운임', '2026-11-29']) assert.ok(!isNumericCell(v), v);
});
