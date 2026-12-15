import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';

import {
  dropOfficeDupes,
  formatOfficeInbox,
  forThisDevice,
  isQuestion,
  looksGarbled,
  markGarbled,
  OCR_TAG,
  manilaToMs,
  OFFICE_APP,
  OFFICE_VIBER_APP,
  officeHandledIds,
  officeReplied,
  officeSource,
  toMessages,
  viberStall,
  type OfficeInbox,
} from '../src/lib/officeInbox';
import type { Followup } from '../src/lib/types';
import { findWaitingRooms } from '../src/lib/waiting';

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

test('폰 알림에서 온 줄: 카카오톡으로, 보낸 사람 그대로, 깨짐 표시 없이', () => {
  const pc = { room: 'A', preview: '했는:및 언제품', time_label: '', unread: 1, seen_at: '2026-12-15 10:00:00' };
  const phone = { ...pc, room: 'Bob KIM, KF 손팀장', source: 'phone', sender: 'Bob KIM', seen_at: '2026-12-15 10:01:00' };
  const m = toMessages([pc, phone]);
  assert.deepEqual(m[1], { time: manilaToMs(phone.seen_at), app: '카카오톡', conversation: 'Bob KIM, KF 손팀장', sender: 'Bob KIM', text: '했는:및 언제품' });
  assert.ok(m[0].text.startsWith(OCR_TAG));
  assert.deepEqual(forThisDevice([pc, phone], true), [pc]);
  assert.deepEqual(forThisDevice([pc, phone], false), [pc, phone]);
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

// ───── #197 ─────
test('toMessages: 바이버 방은 바이버(사무실 PC)로, 앞머리 뗀 이름', () => {
  const m = toMessages([
    { room: '[바이버] Port Agent', preview: 'ETA?', time_label: '9:10 AM', unread: 1, seen_at: '2026-12-07 09:11:00' },
    { room: 'KF - 손님', preview: '안녕하세요', time_label: '오전 9:12', unread: 1, seen_at: '2026-12-07 09:12:00' },
  ]);
  assert.deepEqual(
    m.map((x) => [x.app, x.conversation, x.sender]),
    [
      [OFFICE_VIBER_APP, 'Port Agent', 'Port Agent'],
      [OFFICE_APP, 'KF - 손님', 'KF - 손님'],
    ],
  );
  assert.deepEqual(officeSource('[바이버]방'), { app: OFFICE_VIBER_APP, room: '방', viber: true });
});

test('formatOfficeInbox: 바이버 시간은 (바이버 …)', () => {
  const out = formatOfficeInbox(
    { agent, items: [{ room: '[바이버] Port Agent', preview: 'ok', time_label: '9:10 AM', unread: 1, seen_at: '2026-12-05 09:11:00' }] },
    manilaToMs('2026-12-05 10:00:00'),
  );
  assert.match(out, /\[\[바이버\] Port Agent\] 12-05 09:11 \(바이버 9:10 AM\): ok/);
  assert.doesNotMatch(out, /카톡 9:10/);
});

const T = (s: string) => manilaToMs(s);

test('officeReplied: 같은 앱 쪽 답장만, 그 말 뒤에', () => {
  const handled = [
    { room: '[바이버] Port Agent', seen_at: '2026-12-07 10:00:00' },
    { room: 'KF - 손님', seen_at: '2026-12-07 11:00:00' },
  ];
  assert.ok(officeReplied(handled, 'Port Agent', OFFICE_VIBER_APP, T('2026-12-07 09:00:00')));
  assert.ok(!officeReplied(handled, 'Port Agent', OFFICE_APP, T('2026-12-07 09:00:00')), '바이버 답장은 카톡 방을 지우지 않음');
  assert.ok(!officeReplied(handled, 'Port Agent', OFFICE_VIBER_APP, T('2026-12-07 10:30:00')), '답장 뒤에 새로 온 말');
  assert.ok(officeReplied(handled, 'KF - 손님', '카카오톡', T('2026-12-07 10:00:00')), '휴대폰 카톡 방도 PC 답장으로');
  assert.ok(!officeReplied(handled, 'KF - 손님', '텔레그램', T('2026-12-07 10:00:00')));
  assert.ok(!officeReplied(undefined, 'KF - 손님', OFFICE_APP, 0));
});

test('회신 대기: 사무실 PC 메시지가 들어가고, PC 에서 답장한 방은 빠진다', () => {
  const office: OfficeInbox = {
    agent,
    items: [
      { room: 'KF - 손님', preview: '20피트 가능한가요?', time_label: '오전 9:00', unread: 1, seen_at: '2026-12-07 09:00:00' },
      { room: '[바이버] Port Agent', preview: 'Please confirm ETA', time_label: '9:05 AM', unread: 1, seen_at: '2026-12-07 09:05:00' },
    ],
    handled: [{ room: '[바이버] Port Agent', seen_at: '2026-12-07 09:30:00' }],
  };
  const now = T('2026-12-07 15:00:00');
  const rooms = findWaitingRooms(toMessages(office.items), {
    now,
    repliedAfter: (room, app, t) => officeReplied(office.handled, room, app, t),
  });
  assert.deepEqual(
    rooms.map((r) => [r.app, r.room]),
    [[OFFICE_APP, 'KF - 손님']],
  );
});

test('dropOfficeDupes: 휴대폰 카톡에도 있는 방이면 PC 쪽은 뺀다', () => {
  const rooms = [
    { app: OFFICE_APP, room: 'KF - 손님' },
    { app: '카카오톡', room: 'KF - 손님' },
    { app: OFFICE_APP, room: '다른방' },
    { app: OFFICE_VIBER_APP, room: 'KF - 손님' },
  ];
  assert.deepEqual(
    dropOfficeDupes(rooms).map((r) => `${r.app}|${r.room}`),
    ['카카오톡|KF - 손님', `${OFFICE_APP}|다른방`, `${OFFICE_VIBER_APP}|KF - 손님`],
  );
});

test('officeHandledIds: 사무실 PC 에서 답장한 회신 대기만 빠진다', () => {
  const f = (id: string, extra: Partial<Followup>): Followup => ({
    id,
    who: 'KF - 손님',
    what: '답장: 견적 문의',
    done: false,
    createdAt: new Date(T('2026-12-07 09:00:00')).toISOString(),
    direction: 'owe',
    ...extra,
  });
  const open = [
    f('a', { source: OFFICE_APP, via: { kind: 'kakao', to: 'KF - 손님' } }),
    f('b', { source: OFFICE_VIBER_APP, who: 'Port Agent' }),
    f('c', { source: OFFICE_APP, createdAt: new Date(T('2026-12-07 12:00:00')).toISOString() }), // 답장 뒤에 생김
    f('d', { source: OFFICE_APP, direction: 'awaiting' }), // 받을 것은 상대가 답해야 빠짐
    f('e', { source: 'Gmail' }),
    f('g', { source: OFFICE_APP, done: true }),
    f('h', { source: '카카오톡', what: '부재중 전화 → 전화 회신' }),
  ];
  const handled = [
    { room: 'KF - 손님', seen_at: '2026-12-07 10:00:00' },
    { room: '[바이버] Port Agent', seen_at: '2026-12-07 10:00:00' },
  ];
  assert.deepEqual(officeHandledIds(open, handled), ['a', 'b']);
  assert.deepEqual(officeHandledIds(open, []), []);
});

test('viberStall: 낮에 2시간 넘게 멈추면 한 번만', () => {
  const a = { ...agent, inbox_ok_at_viber: '2026-12-07 09:00:00', now: '2026-12-07 11:30:00' };
  const noon = T('2026-12-07 11:30:00');
  const d = viberStall(a, noon, null);
  assert.ok(d.alert);
  if (d.alert) {
    assert.equal(d.okAt, '2026-12-07 09:00:00');
    assert.match(d.reason, /바이버 창이 닫혀 있거나.*12-07 09:00\(2시간 전\)/);
  }
  assert.equal(viberStall(a, noon, '2026-12-07 09:00:00').alert, false, '같은 멈춤은 다시 안 알림');
  assert.equal(viberStall({ ...a, now: '2026-12-07 10:30:00' }, T('2026-12-07 10:30:00'), null).alert, false, '2시간 안');
  assert.equal(viberStall(a, T('2026-12-07 22:00:00'), null).alert, false, '밤');
  assert.equal(viberStall(a, T('2026-12-07 07:30:00'), null).alert, false, '이른 아침');
  assert.equal(viberStall({ ...a, inbox_check: false }, noon, null).alert, false, '읽기 꺼짐');
  assert.equal(viberStall({ ...a, inbox_ok_at_viber: '' }, noon, null).alert, false, '옛 도우미(신호 없음)');
  const off = viberStall({ ...a, online: false, seen: '2026-12-07 09:01:00' }, noon, null);
  assert.ok(off.alert && /도우미 연결이 끊겼어요\(마지막 연결 12-07 09:01\)/.test(off.reason));
  // 서버 시각이 없으면 휴대폰 시각으로
  assert.ok(viberStall({ ...a, now: '' }, noon, null).alert);
});

describe('#271 글자 인식으로 깨진 미리보기', () => {
  it('깨진 줄을 알아본다', () => {
    assert.equal(looksGarbled('안녕6kÅtl으'), true);
    assert.equal(looksGarbled('이거 이번주로 예상 되신다 했는:및 언제품 기능말'), true);
    assert.equal(looksGarbled('깨진�글자'), true);
  });
  it('보통 문장은 그대로 둔다', () => {
    for (const ok of ['이거 이번주로 예상 되신다 했는데 언제 입고 가능할까요?', 'KF드라이 3박스 20kg 보냈어요', '총2kg 이에요', '사진을 보내셨습니다', 'Hello Åsa', '시간: 3시', 'ㅋㅋ 감사합니다']) {
      assert.equal(looksGarbled(ok), false, ok);
    }
  });
  it('toMessages 가 깨진 줄에만 표시를 단다(한 번만)', () => {
    const msgs = toMessages([
      { room: 'KF - 고객', preview: '안녕6kÅtl으', time_label: '', unread: 1, seen_at: '2026-12-13 10:00:00' },
      { room: 'KF - 고객2', preview: '내일 보낼게요', time_label: '', unread: 1, seen_at: '2026-12-13 10:01:00' },
    ]);
    assert.equal(msgs[0].text, `${OCR_TAG}안녕6kÅtl으`);
    assert.equal(msgs[1].text, '내일 보낼게요');
    assert.equal(markGarbled(msgs[0].text), msgs[0].text);
  });
});
