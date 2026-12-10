// 2026-12-10 #222 광고방 제외 · #224 결재함 초안에 상대 원문.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { approvalGroups } from '../src/lib/approvals';
import { findWaitingRooms, isAdRoomName, isExcludedRoom, isMediaOnly, quoteOf, type WaitMsg } from '../src/lib/waiting';

const H = 3_600_000;
// 화요일 마닐라 오후(영업시간 충분히 지난 뒤).
const now = Date.parse('2026-12-08T09:00:00Z');
const msg = (room: string, text: string, ago: number, sender = room): WaitMsg => ({ app: '카카오톡', conversation: room, sender, text, time: now - ago });

test('광고 방 이름 표기', () => {
  assert.equal(isAdRoomName('신상 30% 할인방'), true);
  assert.equal(isAdRoomName('화장품 도매 월,목 1회'), true);
  assert.equal(isAdRoomName('특가 주 2회 발송'), true);
  assert.equal(isAdRoomName('세부 통관팀'), false);
  assert.equal(isAdRoomName('김사장님'), false);
});

test('사진·프로필만 온 글', () => {
  assert.equal(isMediaOnly('사진을 보냈습니다.'), true);
  assert.equal(isMediaOnly('사진 3장을 보냈습니다.'), true);
  assert.equal(isMediaOnly('프로필을 보냈습니다.'), true);
  assert.equal(isMediaOnly('이모티콘'), true);
  assert.equal(isMediaOnly('사진 보내 주세요'), false);
  assert.equal(isMediaOnly('파일: invoice.pdf'), false);
});

test('제외 목록(부분 일치) + 이름 표기', () => {
  assert.equal(isExcludedRoom('마닐라 맛집 홍보방', ['홍보']), true);
  assert.equal(isExcludedRoom('세부 통관팀', ['홍보']), false);
  assert.equal(isExcludedRoom('50% 세일', []), true);
});

test('회신 대기에서 광고 방·사진만 반복된 방은 빠진다', () => {
  const msgs = [
    msg('신상 30% 할인방', '오늘 특가 안내드립니다', 30 * H),
    msg('사진방', '사진을 보냈습니다.', 32 * H),
    msg('사진방', '사진을 보냈습니다.', 31 * H),
    msg('사진방', '프로필을 보냈습니다.', 30 * H),
    msg('김사장님', '11월 건 통관 상황 확인 부탁드립니다', 30 * H),
  ];
  const rooms = findWaitingRooms(msgs, { now, minBizMs: 1 });
  assert.deepEqual(rooms.map((r) => r.room), ['김사장님']);
  // 사진 한 장만 온 방은 아직 후보로 둔다(물건 사진에 답할 일일 수 있어서).
  const one = findWaitingRooms([msg('고객A', '사진을 보냈습니다.', 30 * H)], { now, minBizMs: 1 });
  assert.equal(one.length, 1);
});

test('quoteOf: 최근 몇 줄, 단체방은 보낸 사람 붙임', () => {
  const recent = [msg('방', '안녕하세요', 5 * H, 'A'), msg('방', '11월 건 통관 상황 확인 부탁드립니다', 4 * H, 'B')];
  assert.equal(quoteOf(recent), '안녕하세요\n11월 건 통관 상황 확인 부탁드립니다');
  assert.equal(quoteOf(recent, true), 'A: 안녕하세요\nB: 11월 건 통관 상황 확인 부탁드립니다');
  assert.equal(quoteOf([]), '');
});

test('결재함 초안: 원문 있으면 보이고, 없으면 빈 칸(화면에 원문 없음)', () => {
  const created = new Date(now - H).toISOString();
  const g = approvalGroups(
    {
      chat: [
        {
          id: 't1',
          role: 'assistant',
          text: 'x',
          createdAt: created,
          drafts: [
            { id: 'a', kind: 'kakao', room: '김사장님', text: '확인해서 알려 드릴게요', who: '김사장님', followupId: 'f1', quote: '11월 건 통관 상황 확인 부탁드립니다' },
            { id: 'b', kind: 'kakao', room: '이대표', text: '네 알겠습니다', who: '이대표', followupId: 'f2' },
            { id: 'c', kind: 'kakao', room: '박과장', text: '패킹리스트 부탁드려요', who: '박과장' },
          ],
        },
      ],
      followups: [
        { id: 'f1', who: '김사장님', what: '답장', done: false, createdAt: created },
        { id: 'f2', who: '이대표', what: '답장', done: false, createdAt: created },
        { id: 'f3', who: '박과장', what: '패킹리스트 받기', done: false, createdAt: created, direction: 'awaiting' },
      ],
      todoCandidates: [],
      memoryQueue: [],
    } as never,
    now,
  );
  const by = Object.fromEntries(g.drafts.map((d) => [d.who, d]));
  assert.equal(by['김사장님'].original, '11월 건 통관 상황 확인 부탁드립니다');
  assert.equal(by['김사장님'].originalLabel, '상대 원문');
  assert.equal(by['이대표'].original, '');
  assert.equal(by['박과장'].original, '패킹리스트 받기');
  assert.equal(by['박과장'].originalLabel, '받을 것');
});
