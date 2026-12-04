import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appendUnder, checkItems, newPageMarkdown, noteTarget, plainWiki, removeCheckItem, replaceOnce, touchUpdated } from '../src/lib/brainText.ts';

const INDEX = ['# 목차', '', '## 거래처', '- [[다래정]]', '', '## ⚠️ 확인 필요', '- [[항공-한국-마닐라]] — 잡화 100kg 구간 중복', '- [[세부-보홀-프로모션]] — 최소요금 ₱1,000 vs ₱800', ''].join('\n');

test('checkItems: lists the lines under the 확인 필요 heading only', () => {
  assert.deepEqual(checkItems(INDEX), ['[[항공-한국-마닐라]] — 잡화 100kg 구간 중복', '[[세부-보홀-프로모션]] — 최소요금 ₱1,000 vs ₱800']);
  assert.deepEqual(checkItems('# no section\n- a'), []);
});

test('removeCheckItem: removes one matching line, leaves others and other sections alone', () => {
  const out = removeCheckItem(INDEX, '잡화 100kg');
  assert.ok(!out.includes('잡화 100kg'));
  assert.ok(out.includes('최소요금'));
  assert.ok(out.includes('- [[다래정]]'));
  assert.equal(removeCheckItem(INDEX, '다래정'), INDEX); // 확인 필요 밖의 줄은 지우지 않음
  assert.equal(removeCheckItem(INDEX, ''), INDEX);
});

test('replaceOnce: exactly one hit, otherwise throws without changing', () => {
  assert.equal(replaceOnce('a ₱800 b', '₱800', '₱1,000'), 'a ₱1,000 b');
  assert.throws(() => replaceOnce('a b', 'x', 'y'), /찾지 못했어요/);
  assert.throws(() => replaceOnce('x x', 'x', 'y'), /여러 번/);
  assert.throws(() => replaceOnce('x', '  ', 'y'), /비어/);
});

test('appendUnder: under an existing heading, creates a missing one, or appends at the end', () => {
  const page = '# 다래정\n\n## 메모\n- 기존\n\n## 단가\n- 1\n';
  assert.match(appendUnder(page, '메모', '- 새것'), /- 기존\n- 새것\n\n## 단가/);
  assert.match(appendUnder(page, '## 담당', '- 김'), /## 담당\n- 김\n$/);
  assert.match(appendUnder(page, null, '- 끝'), /- 1\n- 끝\n$/);
  assert.equal(appendUnder(page, null, '   '), page);
});

test('newPageMarkdown / touchUpdated: frontmatter and date', () => {
  const md = newPageMarkdown('엠플러스', '- 세부 고객', '2026-12-04');
  assert.match(md, /^---\ntype: 노트\nupdated: 2026-12-04\n/);
  assert.match(md, /# 엠플러스\n\n- 세부 고객/);
  assert.ok(!newPageMarkdown('x', '# 이미 제목\n- a', '2026-12-04').includes('# x'));
  assert.match(touchUpdated('---\ntype: a\nupdated: 2026-01-01\n---\nbody', '2026-12-04'), /updated: 2026-12-04/);
  assert.equal(touchUpdated('no frontmatter', '2026-12-04'), 'no frontmatter');
});

test('noteTarget / plainWiki: readable card lines', () => {
  assert.match(noteTarget({ op: 'create', folder: '거래처', title: '엠 플러스', indexSection: '거래처', resolves: null }), /wiki\/거래처\/엠-플러스\.md 새 페이지 \+ 목차\(거래처\)/);
  assert.match(noteTarget({ op: 'append', path: 'Leo-프로필', heading: null, resolves: '잡화' }), /끝에 덧붙이기\n\+ 목차 '확인 필요'에서 "잡화"/);
  assert.equal(plainWiki('\\[\\[항공-한국-마닐라\\]\\] — **잡화**'), '항공-한국-마닐라 — 잡화');
});
