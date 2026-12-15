// 팀별 진행: 맡은 일 나누기(낱말 순서), 상태(일하는 중/맡은 일 있음/대기), 최근 가동, 페이지 글. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TeamRunEntry } from '../src/lib/teamLog';
import { buildProgress, firstLine, progressText, teamOfItem } from '../src/lib/teamProgress';

const NOW = Date.parse('2026-12-14T12:00:00+08:00');

test('맡은 일 나누기: 킹스푸드·돈이 화물보다 먼저', () => {
  assert.equal(teamOfItem('킹스푸드 (임종빈): 오늘 세부 발송 불가 회신'), 'kingsfood');
  assert.equal(teamOfItem('통관사 jun jun: 이번 출항 건 미수금 확인'), 'finance');
  assert.equal(teamOfItem('손팀장: 이번 세부 항차 부킹 진행 요청'), 'logistics');
  assert.equal(teamOfItem('블로그 작업 시작'), 'content');
  assert.equal(teamOfItem('블로그 작업 시작 (주제: 필리핀 한식 식자재 해상 배송 가이드)'), 'content');
  assert.equal(teamOfItem('냉동 화물 유튜브 링크 확인'), 'logistics');
  assert.equal(teamOfItem('PDAX·GCash 답장 확인 (XRP 623)'), 'invest');
  assert.equal(teamOfItem('DK 카피앱 만들기'), 'agency');
  assert.equal(teamOfItem('한국 수출자 역검색'), 'research');
  assert.equal(teamOfItem('안녕하세요'), null);
});

test('맡은 일 나누기: 구매팀은 매입·재구매·명세표, 돈·킹스푸드·화물은 안 뺏음', () => {
  assert.equal(teamOfItem('고등어 재구매 시기 확인'), 'purchasing');
  assert.equal(teamOfItem('11/25 명세표 매입 등록'), 'purchasing');
  assert.equal(teamOfItem('엠플러스 구매 목록 정리'), 'purchasing');
  assert.equal(teamOfItem('공급사 단가 비교'), 'purchasing');
  assert.equal(teamOfItem('공급사 대금 송금'), 'finance'); // 줄 돈은 정산팀
  assert.equal(teamOfItem('킹스푸드 발주표 확인'), 'kingsfood');
  assert.equal(teamOfItem('엠플러스 화물 통관 확인'), 'logistics');
  assert.equal(teamOfItem('이번 세부 항차 부킹'), 'logistics');
});

test('상태: 자동 업무 켜짐/하루 안 가동 = 일하는 중, 맡은 일만 = 아직 안 움직임, 없음 = 대기', () => {
  const runs: TeamRunEntry[] = [
    { id: 'r1', at: new Date(NOW - 2 * 3600_000).toISOString(), members: [{ id: 'sales', name: '영업팀', emoji: '🤝', task: '필리핀 기업 10곳 조사', ok: true, text: '## 결론\n- 10곳 찾음', ms: 3000 }] },
  ];
  const list = buildProgress({
    tasks: [{ id: 't1', title: '블로그 작업 시작' }, { id: 't2', title: '끝난 일 블로그', done: true }],
    followups: [{ id: 'f1', who: '손팀장', what: '부킹 진행', direction: 'owe' }],
    runs,
    autos: { dunning: true },
    now: NOW,
  });
  const by = Object.fromEntries(list.map((p) => [p.id, p]));
  assert.equal(by.finance.status, 'active'); // 독촉 켜짐
  assert.equal(by.sales.status, 'active'); // 2시간 전 가동
  assert.equal(by.sales.last?.report, '결론');
  assert.equal(by.sales.runs, 1);
  assert.equal(by.content.status, 'waiting');
  assert.equal(by.content.items.length, 1); // 끝난 일은 빼기
  assert.equal(by.logistics.status, 'waiting'); // 자동 업무 꺼짐 + 맡은 일 1
  assert.equal(by.life.status, 'idle');
  assert.equal(list.length, 11);
});

test('하루 지난 가동은 일하는 중이 아님', () => {
  const runs: TeamRunEntry[] = [{ id: 'r', at: new Date(NOW - 30 * 3600_000).toISOString(), members: [{ id: 'life', name: '생활팀', emoji: '📅', task: '일정', ok: false, text: '', ms: 1 }] }];
  const life = buildProgress({ tasks: [], followups: [], runs, autos: {}, now: NOW }).find((p) => p.id === 'life')!;
  assert.equal(life.status, 'idle');
  assert.equal(life.last?.ok, false);
});

test('페이지 글: 부서 제목, 자동 업무 켜짐/꺼짐, 맡은 일 줄', () => {
  const text = progressText(buildProgress({ tasks: [], followups: [{ id: 'f', who: 'A', what: '미수 입금 받기', direction: 'awaiting' }], runs: [], autos: { dunning: true }, now: NOW }));
  assert.match(text, /## 🏢 업무/);
  assert.match(text, /미수 독촉 초안\(켜짐\)/);
  assert.match(text, /입금 확인 → 미수 정리\(꺼짐\)/);
  assert.match(text, /\[받을 것\] A: 미수 입금 받기/);
  assert.match(text, /## 💡 부업/);
});

test('보고서 첫 줄: 제목 기호·표 줄 건너뜀', () => {
  assert.equal(firstLine('\n# 결론\n| a | b |'), '결론');
  assert.equal(firstLine('| a |\n- 첫 항목'), '첫 항목');
});

test('정기 업무를 켜면 그 팀은 일하는 중, 자동 업무 줄에 같이 보임', () => {
  const list = buildProgress({ tasks: [], followups: [], runs: [], autos: {}, routines: [{ team: 'content', id: 'content-weekly', name: '정기: 이번 주 블로그 주제(매주 월 10시)', on: true }], now: NOW });
  const content = list.find((p) => p.id === 'content')!;
  assert.equal(content.status, 'active');
  assert.match(progressText(list), /정기: 이번 주 블로그 주제\(매주 월 10시\)\(켜짐\)/);
});
