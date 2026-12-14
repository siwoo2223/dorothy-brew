// 할 일 나눠 주기: 부서 규칙(keep-out), 고르는 순서·한도, 사장님 직접, 도로시·사장님이 고친 계획. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyAssign,
  autoAssign,
  buildPlan,
  canAssign,
  collectTodos,
  hasDraft,
  isOwnerOnly,
  markSent,
  MAX_ITEMS,
  parseAssignee,
  planProblem,
  planTasks,
  planTeams,
  rankTodos,
  RECENT_MS,
  resultsText,
  setRowTeam,
  toggleRow,
  type TodoItem,
} from '../src/lib/todoDispatch';
import { MAX_TASK_CHARS, teamMember } from '../src/lib/team';
import { assignTeam, emptyTeamMap } from '../src/lib/teamsText';

const NOW = Date.parse('2026-12-14T12:00:00+08:00');
const iso = (h: number) => new Date(NOW + h * 3600_000).toISOString();
const task = (id: string, title: string, extra: Partial<{ dueAt: string; createdAt: string; notes: string; done: boolean }> = {}) => ({ id, title, ...extra });
const item = (id: string, text: string, division: TodoItem['division'] = null, extra: Partial<TodoItem> = {}): TodoItem => ({ id, kind: 'task', text, division, ...extra });

test('모으기: 끝난 건 빼고, 회신 대기는 누구: 무엇, 연락 경로 붙임', () => {
  const list = collectTodos({
    tasks: [task('t1', 'FROZEN25 서류 확인'), task('t2', '끝난 일', { done: true })],
    followups: [
      { id: 'f1', who: '거래처A', what: '견적 회신', direction: 'owe', via: { kind: 'kakao', to: '거래처A 방', app: '카카오톡' } },
      { id: 'f2', who: '거래처B', what: '패킹리스트', direction: 'awaiting' },
      { id: 'f3', who: 'x', what: '끝남', done: true },
    ],
  });
  assert.deepEqual(list.map((x) => x.id), ['t1', 'f1', 'f2']);
  assert.equal(list[1].text, '거래처A: 견적 회신');
  assert.equal(list[1].kind, 'owe');
  assert.equal(list[1].via, '카카오톡 방 「거래처A 방」');
  assert.equal(list[2].kind, 'awaiting');
});

test('모으기: 부서는 사장님이 정한 팀(set_team)이 낱말 추측보다 먼저', () => {
  const map = assignTeam(emptyTeamMap(), { id: 't1' }, '부업');
  const [a, b] = collectTodos({ tasks: [task('t1', '엄마랑 통화할 것 정리'), task('t2', '엄마 병원 예약')], followups: [] }, map);
  assert.equal(a.division, 'side');
  assert.equal(b.division, 'personal');
});

test('부서 규칙: 개인 일은 업무 팀에, 부업 일은 개인 팀에 안 간다', () => {
  const personal = item('p', '엄마 송금 확인', 'personal');
  assert.equal(canAssign(personal, 'finance'), false);
  assert.equal(canAssign(personal, 'life'), true);
  assert.equal(canAssign(personal, 'owner'), true);
  // 낱말로는 정산팀이지만 개인 부서라 정산팀에 안 가고 생활팀으로.
  assert.equal(autoAssign(personal), 'life');
  // 코인 = 개인 부서 투자팀.
  assert.equal(autoAssign(item('c', 'XRP 거래량 차트 정리', 'personal')), 'invest');
  // 부업 블로그는 콘텐츠팀, 개인 팀 아님.
  const side = item('s', '블로그 키워드 조사', 'side');
  assert.equal(autoAssign(side), 'content');
  assert.equal(canAssign(side, 'life'), false);
  // 부서를 모르면 낱말대로.
  assert.equal(autoAssign(item('w', '거래처A 미수금 확인')), 'finance');
  assert.equal(autoAssign(item('l', 'HMM 항차 부킹 진행')), 'logistics');
  // 아무 낱말도 없으면 도로시가 정한다.
  assert.equal(autoAssign(item('n', '그거 처리')), null);
});

test('사장님 직접: 알아볼 게 없는 심부름만', () => {
  assert.equal(isOwnerOnly(item('a', '엄마 생일 선물 사기', 'personal')), true);
  assert.equal(autoAssign(item('a', '엄마 생일 선물 사기', 'personal')), 'owner');
  assert.equal(isOwnerOnly(item('b', '헬스장 가기')), true);
  assert.equal(isOwnerOnly(item('c', '엄마 생일 선물 추천 알아보기', 'personal')), false);
  assert.equal(autoAssign(item('c', '엄마 생일 선물 추천 알아보기', 'personal')), 'life');
  assert.equal(isOwnerOnly(item('d', '세관 서류 확인하러 가기')), false);
  // 회신 대기는 상대가 있어서 늘 팀 몫.
  assert.equal(isOwnerOnly({ id: 'f', kind: 'owe', text: '거래처A: 샘플 사기', division: null }), false);
});

test('순서: 기한 이른 것 → 기한 없는 것 중 오래된 것', () => {
  const r = rankTodos([
    item('new', '새 일', null, { createdAt: iso(-1) }),
    item('later', '나중 기한', null, { dueAt: iso(48) }),
    item('old', '옛 일', null, { createdAt: iso(-200) }),
    item('soon', '곧 기한', null, { dueAt: iso(2) }),
    item('late', '기한 지남', null, { dueAt: iso(-24) }),
  ]);
  assert.deepEqual(r.map((x) => x.id), ['late', 'soon', 'later', 'old', 'new']);
});

test('한도: 한 번에 8개, 남은 수는 다음에', () => {
  const items = Array.from({ length: 11 }, (_, i) => item(`t${i}`, `거래처${i} 미수금 확인`, 'work', { createdAt: iso(-100 + i) }));
  const plan = buildPlan(items, { now: NOW });
  assert.equal(plan.rows.length, MAX_ITEMS);
  assert.equal(plan.left, 3);
  assert.deepEqual(plan.rows.map((r) => r.item.id), items.slice(0, 8).map((x) => x.id));
  assert.deepEqual(planTeams(plan), ['finance']);
});

test('한도: 팀은 5팀까지 — 6번째 팀이 될 항목은 다음으로', () => {
  const texts = ['미수금 확인', '부킹 진행', '블로그 글', '쇼핑몰 가격', '홈페이지 제작', '규제 조사', '미수 정리 2'];
  const items = texts.map((t, i) => item(`i${i}`, t, null, { createdAt: iso(-100 + i) }));
  const plan = buildPlan(items, { now: NOW });
  assert.equal(planTeams(plan).length, 5);
  assert.ok(!plan.rows.some((r) => r.item.id === 'i5'), '6번째 팀(조사팀) 항목은 미룸');
  assert.ok(plan.rows.some((r) => r.item.id === 'i6'), '이미 있는 팀(정산팀)은 계속 받음');
  assert.equal(plan.left, 1);
  assert.equal(planProblem(plan), null);
});

test('최근에 맡긴 항목은 다시 고르지 않고, markSent는 오래된 기록을 버린다', () => {
  const items = [item('a', '미수금 확인'), item('b', '부킹 진행')];
  const plan = buildPlan(items, { now: NOW, recent: { a: NOW - 3600_000, b: NOW - RECENT_MS - 1 } });
  assert.deepEqual(plan.rows.map((r) => r.item.id), ['b']);
  assert.equal(plan.recent, 1);
  const next = markSent({ old: NOW - RECENT_MS - 5, a: NOW - 10 }, plan, NOW);
  assert.deepEqual(Object.keys(next).sort(), ['a', 'b']);
  assert.equal(next.b, NOW);
});

test('도로시가 정한 팀: 못 정한 것만, 부서 규칙·모르는 팀은 막음', () => {
  const plan = buildPlan([item('x', '그거 처리', 'personal'), item('y', '저거 처리'), item('z', '미수금 확인', 'work'), item('q', '이거 처리', 'side')], { now: NOW });
  // personal은 생활팀으로 이미 정해짐(규칙), y·q는 미정.
  assert.equal(plan.rows.find((r) => r.item.id === 'x')!.to, 'life');
  assert.equal(plan.rows.find((r) => r.item.id === 'y')!.to, null);
  const { plan: p2, rejected } = applyAssign(plan, [
    { id: 'y', member: '조사팀' },
    { id: 'q', member: 'finance' }, // 부업 일 → 업무 팀: 막음
    { id: 'z', member: 'research' }, // 규칙이 정한 건 안 바꿈
    { id: 'nope', member: 'research' },
  ]);
  assert.equal(p2.rows.find((r) => r.item.id === 'y')!.to, 'research');
  assert.equal(p2.rows.find((r) => r.item.id === 'y')!.by, 'dorothy');
  assert.equal(p2.rows.find((r) => r.item.id === 'q')!.to, null);
  assert.equal(p2.rows.find((r) => r.item.id === 'z')!.to, 'finance');
  assert.equal(rejected.length, 1);
  assert.match(rejected[0], /다른 부서/);
  assert.equal(parseAssignee('사장님'), 'owner');
  assert.equal(parseAssignee('물류운영'), 'logistics');
  assert.equal(parseAssignee('???'), null);
});

test('사장님이 고친 계획: 체크 빼기, 팀 바꾸기(부서 규칙 지킴), 못 정한 건 못 켬', () => {
  let plan = buildPlan([item('a', '미수금 확인', 'work'), item('b', '부킹 진행', 'work'), item('c', '그거 처리')], { now: NOW });
  assert.equal(plan.rows.find((r) => r.item.id === 'c')!.on, false);
  plan = toggleRow(plan, 'c');
  assert.equal(plan.rows.find((r) => r.item.id === 'c')!.on, false, '팀이 없으면 켤 수 없음');
  plan = toggleRow(plan, 'a');
  assert.deepEqual(planTeams(plan), ['logistics']);
  plan = setRowTeam(plan, 'b', 'life'); // 업무 일 → 생활팀: 안 바뀜
  assert.equal(plan.rows.find((r) => r.item.id === 'b')!.to, 'logistics');
  plan = setRowTeam(plan, 'b', 'research');
  assert.equal(plan.rows.find((r) => r.item.id === 'b')!.to, 'research');
  assert.equal(plan.rows.find((r) => r.item.id === 'b')!.by, 'owner');
  plan = setRowTeam(plan, 'c', 'owner');
  assert.equal(plan.rows.find((r) => r.item.id === 'c')!.on, true);
  assert.deepEqual(planTeams(plan), ['research']);
  plan = toggleRow(plan, 'b');
  assert.match(planProblem(plan) ?? '', /팀에 보낼 항목이 없어요/);
});

test('planProblem: 사장님이 팀을 바꿔 6팀이 되면 막음', () => {
  const texts = ['미수금 확인', '부킹 진행', '블로그 글', '쇼핑몰 가격', '홈페이지 제작', '그거 처리'];
  let plan = buildPlan(texts.map((t, i) => item(`i${i}`, t)), { now: NOW });
  assert.equal(planProblem(plan), null);
  plan = setRowTeam(plan, 'i5', 'research');
  assert.match(planProblem(plan) ?? '', /5팀까지/);
});

test('팀원에게 주는 일: 팀마다 항목 묶음 + 보고 모양, 길이 한도', () => {
  const plan = buildPlan(
    [
      item('a', '거래처A 미수금 확인', 'work', { dueAt: iso(5) }),
      { id: 'f', kind: 'owe', text: '거래처B: 입금 확인 회신', division: 'work', via: '메일 b@example.com' },
      item('c', '엄마 생일 선물 사기', 'personal'),
    ],
    { now: NOW },
  );
  const tasks = planTasks(plan);
  assert.deepEqual(tasks.map((t) => t.member.id), ['finance']);
  assert.equal(tasks[0].items.length, 2);
  assert.match(tasks[0].task, /1\) \[할 일\] 거래처A 미수금 확인/);
  assert.match(tasks[0].task, /연락: 메일 b@example.com/);
  assert.match(tasks[0].task, /결론 한 줄/);
  assert.match(tasks[0].task, /보내지 않아요/);
  const long = buildPlan(Array.from({ length: 8 }, (_, i) => item(`L${i}`, `미수금 확인 ${'가'.repeat(400)}`)), { now: NOW });
  assert.ok(planTasks(long)[0].task.length <= MAX_TASK_CHARS);
});

test('결과 글: 팀별로, 사장님 직접·다음에·보낸 것 없음', () => {
  const plan = buildPlan([item('a', '미수금 확인', 'work'), item('c', '엄마 생일 선물 사기', 'personal'), ...Array.from({ length: 8 }, (_, i) => item(`z${i}`, `부킹 진행 ${i}`, 'work'))], { now: NOW });
  const text = resultsText(plan, [{ member: teamMember('finance')!, ok: true, text: '**1) 미수 2건**\n- 초안: 없음', ms: 4000 }]);
  assert.match(text, /### 💰 정산팀/);
  assert.match(text, /🙋 사장님이 직접: 엄마 생일 선물 사기/);
  assert.match(text, /남은 2개는 다음에/);
  assert.match(text, /보낸 것·바꾼 것은 없어요/);
});

test('초안 찾기', () => {
  assert.equal(hasDraft('- 초안: 안녕하세요, 미수 안내드립니다'), true);
  assert.equal(hasDraft('- **초안**: 거래처A 방 — 안녕하세요'), true);
  assert.equal(hasDraft('- 초안: 없음'), false);
  assert.equal(hasDraft('- 초안: 필요 없음'), false);
  assert.equal(hasDraft('- 초안: -'), false);
  assert.equal(hasDraft('결론만'), false);
});
