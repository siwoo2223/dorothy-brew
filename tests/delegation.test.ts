// 단계적 위임: 맡긴 일 고르기(성적·표본 검사·내용·시간·하루 한도). 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { autoNote, autoVerdict, canDelegate, contentBlock, DAILY_CAP, isSpotCheck, parseDelegation, pickAutoSends, type AutoCtx } from '../src/lib/delegation';
import type { Rule } from '../src/lib/rules';
import { trustStats, type CatStat, type TrustEntry } from '../src/lib/trust';
import type { ChatDraft, ChatTurn } from '../src/lib/types';

const NOW = Date.parse('2026-12-12T11:00:00+08:00'); // 마닐라 오전 11시
const iso = (t: number) => new Date(t).toISOString();
const ready: CatStat = { cat: 'reply', n: 25, asis: 24, edited: 1, dropped: 0, expired: 0, auto: 0, asisRate: 0.96, wasteRate: 0, ready: true };
const notReady: CatStat = { ...ready, n: 10, asis: 10, ready: false };

/** 표본 검사에 안 걸리는 draft id(테스트가 늘 같은 결과를 보게). */
function freeId(turnId: string, start = 0): string {
  for (let i = start; ; i++) if (!isSpotCheck(`${turnId}:d${i}`)) return `d${i}`;
}
const kakao = (id: string, text = '네, 내일 오전에 보내드릴게요.', extra: Partial<ChatDraft> = {}): ChatDraft =>
  ({ id, kind: 'kakao', room: '한빛상사', text, who: '한빛상사', followupId: 'wr-1', cat: 'reply', ...extra }) as ChatDraft;
const turn = (id: string, ageMin: number, drafts: ChatDraft[]): ChatTurn => ({ id, role: 'assistant', text: '회신 대기', createdAt: iso(NOW - ageMin * 60_000), drafts }) as ChatTurn;
const ctx = (over: Partial<AutoCtx> = {}): AutoCtx => ({ modes: { reply: 'auto' }, stats: [ready], rules: [], now: NOW, decided: new Set(), sentToday: 0, ...over });

test('parseDelegation: 답장·재촉만 auto로 받는다(미수 독촉·이상한 값은 버림)', () => {
  assert.deepEqual(parseDelegation({ reply: 'auto', nudge: 'ask', dunning: 'auto', chat: 'auto' }), { reply: 'auto' });
  assert.deepEqual(parseDelegation(null), {});
});

test('canDelegate: 준비됨일 때만, 돈·대화 메시지는 늘 안 됨', () => {
  assert.equal(canDelegate('reply', ready).ok, true);
  assert.equal(canDelegate('reply', notReady).ok, false);
  assert.equal(canDelegate('reply', undefined).ok, false);
  assert.match(canDelegate('dunning', { ...ready, cat: 'dunning' }).why, /돈/);
  assert.equal(canDelegate('chat', { ...ready, cat: 'chat' }).ok, false);
});

test('contentBlock: 금액·사장님 확인·규칙집 상대·PC 카톡은 맡기지 않는다', () => {
  assert.equal(contentBlock(kakao('a'), []), null);
  assert.match(contentBlock(kakao('a', '운임은 ₱12,000입니다'), []) ?? '', /금액/);
  assert.match(contentBlock(kakao('a', '총 350,000원 입금 부탁드려요'), []) ?? '', /금액/);
  assert.match(contentBlock(kakao('a', '사장님 확인 필요: 할인'), []) ?? '', /확인/);
  assert.match(contentBlock(kakao('a', '네', { app: '카카오톡(사무실 PC)' }), []) ?? '', /휴대폰/);
  const rules: Rule[] = [{ id: 'r', kind: 'approve', text: '한빛상사 답장은 내가 직접 본다', updatedAt: '' }];
  assert.match(contentBlock(kakao('a'), rules) ?? '', /규칙집/);
  const tone: Rule[] = [{ id: 'r', kind: 'tone', text: '한빛상사에는 존댓말', updatedAt: '' }];
  assert.equal(contentBlock(kakao('a'), tone), null);
});

test('autoVerdict: 유예 30분 안이면 wait, 지나면 send, 맡기지 않았으면 ask', () => {
  const id = freeId('t1');
  const d = kakao(id);
  assert.equal(autoVerdict(turn('t1', 10, [d]), d, ctx()).v, 'wait');
  assert.equal(autoVerdict(turn('t1', 40, [d]), d, ctx()).v, 'send');
  assert.equal(autoVerdict(turn('t1', 40, [d]), d, ctx({ modes: {} })).v, 'ask');
  assert.equal(autoVerdict(turn('t1', 40, [d]), d, ctx({ stats: [notReady] })).v, 'ask');
  assert.equal(autoVerdict(turn('t1', 60 * 25, [d]), d, ctx()).v, 'ask'); // 24시간 넘음
  assert.equal(autoVerdict(turn('t1', 40, [d]), { ...d, status: 'cancelled' } as ChatDraft, ctx()).v, 'ask');
  assert.equal(autoVerdict(turn('t1', 40, [d]), d, ctx({ decided: new Set([`t1:${id}`]) })).v, 'ask');
  // 송장방 답은 맡겨 둔 답장이어도 늘 사장님이(2026-12-15).
  const sj = { ...d, songjang: { group: 'g', confidence: 'high', evidence: [], candidates: [], tracking: [], sender: null, photos: 0, asked: '' } } as ChatDraft;
  assert.match(autoVerdict(turn('t1', 40, [sj]), sj, ctx()).why, /송장방/);
});

test('표본 검사: 대략 네 건 중 한 건은 사장님께 남는다', () => {
  let spot = 0;
  for (let i = 0; i < 400; i++) if (isSpotCheck(`turn-${i}:d0`)) spot++;
  assert.ok(spot > 60 && spot < 140, `spot=${spot}`);
});

test('pickAutoSends: 밤엔 없음, 오래된 것부터, 하루 한도까지', () => {
  const drafts = Array.from({ length: DAILY_CAP + 3 }, (_, i) => {
    const tid = `t${i}`;
    return turn(tid, 40 + i, [kakao(freeId(tid))]);
  });
  const picked = pickAutoSends(drafts, ctx());
  assert.equal(picked.length, DAILY_CAP);
  assert.equal(picked[0].turnId, `t${DAILY_CAP + 2}`); // 가장 오래된 것
  assert.equal(pickAutoSends(drafts, ctx({ sentToday: DAILY_CAP - 1 })).length, 1);
  const night = Date.parse('2026-12-12T21:00:00+08:00');
  assert.equal(pickAutoSends(drafts, ctx({ now: night })).length, 0);
});

test('trustStats: 대신 보냄은 표본·비율에 안 넣고 따로 센다', () => {
  const log: TrustEntry[] = [
    { key: 'a', at: NOW, cat: 'reply', outcome: 'asis' },
    { key: 'b', at: NOW, cat: 'reply', outcome: 'auto' },
    { key: 'c', at: NOW, cat: 'reply', outcome: 'auto' },
  ];
  const [s] = trustStats(log, NOW);
  assert.equal(s.n, 1);
  assert.equal(s.auto, 2);
  assert.equal(s.asisRate, 1);
  // 대신 보낸 것만 있으면 비율 0(준비됨 아님) — 0으로 나누지 않는다.
  const [only] = trustStats([{ key: 'x', at: NOW, cat: 'nudge', outcome: 'auto' }], NOW);
  assert.equal(only.n, 0);
  assert.equal(only.ready, false);
});

test('autoNote: 맡긴 일만 한 줄, 시간은 마닐라', () => {
  const id = freeId('t9');
  const d = kakao(id);
  const note = autoNote(autoVerdict(turn('t9', 10, [d]), d, ctx()), NOW);
  assert.match(note ?? '', /11:20 이후 도로시가 보내요/);
  assert.equal(autoNote(autoVerdict(turn('t9', 10, [d]), d, ctx({ modes: {} })), NOW), null);
});
