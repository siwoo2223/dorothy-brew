// 회사 규칙집: 읽기·쓰기·프롬프트 블록·자동 초안 막기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ruleBlocking, ruleContent, ruleOf, rulesBlock, rulesFrom } from '../src/lib/rules';
import type { Memory } from '../src/lib/types';
import { buildDraftPrompt } from '../src/lib/waiting';

const M = (id: string, category: string, content: string): Memory => ({ id, category, content, createdAt: '2026-12-12T00:00:00Z' });

test('내용 앞 [종류]로 나누고, 모르는 종류는 기타', () => {
  assert.deepEqual(ruleOf(M('1', '규칙', '[하지 말 것]  입항일을 확인 전에 약속하지 않기')), { id: '1', kind: 'never', text: '입항일을 확인 전에 약속하지 않기', updatedAt: '2026-12-12T00:00:00Z' });
  assert.equal(ruleOf(M('2', '규칙', '[모름] 그냥')).kind, 'other');
  assert.equal(ruleOf(M('2', '규칙', '[모름] 그냥')).text, '[모름] 그냥');
  assert.equal(ruleContent('discount', ' 할인은   5%까지 '), '[할인·조건] 할인은 5%까지');
  assert.equal(ruleContent('other', '메모'), '메모');
});

test('기억에서 규칙만 종류 순서로', () => {
  const mems = [M('a', '일', '[하지 말 것] 이건 규칙 아님'), M('b', '규칙', '[응대·말투] 존댓말'), M('c', ' 규칙 ', '[운임·가격] CBM당 기준'), M('d', '규칙', '  ')];
  assert.deepEqual(rulesFrom(mems).map((r) => [r.id, r.kind]), [['c', 'price'], ['b', 'tone']]);
});

test('프롬프트 블록: 규칙 없으면 빈 글, 있으면 반드시 지킴 + 묻기', () => {
  assert.equal(rulesBlock([]), '');
  const b = rulesBlock(rulesFrom([M('x', '규칙', '[내가 직접 볼 것] ₱50,000 넘는 견적')]));
  assert.match(b, /^<사장님_규칙>/);
  assert.match(b, /- \[내가 직접 볼 것\] ₱50,000 넘는 견적/);
  assert.match(b, /먼저 묻습니다/);
});

test('초안 프롬프트: 규칙이 있을 때만 블록·지시가 붙음', () => {
  const base = { rooms: [], nudges: [], style: '', now: 0 };
  assert.doesNotMatch(JSON.stringify(buildDraftPrompt(base)), /사장님_규칙/);
  const p = buildDraftPrompt({ ...base, rules: rulesBlock(rulesFrom([M('x', '규칙', '[하지 말 것] 운임 먼저 깎기')])) });
  assert.match(p.user, /<사장님_규칙>/);
  assert.match(p.system, /사장님 확인 필요/);
});

test('자동 초안 막기: 거래처 이름 + 주제어가 함께 있는 하지 말 것·직접 볼 것 규칙만', () => {
  const rules = rulesFrom([
    M('1', '규칙', '[하지 말 것] 미소 치킨은 미수 독촉하지 않기'),
    M('2', '규칙', '[응대·말투] 한빛상사 독촉은 부드럽게'),
    M('3', '규칙', '[내가 직접 볼 것] 바다물산 견적'),
  ]);
  const topic = /독촉|미수|입금/;
  assert.equal(ruleBlocking(rules, ['미소치킨', ''], topic)?.id, '1');
  assert.equal(ruleBlocking(rules, ['한빛상사'], topic), null); // 말투 규칙은 막지 않음
  assert.equal(ruleBlocking(rules, ['바다물산'], topic), null); // 주제가 다름
  assert.equal(ruleBlocking(rules, ['x'], topic), null);
});
