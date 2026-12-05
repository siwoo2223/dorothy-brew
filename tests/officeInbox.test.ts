import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatOfficeInbox, isQuestion, manilaToMs, OFFICE_APP, toMessages, type OfficeInbox } from '../src/lib/officeInbox';

const agent = { online: true, seen: '2026-12-05 10:40:00', inbox_seen_at: '2026-12-05 10:40:00', inbox_check: true };

test('manilaToMs: 마닐라 시각을 UTC ms 로', () => {
  assert.equal(manilaToMs('2026-12-04 20:35:00'), Date.parse('2026-12-04T12:35:00Z'));
  assert.equal(manilaToMs('2026-12-04 20:35'), Date.parse('2026-12-04T12:35:00Z'));
  assert.ok(Number.isNaN(manilaToMs('어제')));
});

test('isQuestion: 고객 문의를 알아본다', () => {
  assert.ok(isQuestion('도착지 다바오 냉동 20피트 가능한가요?'));
  assert.ok(isQuestion('견적 얼마인가요'));
  assert.ok(!isQuestion('감사합니다~'));
});

test('toMessages: 휴대폰 알림 모양으로, 시간순', () => {
  const m = toMessages([
    { room: 'B', preview: '두번째', time_label: '', unread: 1, seen_at: '2026-12-04 21:00:00' },
    { room: 'A', preview: '', time_label: '', unread: 1, seen_at: '2026-12-04 20:35:00' },
    { room: 'X', preview: '깨진 시간', time_label: '', unread: 1, seen_at: '??' },
  ]);
  assert.deepEqual(m.map((x) => x.conversation), ['A', 'B']);
  assert.equal(m[0].app, OFFICE_APP);
  assert.equal(m[0].text, '(미리보기 없음)');
});

test('formatOfficeInbox: 질문·고객방 먼저, 같은 방은 한 줄로', () => {
  const data: OfficeInbox = {
    agent,
    items: [
      { room: '지인', preview: '내일 보자', time_label: '오후 9:00', unread: 1, seen_at: '2026-12-04 21:01:00' },
      { room: 'KF - 동해 (앙헬레스)', preview: '늦은밤 죄송합니다 도착지 다바오 냉동 20피트 가능한가요?', time_label: '오후 8:35', unread: 4, seen_at: '2026-12-04 20:37:00' },
      { room: 'KF - 동해 (앙헬레스)', preview: '늦은밤 죄송합니다', time_label: '오후 8:34', unread: 2, seen_at: '2026-12-04 20:34:00' },
      { room: 'KF - 우홍모 (세부)', preview: '감사합니다~', time_label: '어제', unread: 40, seen_at: '2026-12-04 22:00:00' },
    ],
  };
  const lines = formatOfficeInbox(data, manilaToMs('2026-12-05 07:00:00')).split('\n');
  assert.match(lines[0], /^- ❓ \[KF - 동해 \(앙헬레스\)\] 12-04 20:37 \(카톡 오후 8:35\): .*20피트 가능한가요\?, 안읽음 4 \(외 1번 더 옴\)$/);
  assert.match(lines[1], /^- \[KF - 우홍모/);
  assert.match(lines[2], /^- \[지인\]/);
  assert.equal(lines.length, 3);
});

test('formatOfficeInbox: 비었을 때·도우미 꺼졌을 때 알린다', () => {
  assert.equal(formatOfficeInbox({ agent, items: [] }, manilaToMs('2026-12-05 10:45:00')), '(사무실 PC 카톡에 새로 온 것 없음)');
  const off = formatOfficeInbox({ agent: { ...agent, online: false, seen: '2026-12-04 18:00:00' }, items: [] }, Date.now());
  assert.match(off, /도우미가 꺼져 있거나 연결이 끊김 — 마지막 연결 12-04 18:00/);
  const quiet = formatOfficeInbox({ agent: { ...agent, inbox_seen_at: '2026-12-05 09:00:00' }, items: [] }, manilaToMs('2026-12-05 10:00:00'));
  assert.match(quiet, /마지막으로 읽은 지 60분/);
});
