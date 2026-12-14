// A 화면(대화가 홈): 머리줄 '확인 N'·서랍 목록, 아침 인사 항목·눌렀을 때 열 화면, 할 일 후보 첫 줄,
// 서랍의 '지난 대화'·회사 한 줄. 모두 순수 함수(저장소·네트워크 없음).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as a from '../src/layouts/a/logic';
import type { BriefItem } from '../src/lib/briefItems';
import type { ChatTurn, Followup, Task, TodoCandidate } from '../src/lib/types';

const H = 3600000;
const at = (s: string) => Date.parse(s + '+08:00');
const now = at('2026-11-30T09:12:00');
const iso = (ms: number) => new Date(ms).toISOString();

const turn = (p: Partial<ChatTurn> & { id: string }): ChatTurn => ({ role: 'assistant', text: '', createdAt: iso(now - H), ...p });
const empty = { chat: [] as ChatTurn[], todoCandidates: [] as TodoCandidate[], memoryQueue: [], tasks: [] as Task[], followups: [] as Followup[] };

test('nothing waiting → no items', () => {
  assert.deepEqual(a.waitingItems(empty, now), []);
  assert.deepEqual(a.waitingItems({ chat: undefined, todoCandidates: undefined, memoryQueue: undefined, tasks: undefined, followups: undefined } as never, now), []);
});

test('unsent reply drafts count, sent/cancelled/expired/answered ones do not', () => {
  const owe: Followup = { id: 'wr-1', who: '강사장님', what: '답장: 반입 언제', done: false, createdAt: iso(now - 3 * H), direction: 'owe' };
  const chat = [
    turn({
      id: 't1',
      drafts: [
        { id: 'd1', kind: 'kakao', room: '강사장님', text: '12/02 오전 10시 전에 반입됩니다', who: '강사장님', followupId: 'wr-1' },
        { id: 'd2', kind: 'kakao', room: '김대표', text: 'x', who: '김대표', followupId: 'wr-2', status: 'sent' },
      ],
    }),
    turn({ id: 'old', createdAt: iso(now - 49 * H), drafts: [{ id: 'd3', kind: 'kakao', room: '옛날', text: 'x', who: '옛날', followupId: 'wr-3' }] }),
  ];
  const items = a.waitingItems({ ...empty, chat, followups: [owe] }, now);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, '강사장님 답장');
  assert.equal(items[0].value, '3시간');
  assert.equal(items[0].tone, 'danger');
  assert.equal(items[0].turnId, 't1');
  // 카톡에서 직접 답해 회신 대기가 정리됐으면 빠진다.
  assert.equal(a.waitingItems({ ...empty, chat, followups: [{ ...owe, done: true }] }, now).length, 0);
});

test('사장님이 부탁한 메일 카드(#230)는 받을 것이 없어도 보낼 때까지 서랍에 남는다', () => {
  const m = (id: string, extra: object = {}) => ({ id, kind: 'gmail' as const, to: 'buyer@a.example', subject: 'Re: 문의', body: 'x', threadId: 'me@kf.example|~|T1', cat: 'chat' as const, ...extra });
  const chat = [
    turn({ id: 't1', drafts: [m('live'), m('sent', { status: 'sent' as const }), m('cancelled', { status: 'cancelled' as const })] }),
    turn({ id: 'old', createdAt: iso(now - 49 * H), drafts: [m('old')] }),
  ];
  const items = a.waitingItems({ ...empty, chat }, now);
  assert.deepEqual(items.map((i) => [i.title, i.value, i.turnId]), [['buyer@a.example 메일 보내기', '카드 있음', 't1']]);
});

test('nudge drafts need an open 받을 것; late 받을 것 without a draft is listed once', () => {
  const aw: Followup = { id: 'f1', who: '가나푸드', what: '패킹리스트', done: false, createdAt: iso(now - 30 * H), direction: 'awaiting', dueAt: iso(now - H) };
  const aw2: Followup = { id: 'f2', who: '누리식당', what: '패킹리스트', done: false, createdAt: iso(now - 30 * H), direction: 'awaiting', dueAt: iso(now - 2 * H) };
  const chat = [turn({ id: 't1', drafts: [{ id: 'n1', kind: 'kakao', room: '가나푸드', text: '패킹리스트 부탁드려요', who: '가나푸드' }] })];
  const items = a.waitingItems({ ...empty, chat, followups: [aw, aw2] }, now);
  assert.deepEqual(
    items.map((i) => i.title),
    ['가나푸드 재촉', '누리식당 · 패킹리스트'],
  );
  // 받을 것을 이미 받았으면 재촉 초안도 기다리는 게 아니다.
  assert.deepEqual(a.waitingItems({ ...empty, chat, followups: [] }, now), []);
});

test('tasks, candidates and memory queue', () => {
  const tasks: Task[] = [
    { id: 'a', title: '엄마 전화', done: false, createdAt: '', dueAt: iso(now - H) },
    { id: 'b', title: 'BDO 방문', done: false, createdAt: '', dueAt: iso(now + 5 * H) },
    { id: 'c', title: '오늘 회의', done: false, createdAt: '', dueAt: iso(now + 6 * H) },
    { id: 'd', title: '다음 주', done: false, createdAt: '', dueAt: iso(now + 5 * 24 * H) },
    { id: 'e', title: '끝남', done: true, createdAt: '', dueAt: iso(now - H) },
  ];
  const cands: TodoCandidate[] = [
    { id: 'c1', title: '패킹리스트 받기', who: '홍길동', room: '통화: 홍길동 대표', createdAt: '', source: 'call' },
    { id: 'c2', title: 'CBM 견적 문자', who: '홍길동', room: '통화: 홍길동 대표', createdAt: '', source: 'call' },
  ];
  const chat = [turn({ id: 'tc', todoIds: ['c1', 'c2'] })];
  const items = a.waitingItems({ ...empty, chat, tasks, todoCandidates: cands, memoryQueue: [{ id: 'm', category: '일', content: 'x', createdAt: '' }] }, now);
  assert.deepEqual(
    items.map((i) => [i.title, i.value ?? '']),
    [
      ['엄마 전화', '기한 지남'],
      ['통화에서 나온 할 일 2개', ''],
      ['오늘 할 일 2개', ''],
      ['확인할 기억 1개', ''],
    ],
  );
  assert.equal(items[1].turnId, 'tc');
  assert.equal(items[3].href, '/memory');
});

test('candidate titles and intro lines', () => {
  const call = (id: string, room: string): TodoCandidate => ({ id, title: 't', who: '', room, createdAt: '', source: 'call' });
  const kakao = (id: string, room: string): TodoCandidate => ({ id, title: 't', who: '', room, createdAt: '' });
  assert.equal(a.candidateTitle([call('1', '통화: 김 대표')]), '통화에서 나온 할 일 1개');
  assert.equal(a.candidateTitle([kakao('1', '거래처방')]), '카톡에서 온 할 일 1개');
  assert.equal(a.candidateTitle([kakao('1', 'x'), call('2', 'y')]), '등록할 할 일 2개');
  assert.match(a.candidateIntro([call('1', '통화: 홍길동 대표'), call('2', '통화: 홍길동 대표')]), /^📞 홍길동 대표 통화에서 나온 할 일 2개예요\./);
  assert.match(a.candidateIntro([call('1', '통화: A'), call('2', '통화: B')]), /^📞 통화에서 나온 할 일 2개예요\./);
  assert.match(a.candidateIntro([kakao('1', '거래처방')]), /^💬 '거래처방' 방에서 부탁받은 할 일 1개예요\./);
});

test('candidateTurnId finds the latest turn that still has a pending candidate', () => {
  const chat = [turn({ id: 'x', todoIds: ['c1'] }), turn({ id: 'y', todoIds: ['c2'] }), turn({ id: 'z' })];
  assert.equal(a.candidateTurnId(chat, new Set(['c1', 'c2'])), 'y');
  assert.equal(a.candidateTurnId(chat, new Set(['c1'])), 'x');
  assert.equal(a.candidateTurnId(chat, new Set(['zz'])), null);
});

test('morning: due after the briefing time (Manila), items from the top section', () => {
  assert.equal(a.morningDue(7.5, at('2026-11-30T07:29:00')), false);
  assert.equal(a.morningDue(7.5, at('2026-11-30T07:30:00')), true);
  assert.equal(a.morningDue(null, now), false);
  const item = (text: string, top: boolean, indent = 0): BriefItem => ({ id: text, text, section: top ? '🔑 오늘 먼저 할 일' : '이번 주', top, indent });
  assert.deepEqual(a.pickMorningItems([item('서류마감 DRY34', true), item('세부', true, 1), item('날씨 맑음', false), item('가나푸드 입금', true)]), ['서류마감 DRY34', '가나푸드 입금']);
  assert.deepEqual(a.pickMorningItems([item('날씨 맑음', false), item('세부', false, 1)]), ['날씨 맑음']);
  assert.deepEqual(a.pickMorningItems(undefined), []);
  assert.equal(a.morningGreeting(4), '좋은 아침이에요, 사장님. 오늘 처리할 건 4개예요.');
});

test('brief item → screen', () => {
  assert.equal(a.briefItemHref('**DRY 34차 서류마감** 12/01 14:00'), '/schedule');
  assert.equal(a.briefItemHref('가나푸드 ₱1,000 입금 확인'), '/receivables');
  assert.equal(a.briefItemHref('강사장님 카톡 3시간 미회신'), '/tasks');
  assert.equal(a.briefItemHref('통관 9일째 멈춘 화물'), '/company');
  assert.equal(a.briefItemHref('오늘 마닐라 맑음 31도'), '/today');
});

test('recent topics: first real message of each earlier day, newest day first', () => {
  const u = (id: string, when: string, text: string): ChatTurn => ({ id, role: 'user', text, createdAt: iso(at(when)) });
  const chat = [
    u('a', '2026-11-27T10:00:00', '따가이따이 숙소 추천해줘'),
    u('b', '2026-11-29T09:00:00', '응'),
    u('c', '2026-11-29T09:05:00', '📎 하늘스파 FCL 견적 100만원으로 정리해줘 아주 길게 길게'),
    u('d', '2026-11-29T11:00:00', '다른 이야기'),
    u('e', '2026-11-30T08:00:00', '오늘 이야기는 빼요'),
  ];
  const topics = a.recentTopics(chat, now);
  assert.deepEqual(
    topics.map((x) => [x.turnId, x.when]),
    [
      ['c', '어제'],
      ['a', '11/27'],
    ],
  );
  assert.ok(topics[0].text.startsWith('하늘스파 FCL'));
  assert.ok(topics[0].text.length <= 30);
  assert.deepEqual(a.recentTopics([], now), []);
});

test('company lines: only what the server gave', () => {
  assert.equal(a.cargoLine(null), null);
  assert.equal(a.cargoLine({ statuses: null, departing: null, arriving: null }), null);
  assert.equal(a.cargoLine({ statuses: [], departing: [], arriving: [] }), '진행 중 화물 없음');
  assert.equal(
    a.cargoLine({
      statuses: [
        { label: '배송완료', value: 40 },
        { label: '통관', value: 5 },
        { label: '배송중', value: 4 },
        { label: '입고', value: 2 },
      ],
      departing: [{ code: 'DRY34', date: '2026-12-03' }],
      arriving: null,
    }),
    '출항 예정 1 · 통관 5 · 배송중 4',
  );
  assert.equal(a.mdw('2026-12-03'), '12/03(목)');
  const next = a.nextDeparture(
    [
      { code: 'DRY33', date: '2026-11-28' },
      { code: 'DRY34', date: '2026-12-03' },
    ],
    [
      { carrier: 'HMM', voyageNo: '18차', etd: '2026-12-02', source: 'manual' },
      { carrier: 'KMTC', voyageNo: 'X', etd: '2026-12-01', source: 'auto' },
    ],
    now,
  );
  assert.deepEqual(next, { ymd: '2026-12-02', name: 'HMM 18차' });
  assert.equal(a.nextDeparture(null, [], now), null);
});

test('shortWait', () => {
  assert.equal(a.shortWait(10_000), '방금');
  assert.equal(a.shortWait(25 * 60_000), '25분');
  assert.equal(a.shortWait(3 * H + 5), '3시간');
  assert.equal(a.shortWait(50 * H), '2일');
});
