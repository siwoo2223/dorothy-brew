import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  appendLine,
  insertUnderHeading,
  lessonFileName,
  lessonMarkdown,
  lessonPreview,
  matchingLines,
  normalizeBrainPath,
  parseLessonPreview,
  ruleSection,
  safeNoteName,
} from '../src/lib/brainText';

const RULES = `---
type: 교훈
---

# 규칙모음

## 단가·견적

## 통관·서류

## 작업 방식
`;

test('insertUnderHeading puts the line at the end of its section, before the blank line and next heading', () => {
  const once = insertUnderHeading(RULES, '단가·견적', '- 냉동은 ₱/kg ([[a]])');
  assert.match(once, /## 단가·견적\n- 냉동은 ₱\/kg \(\[\[a\]\]\)\n\n## 통관·서류/);
  const twice = insertUnderHeading(once, '단가·견적', '- 드라이는 원 ([[b]])');
  assert.match(twice, /## 단가·견적\n- 냉동은 ₱\/kg \(\[\[a\]\]\)\n- 드라이는 원 \(\[\[b\]\]\)\n\n## 통관·서류/);
  // 마지막 섹션: 글 끝에
  assert.match(insertUnderHeading(RULES, '작업 방식', '- x'), /## 작업 방식\n- x\n$/);
  // 없는 섹션: 제목과 함께 끝에
  assert.match(insertUnderHeading('# t\n', '교훈', '- [[n]]'), /# t\n\n## 교훈\n- \[\[n\]\]\n$/);
});

test('insertUnderHeading stops at an h1 too and handles CRLF', () => {
  const out = insertUnderHeading('## 교훈\r\n- a\r\n\r\n# 다음\r\n', '교훈', '- b');
  assert.equal(out, '## 교훈\n- a\n- b\n\n# 다음\n');
});

test('appendLine keeps exactly one trailing newline', () => {
  assert.equal(appendLine('# 작업 기록\n\n- a\n\n', '- b'), '# 작업 기록\n\n- a\n- b\n');
  assert.equal(appendLine('', '- b'), '- b\n');
});

test('ruleSection maps loose names to a fixed heading', () => {
  assert.equal(ruleSection('단가·견적'), '단가·견적');
  assert.equal(ruleSection('단가 견적'), '단가·견적');
  assert.equal(ruleSection('통관'), '통관·서류');
  assert.equal(ruleSection('고객 응대'), '거래처 응대');
  assert.equal(ruleSection(null), '작업 방식');
});

test('file names: Korean kept, spaces to hyphens, unsafe characters removed', () => {
  assert.equal(safeNoteName('냉동 견적 / 통화 혼동?'), '냉동-견적-통화-혼동');
  assert.equal(safeNoteName('   '), '교훈');
  assert.equal(lessonFileName({ date: '2026-12-03', title: '냉동 견적' }), '2026-12-03-냉동-견적.md');
});

test('lesson markdown follows the vault template', () => {
  const md = lessonMarkdown({ date: '2026-12-03', title: '냉동 견적', result: '실수', situation: '상황', what: '원인', rule: '냉동은 ₱/kg', related: '해운-한국-마닐라' });
  assert.match(md, /^---\ntype: 교훈\nupdated: 2026-12-03\nresult: 실수\nrelated: "\[\[해운-한국-마닐라\]\]"/);
  assert.match(md, /## 무엇이 잘못됐나\n원인/);
  assert.match(md, /## 다음부터 규칙 \(한 줄\)\n> 냉동은 ₱\/kg\n$/);
  assert.match(lessonMarkdown({ date: '2026-12-03', title: 't', result: '성공', situation: '', what: 'w', rule: 'r' }), /## 왜 잘됐나\nw/);
});

test('preview round-trips, and an edited preview wins over the original', () => {
  const l = { title: '냉동 견적', situation: '두 줄\n상황', what: '원인', rule: '규칙 한 줄' };
  assert.deepEqual(parseLessonPreview(lessonPreview(l), l), l);
  const edited = lessonPreview(l).replace('규칙 한 줄', '고친 규칙');
  assert.equal(parseLessonPreview(edited, l).rule, '고친 규칙');
  // 칸 이름을 지우면 원래 값
  assert.equal(parseLessonPreview('아무 말', l).title, '냉동 견적');
});

test('matchingLines skips front matter and falls back to the first line', () => {
  const text = '---\ntype: 단가\nupdated: 2026-12-01\n---\n# 항공 단가\n- 100kg ₱120\n- 200kg ₱110';
  assert.deepEqual(matchingLines(text, '200kg'), ['- 200kg ₱110']);
  assert.deepEqual(matchingLines(text, '없는말'), ['# 항공 단가']);
});

test('normalizeBrainPath', () => {
  assert.equal(normalizeBrainPath('/Leo-Brain/wiki/거래처/다래정'), 'wiki/거래처/다래정.md');
  assert.equal(normalizeBrainPath('[[다래정]]'), '다래정.md');
  assert.equal(normalizeBrainPath('wiki\\log.md'), 'wiki/log.md');
});
