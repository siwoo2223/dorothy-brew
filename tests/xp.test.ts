// 업무 경험치·레벨: 끝낸 할 일·회신·만든 문서에서 세고, 오늘 얻은 양과 레벨 진행을 계산. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { levelFor, needFor, XP, xpFrom, xpLine } from '../src/lib/xp';

const NOW = new Date(2026, 11, 10, 15, 0).getTime();
const today = new Date(2026, 11, 10, 9, 0).toISOString();
const yesterday = new Date(2026, 11, 9, 9, 0).toISOString();

test('레벨: 0점은 Lv.1, 필요한 만큼 모으면 다음 레벨, 남는 건 이월', () => {
  assert.deepEqual(levelFor(0), { level: 1, into: 0, need: needFor(1) });
  assert.deepEqual(levelFor(needFor(1) - 1), { level: 1, into: needFor(1) - 1, need: needFor(1) });
  assert.deepEqual(levelFor(needFor(1)), { level: 2, into: 0, need: needFor(2) });
  assert.deepEqual(levelFor(needFor(1) + needFor(2) + 7), { level: 3, into: 7, need: needFor(3) });
  assert.equal(levelFor(-5).level, 1);
  assert.ok(needFor(5) > needFor(1), '갈수록 더 필요');
});

test('점수: 끝낸 것만, 종류별 점수, 오늘은 끝낸 시각 기준', () => {
  const info = xpFrom(
    {
      tasks: [
        { done: true, createdAt: yesterday, updatedAt: today },
        { done: true, createdAt: yesterday },
        { done: false, createdAt: today, updatedAt: today },
      ],
      followups: [{ done: true, createdAt: yesterday, updatedAt: today }],
      documents: [
        { kind: 'quote', createdAt: today },
        { kind: 'report', createdAt: yesterday },
      ],
    },
    NOW,
  );
  assert.equal(info.xp, XP.task * 2 + XP.followup + XP.quote + XP.doc);
  assert.equal(info.today, XP.task + XP.followup + XP.quote);
});

test('빈 값·깨진 항목·이상한 날짜에도 멈추지 않는다', () => {
  assert.deepEqual(xpFrom({}, NOW), { xp: 0, today: 0, level: 1, into: 0, need: needFor(1) });
  const info = xpFrom({ tasks: [null as never, { done: true, createdAt: 'nope' }] }, NOW);
  assert.equal(info.xp, XP.task);
  assert.equal(info.today, 0);
});

test('한 줄 표시: 레벨·칸 막대·숫자, 오늘 얻은 게 없으면 생략', () => {
  assert.equal(xpLine({ xp: 25, today: 0, level: 1, into: 25, need: 50 }, 4), 'Lv.1 ▰▰▱▱ 25/50');
  assert.equal(xpLine({ xp: 60, today: 10, level: 2, into: 10, need: 75 }, 4), 'Lv.2 ▰▱▱▱ 10/75 · 오늘 +10');
});
