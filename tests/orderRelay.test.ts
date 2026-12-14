// 정기 주문 전달: 요일·방 고르기·다 올라왔는지·AI 답 읽기·수량 원문 확인·보낼 글. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { approvalGroups } from '../src/lib/approvals';
import { isDue, isLate, kakaoNameTime, orderText, parseOrder, parseRelays, parseTable, PRESET_RELAY, roomMessages, settled, tableProblems, totalsText, unverified, type Msg } from '../src/lib/orderRelay';

const MON = Date.parse('2026-12-14T10:00:00+08:00'); // 월요일 오전 10시(마닐라)
const M = (min: number, conversation: string, text: string, sender = '킹스푸드 실장'): Msg => ({ time: MON - min * 60_000, conversation, sender, text });

test('parseRelays: 저장한 적 없으면 킹스푸드 → 서울우유 김포대리점 하나, 지운 목록은 빈 채로', () => {
  assert.deepEqual(parseRelays(undefined), [PRESET_RELAY]);
  assert.deepEqual(parseRelays([]), []);
  const [r] = parseRelays([{ id: 'a', from: '킹스푸드', to: '대리점', weekday: 9, mode: 'x' }]);
  assert.equal(r.weekday, 1);
  assert.equal(r.mode, 'confirm');
  assert.equal(parseRelays([{ id: 'b', from: '킹', to: '대리점' }]).length, 0); // 방 이름 한 글자는 버림
});

test('isDue: 그 요일 마닐라 8~20시, 꺼져 있으면 아님', () => {
  assert.equal(isDue(PRESET_RELAY, MON), true);
  assert.equal(isDue(PRESET_RELAY, MON + 86_400_000), false); // 화요일
  assert.equal(isDue(PRESET_RELAY, Date.parse('2026-12-14T07:30:00+08:00')), false);
  assert.equal(isDue({ ...PRESET_RELAY, on: false }, MON), false);
});

test('roomMessages: 주문 방만, 받는 방은 빼고, 시간순', () => {
  const msgs = [M(30, '킹스푸드 주문방', '우유 1L 20개'), M(50, '킹스 푸드', '안녕하세요'), M(10, '서울우유-김포대리점', '네'), M(5, '다른방', '우유 3개')];
  const got = roomMessages(msgs, PRESET_RELAY);
  assert.deepEqual(got.map((m) => m.text), ['안녕하세요', '우유 1L 20개']);
});

test('settled: 마지막 글이 20분 지나야', () => {
  assert.equal(settled([M(30, 'k', 'a'), M(25, 'k', 'b')], MON), true);
  assert.equal(settled([M(30, 'k', 'a'), M(5, 'k', 'b')], MON), false);
  assert.equal(settled([], MON), false);
});

test('parseOrder: JSON 객체·배열 모두, 이상한 수량은 버림', () => {
  assert.deepEqual(parseOrder('결과: {"items":[{"name":"서울우유 1L","qty":20,"unit":"개"},{"name":"저지방","qty":"10"},{"name":"없음","qty":0}]}'), [
    { name: '서울우유 1L', qty: 20, unit: '개' },
    { name: '저지방', qty: 10, unit: '개' },
  ]);
  assert.deepEqual(parseOrder('[{"name":"딸기우유 200ml","qty":12,"unit":"팩"}]'), [{ name: '딸기우유 200ml', qty: 12, unit: '팩' }]);
  assert.deepEqual(parseOrder('주문 없음'), []);
});

test('unverified: 원문에 없는 수량(합친 수 포함)은 확인 필요', () => {
  const src = '서울우유 1L 20개, 저지방 1,000ml 10개\n아 우유 5개 추가요';
  const bad = unverified(
    [
      { name: '서울우유 1L', qty: 25, unit: '개' },
      { name: '저지방', qty: 10, unit: '개' },
    ],
    src,
  );
  assert.deepEqual(bad.map((b) => b.qty), [25]);
});

test('orderText: 날짜·요일, 수량만', () => {
  const text = orderText(PRESET_RELAY, [{ name: '서울우유 1L', qty: 20, unit: '개' }], MON);
  assert.match(text, /킹스푸드 우유 주문 전달드립니다 \(12\/14 월\)/);
  assert.match(text, /- 서울우유 1L 20개/);
});

test('결재함: 주문 전달 초안은 받을 것 없이도 보인다', () => {
  const g = approvalGroups(
    {
      chat: [{ id: 't', role: 'assistant', text: '🥛', createdAt: new Date(MON - 60_000).toISOString(), drafts: [{ id: 'd', kind: 'kakao', room: '서울우유 김포대리점', text: '주문', who: '서울우유 김포대리점', cat: 'order' }] }],
      followups: [],
      todoCandidates: [],
      memoryQueue: [],
    } as unknown as Parameters<typeof approvalGroups>[0],
    MON,
  );
  assert.equal(g.drafts.length, 1);
  assert.equal(g.drafts[0].originalLabel, '주문 원문');
});

// 사장님이 보여 준 12월17일 선주문 내역 표(거래처 칸 + TOTAL).
const TABLE = JSON.stringify({
  title: '12월17일 선주문 내역',
  rows: [
    { name: '목장우유', cells: [5, 5, 2, 8, 3, 4], total: 27 },
    { name: '내속이 편한우유', cells: [2], total: 2 },
    { name: '짜요짜요 딸기', cells: [3, 2, 2], total: 7 },
    { name: '짜요짜요 포도', cells: [3, 2, 2], total: 7 },
    { name: '짜요짜요 복숭아', cells: [3, 1, 2], total: 6 },
    { name: '비요뜨 초코링', cells: [10, 7, 8], total: 25 },
    { name: '비요뜨 크런치', cells: [10, 5, 8], total: 23 },
    { name: '빙그레 바나나', cells: [24, 40, 8, 12, 16, 8, 20], total: 128 },
    { name: '빙그레 딸기', cells: [12, 12, 8, 8, 16, 8], total: 64 },
  ],
});

test('표 사진: 칸 합 = TOTAL이면 문제없음, 보낼 글은 품목별 총수량만', () => {
  const t = parseTable(`표를 읽었어요 ${TABLE}`);
  assert.equal(t.rows.length, 9);
  assert.deepEqual(tableProblems(t.rows), []);
  const text = totalsText(PRESET_RELAY, t, MON);
  assert.match(text, /^안녕하세요\. 12월17일 선주문 내역 총수량 전달드립니다\./);
  assert.match(text, /- 목장우유 27\n- 내속이 편한우유 2\n/);
  assert.match(text, /- 빙그레 바나나 128\n- 빙그레 딸기 64/);
  assert.doesNotMatch(text, /강남마트|이가마트/); // 거래처 칸은 안 보냄
});

test('표 사진: 잘못 읽은 칸·못 읽은 TOTAL은 확인 필요', () => {
  const t = parseTable(JSON.stringify({ title: '', rows: [{ name: '목장우유', cells: [5, 5, 2, 8, 3, 1], total: 27 }, { name: '빙그레 딸기', cells: [12, 12], total: null }, { name: '', cells: [1], total: 1 }] }));
  assert.equal(t.rows.length, 2);
  assert.deepEqual(tableProblems(t.rows), ['목장우유: 칸 합 24 ≠ TOTAL 27', '빙그레 딸기: TOTAL을 못 읽음(칸 합 24)']);
  assert.match(totalsText(PRESET_RELAY, t, MON), /킹스푸드 우유 주문 총수량 전달드립니다 \(12\/14 월\)/);
  assert.deepEqual(parseTable('주문표 아님'), { title: '', rows: [] });
});

test('kakaoNameTime: PC 카톡 받은 사진 이름 → 보낸 시각(한국 시간)', () => {
  assert.equal(kakaoNameTime('KakaoTalk_20261214_091500123.png'), Date.parse('2026-12-14T09:15:00+09:00'));
  assert.equal(kakaoNameTime('사진.png'), null);
});

test('isLate: 한국 11시(마닐라 10시)부터 못 찾았다고 알린다', () => {
  assert.equal(isLate(Date.parse('2026-12-14T10:59:00+09:00')), false);
  assert.equal(isLate(Date.parse('2026-12-14T11:00:00+09:00')), true);
});
