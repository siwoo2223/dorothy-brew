// 답장 초안용 회사 자료: 묻는 것 알아보기, 방 이름에서 거래처, 다음 항차, 위키 마감 요약, 안 끝난 화물, 한 거래처일 때만, 프롬프트에 넣기.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { askKinds, cargoLines, deadlineSummary, factsBlock, nameFromRoom, soleCustomer, upcomingVoyagesText } from '../src/lib/draftFacts';
import type { Shipment } from '../src/lib/homeSummary';
import type { KfVoyage } from '../src/lib/schedulePlan';
import { buildDraftPrompt, type WaitingRoom } from '../src/lib/waiting';

const S = (trackingNo: string, customer: string, status: string, voyageCode = 'DRY39', extra: Partial<Shipment> = {}): Shipment => ({
  trackingNo, customer, voyageCode, status, daysInStatus: 2, items: '라면', boxes: 3, lines: 1, cbm: 1, weightKg: 30, unpaid: false, departureDate: '', ...extra,
});
const V: KfVoyage[] = [
  { code: 'DRY39', mode: 'DRY', departure: '2026-12-14', arrival: '2027-01-05' },
  { code: 'DRY40', mode: 'DRY', departure: '2026-12-21' },
  { code: 'DRY41', mode: 'DRY', departure: '2026-12-28' },
  { code: 'DRY38', mode: 'DRY', departure: '2026-12-09', arrival: '2026-12-14' },
  { code: 'FROZEN25', mode: 'FROZEN', departure: '2027-01-09', arrival: '2027-01-20' },
];

test('묻는 것: 일정·화물 (실제 답할 것 문구)', () => {
  assert.deepEqual(askKinds(['드라이 입고 시기 문의드려요']), ['schedule']);
  assert.deepEqual(askKinds(['다음 냉동 마감 언제예요?']), ['schedule']);
  assert.deepEqual(askKinds(['제 화물 언제 도착해요?']), ['cargo']);
  assert.deepEqual(askKinds(['수요일 수령 가능할까요?']), ['cargo']);
  assert.deepEqual(askKinds(['When is the next cut-off? and where is my cargo?']), ['schedule', 'cargo']);
  assert.deepEqual(askKinds(['감사합니다~']), []);
});

test('방 이름에서 거래처 이름', () => {
  assert.equal(nameFromRoom('KF - 이슬기 (세부)'), '이슬기');
  assert.equal(nameFromRoom('KF-대박(세부)'), '대박');
  assert.equal(nameFromRoom('KF - 아기날도 (마닐라)'), '아기날도');
  assert.equal(nameFromRoom('KF 한국지사'), '');
  assert.equal(nameFromRoom('손팀장'), '');
});

test('다음 항차: 오늘 이후만, 모드별 가까운 2개', () => {
  const t = upcomingVoyagesText(V, '2026-12-14');
  assert.match(t, /DRY39\(드라이\) 출항 2026-12-14 · 도착 예정 2027-01-05/);
  assert.match(t, /DRY40/);
  assert.doesNotMatch(t, /DRY41/); // 3번째는 빼기
  assert.doesNotMatch(t, /DRY38/); // 지난 항차
  assert.match(t, /FROZEN25\(냉동\)/);
});

test('위키 마감 요약: 맨 위 > 줄과 기본 주기 표', () => {
  const md = [
    '---', 'type: 운송', '---', '', '# 냉동·드라이 해운 마감 일정과 예약 규칙', '',
    '> 마닐라 냉동 월 2회 예약제, 드라이 주 1회 화요일 마감. **다음 냉동 마감 12/17 → 1/6(수)로 변경 공지(2026-12-12, 빨통 방)**, 마닐라 입항 1월 셋째 주경 예상.',
    '', '## 기본 주기', '| 라인 | 주기 | 비고 |', '|---|---|---|', '| 마닐라 냉동 | 월 2회 | 예약제 (총무게 + 입고예정일) |', '| 마닐라 드라이 | 주 1회, 화요일 마감 | 출항 후 약 3주 (연말 약 4주) |',
    '', '- 통관 후 마닐라 창고 도착일로부터 7일 이내 배송.', '', '## 2026년 11~12월 실제 일정', '| 마감 | 결과 |', '| 10/14 | 조기마감 |',
  ].join('\n');
  const s = deadlineSummary(md);
  assert.match(s, /다음 냉동 마감 12\/17 → 1\/6\(수\)로 변경 공지/);
  assert.match(s, /- 마닐라 드라이 · 주 1회, 화요일 마감 · 출항 후 약 3주/);
  assert.match(s, /7일 이내 배송/);
  assert.doesNotMatch(s, /\*\*/);
  assert.doesNotMatch(s, /10\/14/); // 실제 일정 표는 빼기(길어서)
  assert.doesNotMatch(s, /type: 운송/);
});

test('안 끝난 화물: 배송완료 빼고, 도착 예정은 항차에서', () => {
  const lines = cargoLines([S('KF100', '이슬기', '출항'), S('KF099', '이슬기', '배송완료'), S('KF101', '이슬기', '입고', 'DRY40')], V);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /KF100 · 항차 DRY39 · 상태 출항\(2일째\) · 출항 2026-12-14 · 도착 예정 2027-01-05/);
  assert.doesNotMatch(lines.join('\n'), /KF099/);
});

test('이름으로 찾은 결과가 그 한 거래처일 때만', () => {
  assert.equal(soleCustomer([S('a', '이슬기', '입고'), S('b', '이슬기', '출항')], '이슬기'), '이슬기');
  assert.equal(soleCustomer([S('a', '이슬기', '입고'), S('b', '이슬기마트', '출항')], '이슬기'), ''); // 섞이면 안 씀
  assert.equal(soleCustomer([S('a', '김철수', '입고')], '이슬기'), '');
  assert.equal(soleCustomer([], '이슬기'), '');
});

test('자료 묶음과 프롬프트: 방 전용 표시, 규칙 한 줄, 자료 없으면 그대로', () => {
  const facts = factsBlock({ deadline: '드라이 주 1회 화요일 마감', voyages: '- DRY40(드라이) 출항 2026-12-21', cargo: [{ rid: 'R1', customer: '이슬기', lines: ['- KF100 · 상태 출항'] }], today: '2026-12-14' });
  assert.match(facts, /^<회사_자료>/);
  assert.match(facts, /\[R1 방 전용 — 거래처 이슬기의 안 끝난 화물/);
  assert.equal(factsBlock({ today: '2026-12-14' }), '');
  const room: WaitingRoom = { key: 'k', app: '카카오톡', room: 'KF - 이슬기 (세부)', lastAt: 1, lastSender: '이슬기', group: false, recent: [{ time: 1, sender: '이슬기', text: '드라이 입고 언제까지예요?' }], bizWaitMs: 0 } as WaitingRoom;
  const p = buildDraftPrompt({ rooms: [room], nudges: [], style: '', now: 2, facts });
  assert.match(p.system, /Rn 방 전용/);
  assert.match(p.user, /<회사_자료>/);
  const plain = buildDraftPrompt({ rooms: [room], nudges: [], style: '', now: 2 });
  assert.doesNotMatch(plain.system, /회사 자료/);
  assert.doesNotMatch(plain.user, /<회사_자료>/);
});

test('위키 마감 요약: 내부 확인 메모(> [!warning])는 빼고, 위키 링크는 글자만', () => {
  const md = ['> 드라이 주 1회 화요일 마감. 단가는 [[해운-한국-마닐라]] 참고.', '>', '> [!warning] 확인 필요', '> FROZEN24 일정이 크게 바뀜', '', '## 기본 주기', '| 라인 | 주기 |', '|---|---|', '| 마닐라 드라이 | 주 1회 |'].join('\n');
  const s = deadlineSummary(md);
  assert.match(s, /드라이 주 1회 화요일 마감\. 단가는 해운-한국-마닐라 참고/);
  assert.doesNotMatch(s, /확인 필요|FROZEN24|\[\[/);
});

test('위키 마감 요약: 출처로 붙은 다른 방 이름은 뺌', () => {
  assert.equal(deadlineSummary('> 다음 냉동 마감 1/6(수)로 변경 공지(2026-12-12, 빨통 방), 입항 1월 셋째 주.'), '다음 냉동 마감 1/6(수)로 변경 공지, 입항 1월 셋째 주.');
});
