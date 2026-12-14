// 팀 정기 업무: 마닐라 시각으로 언제 돌지, 켠 것만·하루 한 번·지난 날은 건너뜀, 월말, 글 모양. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dueRoutines, parseRoutineOn, routineById, routineTask, routineTurnText, ROUTINES, slotToday, whenLabel } from '../src/lib/teamRoutine';
import { TEAM_IDS } from '../src/lib/team';

const at = (s: string) => Date.parse(`${s}+08:00`); // 마닐라 시각
const ALL = Object.fromEntries(ROUTINES.map((r) => [r.id, true]));

test('정기 업무는 모두 있는 팀에 붙어 있고 id가 겹치지 않음', () => {
  for (const r of ROUTINES) assert.ok(TEAM_IDS.includes(r.team), r.id);
  assert.equal(new Set(ROUTINES.map((r) => r.id)).size, ROUTINES.length);
});

test('시각 표시', () => {
  assert.equal(whenLabel(routineById('logistics-morning')!.when), '월~토 8시');
  assert.equal(whenLabel(routineById('finance-weekly')!.when), '매주 월 9시');
  assert.equal(whenLabel(routineById('life-morning')!.when), '매일 7시');
  assert.equal(whenLabel(routineById('finance-monthend')!.when), '월말 15시');
});

test('2026-12-14(월) 마닐라: 8시 전엔 아침 점검 안 돌고, 지나면 돔', () => {
  const on = { 'logistics-morning': true };
  assert.deepEqual(dueRoutines(at('2026-12-14T07:59:00'), on, {}), []);
  assert.deepEqual(dueRoutines(at('2026-12-14T08:00:00'), on, {}).map((r) => r.id), ['logistics-morning']);
  assert.deepEqual(dueRoutines(at('2026-12-14T15:00:00'), on, {}).map((r) => r.id), ['logistics-morning']);
});

test('켜지 않은 건 안 돌고, 오늘 이미 돌았으면 다시 안 돎', () => {
  assert.deepEqual(dueRoutines(at('2026-12-14T09:00:00'), {}, {}), []);
  const last = { 'logistics-morning': at('2026-12-14T08:10:00') };
  assert.deepEqual(dueRoutines(at('2026-12-14T12:00:00'), { 'logistics-morning': true }, last), []);
  // 다음 날 8시가 지나면 다시
  assert.equal(dueRoutines(at('2026-12-15T08:30:00'), { 'logistics-morning': true }, last).length, 1);
});

test('일요일엔 월~토 업무 안 돎, 주간 업무는 그 요일만', () => {
  assert.equal(slotToday(routineById('logistics-morning')!.when, at('2026-12-13T09:00:00')), null); // 일
  assert.equal(slotToday(routineById('finance-weekly')!.when, at('2026-12-15T09:00:00')), null); // 화
  assert.equal(slotToday(routineById('finance-weekly')!.when, at('2026-12-14T09:00:00')), at('2026-12-14T09:00:00'));
});

test('어제 못 돈 아침 점검을 오늘 밤에 몰아서 돌리지 않음(하루 지나면 그날 몫만)', () => {
  const on = { 'logistics-morning': true };
  // 월요일 하루 앱을 안 열고 화요일 07:00에 열면: 화요일 8시 전이라 아무것도 안 돎
  assert.deepEqual(dueRoutines(at('2026-12-15T07:00:00'), on, {}), []);
});

test('월말: 12/31 15시만, 12/30은 아님', () => {
  const w = routineById('finance-monthend')!.when;
  assert.equal(slotToday(w, at('2026-12-30T16:00:00')), null);
  assert.equal(slotToday(w, at('2026-12-31T16:00:00')), at('2026-12-31T15:00:00'));
  assert.equal(slotToday(w, at('2027-02-28T10:00:00')), at('2027-02-28T15:00:00'));
});

test('한 번에 이른 시각 것부터 2개까지', () => {
  // 월 10:30: 생활 7시, 물류 8시, 정산 9시, 킹스푸드 주간 10시, 콘텐츠 10시 → 7시·8시 두 개
  const due = dueRoutines(at('2026-12-14T10:30:00'), ALL, {});
  assert.deepEqual(due.map((r) => r.id), ['life-morning', 'logistics-morning']);
});

test('저장된 켜짐 표: 모르는 id·참 아닌 값 버림', () => {
  assert.deepEqual(parseRoutineOn({ 'logistics-morning': true, 'x-y': true, 'life-morning': 'yes' }), { 'logistics-morning': true });
  assert.deepEqual(parseRoutineOn(null), {});
  assert.deepEqual(parseRoutineOn([1]), {});
});

test('팀원에게 주는 일·대화 글', () => {
  const r = routineById('logistics-morning')!;
  const task = routineTask(r, at('2026-12-14T08:05:00'));
  assert.match(task, /2026-12-14\(월\)/);
  assert.match(task, /특이사항 없음/);
  const ok = routineTurnText(r, '🚢', '물류운영팀', true, '결론: 통관 대기 2건');
  assert.match(ok, /^📋 🚢 물류운영팀 · 아침 화물 점검 \(월~토 8시 정기 업무\)/);
  assert.match(ok, /dorothy:\/team/);
  assert.match(routineTurnText(r, '🚢', '물류운영팀', false, '네트워크 오류'), /이번엔 못 했어요/);
  assert.match(routineTurnText(r, '🚢', '물류운영팀', true, 'x'.repeat(5000)), /길어서 여기까지/);
});
