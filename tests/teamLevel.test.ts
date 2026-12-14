// 비서 팀 레벨: 보고서 누적 수 + 끝낸 할 일·회신 → 팀별 경험치·레벨, 오늘 얻은 양, 팀 전체·1등, 보고서 수 모으기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEAM } from '../src/lib/team';
import { MAX_LEVEL, nextRank, RANKS, rankOf, TEAM_XP, teamLevelFor, teamLevels, teamTotal, topTeam, levelLine } from '../src/lib/teamLevel';
import { addAuto, bumpAutoWork, countReports, parseAutoTally, parseTally, type TeamRunEntry } from '../src/lib/teamLog';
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
  assert.equal(rankOf(40).name, '달인');
  assert.equal(rankOf(95).name, '전설');
  assert.equal(rankOf(99).name, '만렙');
  assert.equal(nextRank(4)?.name, '숙련');
  assert.equal(nextRank(99), null);
  // 이름은 낮은 레벨부터 차례로, 마지막은 99.
  assert.ok(RANKS.every((r, i) => i === 0 || r.from > RANKS[i - 1].from));
  assert.equal(RANKS[RANKS.length - 1].from, MAX_LEVEL);
  assert.match(levelLine(lv.finance), /^Lv\.\d+ \S+ · 보고서 9 · 끝낸 일 0 · 회신 0$/);
});

test('레벨은 99에서 멈춤(만렙이면 막대가 꽉 참)', () => {
  assert.equal(teamLevelFor(0).level, 1);
  assert.equal(teamLevelFor(0).max, false);
  const top = teamLevelFor(10_000_000);
  assert.equal(top.level, MAX_LEVEL);
  assert.equal(top.max, true);
  assert.equal(top.into, top.need);
  // 98 바로 위는 아직 만렙 아님.
  let xp = 0;
  while (teamLevelFor(xp).level < 98) xp += 500;
  assert.equal(teamLevelFor(xp).max, false);
  const lv = teamLevels({ reports: { logistics: 1_000_000 }, runs: [], tasks: [], followups: [], now: NOW });
  assert.equal(lv.logistics.level, 99);
  assert.equal(teamTotal(lv).level, 99);
});

test('자동 업무: 1건 +5, 맡은 팀에 붙고, 종류별로 보임 — 오늘 것은 오늘만', () => {
  const autos = { total: { bookingRelay: 10, shipNotice: 2, dunning: 3, orderRelay: 4, unknownJob: 9 }, day: '2026-12-14', today: { bookingRelay: 2 } };
  const lv = teamLevels({ reports: {}, autos, runs: [], tasks: [], followups: [], now: NOW });
  assert.equal(lv.logistics.autos, 12);
  assert.equal(lv.logistics.xp, 12 * TEAM_XP.auto);
  assert.equal(lv.logistics.today, 2 * TEAM_XP.auto);
  assert.equal(lv.finance.autos, 3);
  assert.equal(lv.kingsfood.autos, 4);
  assert.equal(lv.sales.autos, 0);
  assert.deepEqual(lv.sales.autoJobs, []); // 자동 업무가 없는 팀
  assert.deepEqual(
    lv.logistics.autoJobs.map((j) => `${j.name} ${j.n}`),
    ['예약 자동 전달 10', '화물 진행 안내 2', '신원미상 화물 매칭 0', '"누구 화물?" 주인 찾기 0', '송장방 박스 정리 0'],
  );
  assert.equal(teamTotal(lv).autos, 19); // 모르는 종류는 안 셈
  // 어제 기록이면 오늘 0.
  const old = teamLevels({ reports: {}, autos: { ...autos, day: '2026-12-13' }, runs: [], tasks: [], followups: [], now: NOW });
  assert.equal(old.logistics.today, 0);
  assert.equal(old.logistics.autos, 12);
  assert.match(levelLine(lv.logistics), / · 자동 12$/);
});

test('자동 업무 수 모으기: 날짜가 바뀌면 오늘은 새로, 이상한 값은 버림', () => {
  const a = addAuto(parseAutoTally(null), 'dunning', 2, NOW);
  assert.deepEqual(a, { total: { dunning: 2 }, day: '2026-12-14', today: { dunning: 2 } });
  const b = addAuto(a, 'dunning', 1, NOW + 86_400_000);
  assert.deepEqual(b, { total: { dunning: 3 }, day: '2026-12-15', today: { dunning: 1 } });
  assert.deepEqual(parseAutoTally('{"total":{"x":"a","y":2},"day":3,"today":[1]}'), { total: { y: 2 }, day: '', today: {} });
  assert.deepEqual(parseAutoTally('깨짐'), { total: {}, day: '', today: {} });
});

test('자동 업무 수 적기: 동시에 불려도 수가 안 빠짐, 0건은 안 적음', async () => {
  const map = new Map<string, string>();
  const store = {
    getItem: async (k: string) => map.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      await new Promise((r) => setTimeout(r, 1));
      map.set(k, v);
    },
  };
  await Promise.all([bumpAutoWork('ownerHunt', 1, store, NOW), bumpAutoWork('ownerHunt', 2, store, NOW), bumpAutoWork('depositMatch', 1, store, NOW)]);
  await bumpAutoWork('shipNotice', 0, store, NOW);
  const t = parseAutoTally(map.get('dorothy.teamAutos.v1'));
  assert.deepEqual(t.total, { ownerHunt: 3, depositMatch: 1 });
});
