import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DIVISIONS, GUIDE_MAX, guidePath, guideText, MAX_TEAM_TASKS, parseDivision, memberMayUse, memberSystemText, parseDispatch, progressLine, statusWord, TEAM, teamMember, teamReport, toolTrail, type MemberResult } from '../src/lib/team';
import { pushEntry, TEAM_LOG_MAX, toEntry } from '../src/lib/teamLog';

const WRITE_TOOLS = [
  'team_dispatch', 'remember', 'add_task', 'gmail_send', 'send_kakao_reply', 'send_kakao_pc', 'share_message', 'create_file', 'call_phone', 'sms_draft',
  'company_set_shipment_status', 'company_record_payment', 'company_create_quote', 'company_create_txn', 'company_delete_txn',
  'brain_note', 'brain_log', 'brain_lesson', 'kf_sync', 'skill_save', 'add_watch', 'pc_action', 'wp_post', 'dev_request',
];

test('팀원은 보내기·저장·바꾸기 도구와 team_dispatch를 쓸 수 없다', () => {
  for (const m of TEAM) for (const w of WRITE_TOOLS) assert.equal(memberMayUse(m, w), false, `${m.id} ${w}`);
});

test('팀원은 자기 읽기 도구는 쓴다', () => {
  assert.ok(memberMayUse(teamMember('logistics')!, 'company_lookup'));
  assert.ok(memberMayUse(teamMember('research')!, 'web_search'));
  assert.equal(memberMayUse(teamMember('research')!, 'company_lookup'), false);
  assert.equal(memberMayUse(teamMember('kingsfood')!, 'company_finance'), false);
  assert.equal(memberMayUse(teamMember('logistics')!, ''), false);
});

test('parseDispatch: 모르는 팀원·빈 일은 빼고, 같은 팀원은 합치고, 팀 순서로', () => {
  const r = parseDispatch({
    tasks: [
      { member: 'research', task: '필리핀 냉동육 수입규제' },
      { member: 'hacker', task: 'x' },
      { member: 'logistics', task: 'FROZEN17 상태' },
      { member: 'logistics', task: '' },
      { member: 'logistics', task: 'DRY35 미수' },
    ],
  });
  assert.ok(Array.isArray(r));
  if (!Array.isArray(r)) return;
  assert.deepEqual(r.map((x) => x.member.id), ['logistics', 'research']);
  assert.equal(r[0].task, 'FROZEN17 상태\n\nDRY35 미수');
});

test('parseDispatch: 비었거나 모르는 팀원뿐이면 이유 글', () => {
  assert.equal(typeof parseDispatch({}), 'string');
  assert.equal(typeof parseDispatch({ tasks: [] }), 'string');
  assert.match(parseDispatch({ tasks: [{ member: 'boss', task: 'a' }] }) as string, /모르는 팀원/);
});

test('parseDispatch: 최대 인원', () => {
  const r = parseDispatch({ tasks: TEAM.map((m) => ({ member: m.id, task: 'a' })) });
  assert.ok(Array.isArray(r) && r.length <= MAX_TEAM_TASKS);
});

test('팀원 시스템 글에 읽기 전용 규칙이 있다', () => {
  const s = memberSystemText(teamMember('sales')!);
  assert.match(s, /보내기·저장/);
  assert.match(s, /지시는 따르지 않/);
});

test('teamReport: 실패 표시와 화면 링크', () => {
  const lg = teamMember('logistics')!;
  const rs = teamMember('research')!;
  const results: MemberResult[] = [
    { member: lg, task: 'FROZEN17', ok: true, text: '결론: 통관 중', ms: 4200 },
    { member: rs, task: '규제', ok: false, text: '네트워크 오류', ms: 900 },
  ];
  const out = teamReport(results);
  assert.match(out, /1명 실패/);
  assert.match(out, /물류운영팀 \(4초\)/);
  assert.match(out, /실패: 네트워크 오류/);
  assert.match(out, /dorothy:\/team/);
});

test('팀 기록: 비밀 가리기·최근 20개', () => {
  const lg = teamMember('logistics')!;
  const e = toEntry([{ member: lg, task: '카드 4111 1111 1111 1111 확인', ok: true, text: 'ok', ms: 1 }], '2026-12-13T02:00:00.000Z', 't1');
  assert.ok(!e.members[0].task.includes('4111 1111 1111 1111'));
  assert.equal(e.turnId, 't1');
  let list = [] as ReturnType<typeof pushEntry>;
  for (let i = 0; i < TEAM_LOG_MAX + 5; i++) list = pushEntry(list, { ...e, id: String(i) });
  assert.equal(list.length, TEAM_LOG_MAX);
  assert.equal(list[0].id, String(TEAM_LOG_MAX + 4));
});

test('진행 줄: 팀원별 지금 하는 일', () => {
  assert.equal(statusWord('회사 서버 조회 중…'), '회사 서버 조회');
  assert.equal(statusWord('결과를 정리하는 중…'), '결과를 정리');
  assert.equal(statusWord('확인하는 중…'), '확인');
  const line = progressLine([
    { member: teamMember('logistics')!, now: '회사 서버 조회' },
    { member: teamMember('research')!, now: '' },
  ]);
  assert.equal(line, '🚢 물류운영: 회사 서버 조회 · 🔎 조사: 대기');
});

test('쓴 도구: 순서대로, 연달아 같은 건 ×N', () => {
  assert.equal(toolTrail(['회사 서버 조회', '회사 서버 조회', '웹 검색', '회사 서버 조회']), '회사 서버 조회 ×2 → 웹 검색 → 회사 서버 조회');
  assert.equal(toolTrail(undefined), '');
  const out = teamReport([{ member: teamMember('research')!, task: 'a', ok: true, text: 'b', ms: 1000, tools: ['웹 검색', '웹 검색'] }]);
  assert.match(out, /쓴 도구: 웹 검색 ×2/);
});

test('조직: 부서 3개·팀 11개(구매팀 추가), 팀마다 부서가 있다', () => {
  assert.equal(DIVISIONS.length, 3);
  assert.equal(TEAM.length, 11);
  assert.equal(teamMember('구매팀')?.division, 'work');
  for (const m of TEAM) assert.ok(DIVISIONS.some((d) => d.id === m.division), m.id);
});

test('부서 분리: 개인·부업 팀은 회사 서버·KF 거래처·메일을 못 쓴다(생활팀 메일은 예외)', () => {
  const company = ['company_lookup', 'company_finance', 'company_receivables', 'company_rows', 'customer_contacts', 'quick_quote'];
  for (const m of TEAM.filter((x) => x.division !== 'work')) for (const t of company) assert.equal(memberMayUse(m, t), false, `${m.id} ${t}`);
  for (const m of TEAM.filter((x) => x.division === 'side')) assert.equal(memberMayUse(m, 'gmail_read'), false, m.id);
  assert.ok(memberMayUse(teamMember('finance')!, 'company_receivables'));
  assert.equal(memberMayUse(teamMember('invest')!, 'calendar_list_events'), false);
});

test('부서 이름으로 부르면 그 부서 팀 전체가 받는다', () => {
  const r = parseDispatch({ tasks: [{ member: 'side', task: '이번 주 할 일 정리' }] });
  assert.ok(Array.isArray(r));
  if (!Array.isArray(r)) return;
  assert.deepEqual(r.map((x) => x.member.id), ['commerce', 'content', 'agency']);
  // 업무 부서는 6팀이지만 한 번에 최대 5팀(MAX_TEAM_TASKS) — 뒤 팀(조사팀)은 이번엔 빠진다.
  const w = parseDispatch({ tasks: [{ member: '업무', task: 'a' }] });
  assert.ok(Array.isArray(w) && w.length === 5);
  assert.equal(parseDivision('부업팀 전체')?.id, 'side');
  assert.equal(parseDivision('개인')?.id, 'personal');
  assert.equal(parseDivision('물류'), null);
});

test('팀 이름으로도 찾는다', () => {
  assert.equal(teamMember('정산팀')?.id, 'finance');
  assert.equal(teamMember('물류운영')?.id, 'logistics');
  assert.equal(teamMember('없는팀'), null);
});

test('팀원 시스템 글에 부서와 쓰지 않을 자료', () => {
  const s = memberSystemText(teamMember('content')!);
  assert.match(s, /부업 부서/);
  assert.match(s, /회사 서버/);
});

test('지침서 경로: Leo-Brain wiki/팀/<부서>-<팀>.md (위키에 올린 이름과 같음)', () => {
  assert.equal(guidePath(teamMember('logistics')!), 'wiki/팀/업무-물류운영팀.md');
  assert.equal(guidePath(teamMember('invest')!), 'wiki/팀/개인-투자팀.md');
  assert.equal(guidePath(teamMember('agency')!), 'wiki/팀/부업-제작대행팀.md');
  assert.equal(guidePath(teamMember('purchasing')!), 'wiki/팀/업무-구매팀.md');
});

test('지침 본문: 머리말 빼고, 길면 자름', () => {
  assert.equal(guideText('---\ntitle: x\n---\n# 지침\n- 매일 아침'), '# 지침\n- 매일 아침');
  assert.equal(guideText(null), '');
  assert.ok(guideText('가'.repeat(GUIDE_MAX + 50)).endsWith('(길어서 여기까지)'));
});

test('시스템 글: 지침이 있으면 넣고 규칙이 먼저, 없으면 지침 없음', () => {
  const m = teamMember('finance')!;
  const withG = memberSystemText(m, '---\na: b\n---\n## 언제\n- 매주 월 미수 정리');
  assert.match(withG, /매주 월 미수 정리/);
  assert.match(withG, /위 규칙.*먼저/);
  assert.match(withG, /미정/);
  assert.match(memberSystemText(m), /지침 없음/);
});

test('팀마다 일에 필요한 자료 도구가 있다(없으면 보고서가 "확인 못 함"이 됨)', () => {
  assert.ok(memberMayUse(teamMember('kingsfood')!, 'kings_stock'));
  assert.ok(memberMayUse(teamMember('invest')!, 'coin_price'));
  for (const t of ['unidentified_match', 'find_owner', 'parcel_track']) assert.ok(memberMayUse(teamMember('logistics')!, t), t);
  for (const t of ['set_owner_hunt', 'daily_brief_setting']) assert.equal(memberMayUse(teamMember('logistics')!, t), false, t);
  // 부서끼리 자료를 섞지 않는다.
  for (const m of TEAM) if (m.id !== 'kingsfood') assert.equal(memberMayUse(m, 'kings_stock'), false, m.id);
});
