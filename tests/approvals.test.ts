// 결재함: 도로시가 준비해 둔 것 중 사장님 결정을 기다리는 것만 고른다. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { approvalGroups, DRAFT_TTL_MS, nudgeAsk } from '../src/lib/approvals';

const NOW = Date.parse('2026-12-10T12:00:00+08:00');
const iso = (ms: number) => new Date(ms).toISOString();
const H = 3600_000;

const turn = (id: string, at: number, drafts: unknown[]) => ({ id, role: 'assistant', text: '', createdAt: iso(at), drafts }) as never;

test('초안: 48시간 안·안 보낸 것만, 위키 정리는 빼고, 오래된 것부터', () => {
  const g = approvalGroups(
    {
      chat: [
        turn('t1', NOW - 2 * H, [{ id: 'a', kind: 'kakao', room: '미소치킨', text: '네 내일 보내드릴게요', followupId: 'f1', who: '미소치킨' }]),
        turn('t2', NOW - 5 * H, [{ id: 'b', kind: 'gmail', to: 'x@y.com', subject: '견적', body: '첨부합니다', followupId: 'f2', who: 'ABC' }]),
        turn('t3', NOW - 1 * H, [{ id: 'c', kind: 'kakao', room: 'r', text: 'sent', followupId: 'f1', status: 'sent' }]),
        turn('t4', NOW - DRAFT_TTL_MS - 1, [{ id: 'd', kind: 'kakao', room: 'old', text: 'old', followupId: 'f1' }]),
        turn('t5', NOW - H, [{ id: 'e', kind: 'brainNote', text: '위키', note: {} }]),
      ],
      followups: [
        { id: 'f1', who: '미소치킨', what: '회신', done: false, createdAt: iso(NOW - 3 * H) },
        { id: 'f2', who: 'ABC', what: '견적', done: false, createdAt: iso(NOW - 6 * H) },
      ],
      todoCandidates: [],
      memoryQueue: [],
    } as never,
    NOW,
  );
  assert.deepEqual(g.drafts.map((d) => d.draft.id), ['b', 'a']);
  assert.equal(g.drafts[0].preview, '견적 — 첨부합니다');
  assert.equal(g.drafts[1].nudge, false);
});

test('초안: 사장님이 직접 답해 회신 대기가 끝났으면 뺀다', () => {
  const g = approvalGroups(
    {
      chat: [turn('t1', NOW - H, [{ id: 'a', kind: 'kakao', room: '미소', text: 'x', followupId: 'f1' }])],
      followups: [{ id: 'f1', who: '미소', what: '회신', done: true, createdAt: iso(NOW - 2 * H) }],
    } as never,
    NOW,
  );
  assert.equal(g.drafts.length, 0);
});

test('사장님이 부탁한 메일 카드(#230): 회신 대기가 없어도 보낼 때까지 보이고, 보냈거나 취소·이틀 지나면 빠진다', () => {
  const m = (id: string, extra: object = {}) => ({ id, kind: 'gmail', to: 'buyer@a.example', subject: 'Re: 문의', body: '다시 여쭙니다', threadId: 'me@kf.example|~|T1', cat: 'chat', ...extra });
  const g = approvalGroups(
    {
      chat: [
        turn('t1', NOW - 2 * H, [m('live')]),
        turn('t2', NOW - H, [m('sent', { status: 'sent', mail: { sentAt: iso(NOW - H) } }), m('cancelled', { status: 'cancelled' })]),
        turn('t3', NOW - DRAFT_TTL_MS - 1, [m('old')]),
        // 도로시가 먼저 올린 메일 재촉(cat 없음)은 예전 규칙 그대로: 받을 것이 없으면 뺀다.
        turn('t4', NOW - H, [{ id: 'nudge', kind: 'gmail', to: 'x@y.example', subject: 'Re: a', body: 'b', who: '없는상대' }]),
      ],
      followups: [],
      todoCandidates: [],
      memoryQueue: [],
    } as never,
    NOW,
  );
  assert.deepEqual(g.drafts.map((d) => d.draft.id), ['live']);
  assert.equal(g.drafts[0].nudge, false);
  assert.equal(g.drafts[0].who, 'buyer@a.example');
  assert.equal(g.drafts[0].turnId, 't1');
  assert.equal(g.total, 1);
  // '이름 <주소>'로 쓴 받는 사람은 제목에 이름만 보인다.
  const named = approvalGroups({ chat: [turn('t1', NOW - H, [m('n', { to: 'Kim Buyer <buyer@a.example>' })])], followups: [], todoCandidates: [], memoryQueue: [] } as never, NOW);
  assert.equal(named.drafts[0].who, 'Kim Buyer');
});

test('기한 지난 받을 것: 재촉 초안이 이미 있으면 그쪽(초안)에만, 기한 순', () => {
  const g = approvalGroups(
    {
      chat: [turn('t1', NOW - H, [{ id: 'n', kind: 'kakao', room: '박과장', text: '재촉', who: '박과장' }])],
      followups: [
        { id: 'a1', who: '박과장', what: 'B/L', done: false, direction: 'awaiting', dueAt: iso(NOW - 2 * H), createdAt: iso(NOW - 48 * H) },
        { id: 'a2', who: '김대표', what: '패킹리스트', done: false, direction: 'awaiting', dueAt: iso(NOW - 1 * H), createdAt: iso(NOW - 48 * H) },
        { id: 'a3', who: '이사장', what: '입금', done: false, direction: 'awaiting', dueAt: iso(NOW - 5 * H), createdAt: iso(NOW - 48 * H) },
        { id: 'a4', who: '최', what: '미래', done: false, direction: 'awaiting', dueAt: iso(NOW + 5 * H), createdAt: iso(NOW) },
        { id: 'a5', who: '정', what: '받음', done: true, direction: 'awaiting', dueAt: iso(NOW - 5 * H), createdAt: iso(NOW) },
      ],
    } as never,
    NOW,
  );
  assert.deepEqual(g.drafts.map((d) => d.nudge), [true]);
  assert.deepEqual(g.late.map((l) => l.id), ['a3', 'a2']);
});

test('후보·기억: 출처 글, 합계, 빈 값에도 멈추지 않음', () => {
  const g = approvalGroups(
    {
      todoCandidates: [{ id: 'c1', title: '샘플 보내기', who: '김', room: '통화: 김', source: 'call', createdAt: iso(NOW) }],
      memoryQueue: [{ id: 'm1', category: '', content: '김 대표는 냉동 화물만', createdAt: iso(NOW) }],
    } as never,
    NOW,
  );
  assert.equal(g.cands[0].from, '통화 · 통화: 김');
  assert.equal(g.mems[0].category, '기타');
  assert.equal(g.total, 2);
  assert.equal(approvalGroups({} as never, NOW).total, 0);
});

test('재촉 부탁 글', () => {
  assert.equal(nudgeAsk('박과장', 'B/L'), '박과장에게 B/L 아직 못 받았어. 정중하게 재촉하는 메시지 초안 써 줘.');
});
