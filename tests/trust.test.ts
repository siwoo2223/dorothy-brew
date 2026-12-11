// 신뢰 계기판: 닮은 정도·결과 분류·묵힘 쓸어 담기·종류별 성적. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { draftCat, mergeLog, sentEntry, similarity, sweepExpired, trustStats, verdict, type TrustEntry } from '../src/lib/trust';
import type { ChatTurn } from '../src/lib/types';

const NOW = Date.parse('2026-12-11T10:00:00+08:00');
const H = 3600_000;

test('닮은 정도: 같음 1, 공백 차이 무시, 많이 고치면 낮음', () => {
  assert.equal(similarity('네 확인했습니다', '네  확인했습니다\n'), 1);
  assert.ok(similarity('내일 오전에 보내드릴게요', '내일 오후에 보내드릴게요') > 0.9);
  assert.ok(similarity('내일 보내드릴게요', '이번 주 금요일까지 B/L 원본 보내드리겠습니다') < 0.6);
  assert.equal(similarity('', 'a'), 0);
});

test('보낸 결과: 조금 고친 건 그대로, 많이 고치면 원문·보낸 글을 남김', () => {
  assert.deepEqual(sentEntry('k', 'reply', '네 확인했습니다.', '네 확인했습니다', NOW), { key: 'k', at: NOW, cat: 'reply', outcome: 'asis' });
  const e = sentEntry('k', 'reply', '내일 보내드릴게요', '금요일까지 원본 보내드리겠습니다', NOW);
  assert.equal(e.outcome, 'edited');
  assert.equal(e.before, '내일 보내드릴게요');
  assert.ok(e.ratio! < 0.95);
});

test('종류 짐작: 적힌 cat 우선, 예전 초안은 id·연결로', () => {
  assert.equal(draftCat({ id: 'd-x-r0', cat: 'dunning' }), 'dunning');
  assert.equal(draftCat({ id: 'd-x-dun1' }), 'dunning');
  assert.equal(draftCat({ id: 'd-x-r0', followupId: 'wr-1' }), 'reply');
  assert.equal(draftCat({ id: 'd-x-n0' }), 'nudge');
});

test('묵힘: 48시간 지난 손대지 않은 초안만, 이미 센 것·보낸 것·위키 노트는 뺌', () => {
  const turn = (id: string, hoursAgo: number, drafts: ChatTurn['drafts']): ChatTurn => ({ id, role: 'assistant', text: '', createdAt: new Date(NOW - hoursAgo * H).toISOString(), drafts }) as ChatTurn;
  const chat = [
    turn('t1', 50, [
      { id: 'a', kind: 'kakao', room: 'r', text: 'x', followupId: 'f' },
      { id: 'b', kind: 'kakao', room: 'r', text: 'x', status: 'sent' },
      { id: 'c', kind: 'kakao', room: 'r', text: 'x' },
    ]),
    turn('t2', 10, [{ id: 'd', kind: 'kakao', room: 'r', text: 'x' }]),
  ];
  const out = sweepExpired(chat, new Set(['t1:c']), NOW);
  assert.deepEqual(out.map((e) => [e.key, e.cat, e.outcome]), [['t1:a', 'reply', 'expired']]);
});

test('성적: 30일 안만, 표본·비율로 맡길 준비 판단', () => {
  const mk = (i: number, outcome: TrustEntry['outcome'], cat: TrustEntry['cat'] = 'reply', at = NOW - H): TrustEntry => ({ key: `${cat}${i}`, at, cat, outcome });
  const log = [
    ...Array.from({ length: 19 }, (_, i) => mk(i, 'asis')),
    mk(19, 'edited'),
    mk(0, 'dropped', 'dunning'),
    mk(1, 'asis', 'dunning'),
    mk(99, 'dropped', 'reply', NOW - 40 * 24 * H), // 30일 밖
  ];
  const [reply, dun] = trustStats(log, NOW);
  assert.equal(reply.cat, 'reply');
  assert.equal(reply.n, 20);
  assert.equal(reply.asisRate, 0.95);
  assert.equal(reply.ready, true);
  assert.match(verdict(reply), /준비/);
  assert.equal(dun.ready, false);
  assert.match(verdict(dun), /2\/20/);
});

test('기록 합치기: 같은 key는 새것, 오래된 순으로 잘림', () => {
  const a: TrustEntry = { key: 'k', at: 1, cat: 'reply', outcome: 'expired' };
  const b: TrustEntry = { key: 'k', at: 2, cat: 'reply', outcome: 'asis' };
  assert.deepEqual(mergeLog([a], [b]), [b]);
});
