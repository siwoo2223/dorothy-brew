// 비서 팀 레벨: 보고서 누적 수 + 끝낸 할 일·회신 → 팀별 경험치·레벨, 오늘 얻은 양, 팀 전체·1등, 보고서 수 모으기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEAM } from '../src/lib/team';
import { rankOf, TEAM_XP, teamLevels, teamTotal, topTeam, levelLine } from '../src/lib/teamLevel';
import { countReports, parseTally, type TeamRunEntry } from '../src/lib/teamLog';
import { levelFor } from '../src/lib/xp';

const NOW = Date.parse('2026-12-14T12:00:00+08:00');
const TODAY = '2026-12-14T09:00:00+08:00';
const OLD = '2026-12-01T09:00:00+08:00';

const run = (at: string, members: [string, boolean][]): TeamRunEntry => ({
  id: `${at}-${members.map((m) => m[0]).join('')}`,
  at,
  members: members.map(([id, ok]) => ({ id, name: id, emoji: '', task: '', ok, text: '', ms: 1000 })),
});

test('보고서 수 모으기: 성공한 것만, 앞서 모은 수에 더함', () => {
  const runs = [run(TODAY, [['logistics', true], ['finance', false]]), run(OLD, [['logistics', true], ['sales', true]])];
  assert.deepEqual(countReports(runs), { logistics: 2, sales: 1 });
  assert.deepEqual(countReports([run(TODAY, [['finance', true]])], { logistics: 30 }), { logistics: 30, finance: 1 });
  // 저장된 값 읽기: 숫자만, 이상하면 null(처음부터 다시 셈).
  assert.deepEqual(parseTally('{"logistics":3,"x":"a","y":-1}'), { logistics: 3 });
  assert.equal(parseTally('[1,2]'), null);
  assert.equal(parseTally('깨진 글'), null);
  assert.equal(parseTally(null), null);
});

test('팀별 경험치: 보고서 +20, 끝낸 할 일 +10, 처리한 회신 +15 — 열린 일은 안 셈', () => {
  const lv = teamLevels({
    reports: { logistics: 3, finance: 1 },
    runs: [],
    tasks: [
      { title: 'FROZEN25 부킹 확인', done: true, createdAt: OLD },
      { title: 'FROZEN26 통관 서류', done: false, createdAt: OLD },
      { title: '이번 달 미수 정리', done: true, createdAt: OLD },
      { title: '아무 팀도 아닌 일', done: true, createdAt: OLD },
    ],
    followups: [{ who: '킹스푸드', what: '우유 주문 회신', done: true, createdAt: OLD }],
    now: NOW,
  });
  assert.equal(lv.logistics.xp, 3 * TEAM_XP.report + TEAM_XP.task);
  assert.equal(lv.logistics.reports, 3);
  assert.equal(lv.logistics.tasks, 1);
  assert.equal(lv.finance.xp, TEAM_XP.report + TEAM_XP.task);
  assert.equal(lv.kingsfood.followups, 1);
  assert.equal(lv.kingsfood.xp, TEAM_XP.followup);
  assert.equal(lv.research.xp, 0);
  assert.equal(lv.research.level, 1);
  // 모든 팀이 다 있음.
  assert.deepEqual(Object.keys(lv).sort(), TEAM.map((m) => m.id).sort());
  // 레벨은 앱 전체 레벨과 같은 곡선.
  assert.equal(lv.logistics.level, levelFor(lv.logistics.xp).level);
});

test('레벨이 오른다: 보고서 3번이면 Lv.2, 많이 하면 더', () => {
  const at = (n: number) => teamLevels({ reports: { sales: n }, runs: [], tasks: [], followups: [], now: NOW }).sales.level;
  assert.equal(at(0), 1);
  assert.equal(at(2), 1); // 40 < 50
  assert.equal(at(3), 2); // 60
  assert.ok(at(30) > at(10));
});

test('오늘 얻은 양: 오늘 끝낸 보고서·할 일만', () => {
  const lv = teamLevels({
    reports: { logistics: 5 },
    runs: [run(TODAY, [['logistics', true], ['finance', false]]), run(OLD, [['logistics', true]])],
    tasks: [
      { title: '부킹 확인', done: true, createdAt: OLD, updatedAt: TODAY },
      { title: '컨테이너 배차', done: true, createdAt: OLD },
    ],
    followups: [],
    now: NOW,
  });
  assert.equal(lv.logistics.today, TEAM_XP.report + TEAM_XP.task);
  assert.equal(lv.finance.today, 0); // 실패한 가동
});

test('팀 전체(도로시)·1등·레벨 이름', () => {
  const lv = teamLevels({ reports: { logistics: 4, finance: 9 }, runs: [], tasks: [], followups: [], now: NOW });
  const total = teamTotal(lv);
  assert.equal(total.xp, 13 * TEAM_XP.report);
  assert.equal(total.reports, 13);
  assert.equal(topTeam(lv), 'finance');
  assert.equal(topTeam(teamLevels({ reports: {}, runs: [], tasks: [], followups: [], now: NOW })), null);

  assert.equal(rankOf(1).name, '새싹');
  assert.equal(rankOf(4).name, '일꾼');
  assert.equal(rankOf(5).name, '숙련');
  assert.equal(rankOf(11).name, '에이스');
  assert.equal(rankOf(40).name, '전설');
  assert.match(levelLine(lv.finance), /^Lv\.\d+ \S+ · 보고서 9 · 끝낸 일 0 · 회신 0$/);
});
