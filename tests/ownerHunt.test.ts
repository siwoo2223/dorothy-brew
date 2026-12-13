import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isOwnerQuestion, isWatchedRoom, ownerReplyDraft, ownerReport, questionTokens, rankOwners, DEFAULT_HUNT_ROOMS } from '../src/lib/ownerHuntText';
import type { ChatLine } from '../src/lib/unidentifiedText';

const T0 = new Date(2026, 11, 13, 10, 0).getTime();
const line = (room: string, text: string, dt = -3600_000): ChatLine => ({ time: T0 + dt, app: '카카오톡', room, sender: room, text });

describe('owner hunt', () => {
  it('watches 한국지사 / KF물류 rooms', () => {
    assert.equal(isWatchedRoom('KF 물류 한국', DEFAULT_HUNT_ROOMS), true);
    assert.equal(isWatchedRoom('KF한국지사 업무방', DEFAULT_HUNT_ROOMS), true);
    assert.equal(isWatchedRoom('홍길동', DEFAULT_HUNT_ROOMS), false);
  });

  it('spots owner questions', () => {
    assert.equal(isOwnerQuestion('김치 3박스 들어왔는데 누구꺼에요?'), true);
    assert.equal(isOwnerQuestion('이름 없는 박스 확인 부탁드려요'), true);
    assert.equal(isOwnerQuestion('신원미상 화물 1건'), true);
    assert.equal(isOwnerQuestion('내일 출고 예정입니다'), false);
  });

  it('pulls words and numbers out of the question', () => {
    const t = questionTokens('김치는 3박스, 송장 1234-5678-9012 누구꺼에요?');
    assert.deepEqual(t.numbers, ['123456789012']);
    assert.ok(t.words.includes('김치'));
    assert.ok(!t.words.includes('누구꺼에요'));
    assert.ok(!t.words.includes('송장'));
  });

  it('ranks customer rooms, numbers weigh more, the asking room is skipped', () => {
    const t = questionTokens('김치 라면 송장 1234-5678-9012 누구꺼?');
    const c = rankOwners(t, [
      line('홍길동', '김치 보냈어요'),
      line('김철수', '송장번호 123456789012 입니다'),
      line('KF한국지사', '김치 라면 누구꺼?'),
      line('무관', '안녕하세요'),
    ], DEFAULT_HUNT_ROOMS);
    assert.deepEqual(c.map((x) => x.room), ['김철수', '홍길동']);
  });

  it('report and draft', () => {
    const t = questionTokens('김치 누구꺼?');
    const c = rankOwners(t, [line('홍길동', '김치 3박스 보냈어요')], DEFAULT_HUNT_ROOMS);
    const r = ownerReport({ room: 'KF한국지사', text: '김치 누구꺼?', time: T0 }, t, c, ['[화물 7] DRY23 김치']);
    assert.match(r, /후보/);
    assert.match(r, /1\. 홍길동/);
    assert.match(r, /\[화물 7\]/);
    assert.match(ownerReplyDraft(c) ?? '', /홍길동 쪽 화물로 보여요/);
    assert.equal(ownerReplyDraft([]), null);
    assert.match(ownerReport({ room: 'X', text: '누구꺼?' }, questionTokens('누구꺼?'), []), /찾을 낱말/);
  });
});
