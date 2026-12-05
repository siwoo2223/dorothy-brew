// wave4 PB: 예약·감시(watches)·사무실 PC 카톡(officePc)·두 번째 메일함(mailbox)·대신 전화(aiCall)의 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as w from '../src/lib/watches';
import * as o from '../src/lib/officePc';
import * as m from '../src/lib/mailbox';
import * as c from '../src/lib/aiCall';

const base: w.Watch = {
  id: 1, kind: 'voyage_dates', kind_label: '배 날짜', target: 'FROZEN17', label: 'FROZEN17 ETA', prompt: null, repeat: 'watch', time: '09:00',
  weekdays: [], run_at: null, until: null, paused: false, next_run_at: null, last_checked_at: null, last_change_at: null, last_result: null, created_at: '',
};

test('watches: grouping into once / repeat / watch / paused', () => {
  const g = w.groupWatches([
    base,
    { ...base, id: 2, kind: 'run', repeat: 'weekly', weekdays: [4] },
    { ...base, id: 3, kind: 'run', repeat: 'once', run_at: '2026-12-05 09:00:00' },
    { ...base, id: 4, paused: true },
  ]);
  assert.deepEqual([g.watch, g.repeat, g.once, g.paused].map((x) => x.map((y) => y.id)), [[1], [2], [3], [4]]);
});

test('watches: schedule text', () => {
  assert.equal(w.describeSchedule({ ...base, kind: 'run', repeat: 'weekly', weekdays: [4], time: '09:00' }), '매주 금 09:00');
  assert.equal(w.describeSchedule({ ...base, kind: 'run', repeat: 'daily', time: '08:30', until: '2026-12-31' }), '매일 08:30 · 12/31까지');
  assert.equal(w.describeSchedule({ ...base, kind: 'run', repeat: 'once', run_at: '2026-12-05 09:00:00' }), '한 번 12/05 09:00');
  assert.match(w.describeSchedule(base), /바뀌면 알림/);
  assert.equal(w.shortWhen('2026-12-05 09:07:00'), '12/05 09:07');
});

test('watches: voyage code from plain words', () => {
  assert.equal(w.voyageTarget('17차 냉동'), 'FROZEN17');
  assert.equal(w.voyageTarget('드라이 34차'), 'DRY34');
  assert.equal(w.voyageTarget('frozen 17'), 'FROZEN17');
  assert.equal(w.voyageTarget('AIR 5'), 'AIR5');
  assert.equal(w.voyageTarget(' frozen17 '), 'FROZEN17');
});

test('watches: event text says nothing was sent to customers, keeps only app links', () => {
  const t = w.eventChatText({ title: '👀 FROZEN17 ETA — 바뀌었어요', body: '입항일 a → b', link: 'dorothy:/shipment?code=X1', source: 'watch', created_at: '2026-12-01 10:00:00' });
  assert.match(t, /고객에게 보낸 것은 없어요/);
  assert.match(t, /\[열어 보기\]\(dorothy:\/shipment\?code=X1\)/);
  const bad = w.eventChatText({ title: 'x', body: 'y', link: 'https://evil.example', source: 'kakao', created_at: '' });
  assert.doesNotMatch(bad, /evil/);
});

const agent: o.OfficeAgent = { online: true, seen_at: '2026-11-30 10:00:00', age_sec: 185, quiet: false, quiet_hours: '21:00~08:00', busy: false, stopped: false, remaining_today: 100, queue: 2, timezone: 'Asia/Seoul', expire_min: 20 };

test('officePc: agent line shows online age, queue and expiry; offline is explicit', () => {
  assert.equal(o.agentLabel(agent), 'PC 켜짐(3분 전 확인) · 앞에 2건 대기 · 20분 안에 못 보내면 취소');
  assert.equal(o.agentLabel({ ...agent, online: false }), 'PC 꺼짐 — 마지막 확인 11-30 10:00');
  assert.equal(o.agentLabel({ ...agent, online: false, seen_at: '' }), 'PC 꺼짐 — 연결된 적 없음');
  assert.match(o.agentLabel({ ...agent, stopped: true }), /중지/);
  assert.match(o.agentLabel({ ...agent, quiet: true }), /쉬는 시간/);
  assert.equal(o.agoLabel(30), '방금');
  assert.equal(o.agoLabel(7300), '2시간 전');
});

test('officePc: only an exact room name is used; near names become candidates', () => {
  const rooms: o.OfficeRoom[] = [
    { room: '거래처A 단톡', tab: 'chats', who: '거래처A', from: 'mapped' },
    { room: '거래처B', tab: 'chats', who: '', from: 'pc_list' },
  ];
  assert.equal(o.pickRoom(rooms, '거래처A 단톡').exact?.room, '거래처A 단톡');
  const near = o.pickRoom(rooms, '거래처a');
  assert.equal(near.exact, null);
  assert.deepEqual(near.candidates.map((r) => r.room), ['거래처A 단톡']);
  assert.deepEqual(o.pickRoom(rooms, '없는방').candidates, []);
});

test('mailbox: host for naver and list text', () => {
  assert.equal(m.imapHostFor('a@naver.com'), 'imap.naver.com');
  assert.equal(m.imapHostFor('a@company.ph'), '');
  assert.equal(m.imapHostFor('a@company.ph', 'IMAP.Company.ph '), 'imap.company.ph');
  assert.match(m.formatMailList('네이버 메일', [], '2026-11-23'), /맞는 메일이 없어요/);
  const t = m.formatMailList('네이버 메일', [{ uid: 9, from: 'A <a@x>', subject: 'B/L', date: 'Mon, 30 Nov 2026 10:00:00 +0900 (KST)', unread: true }], '2026-11-23');
  assert.match(t, /\[uid 9\] 🔵 Mon, 30 Nov 2026 10:00:00 \+0900 · A <a@x> · B\/L/);
});

test('aiCall: Philippine business numbers only', () => {
  assert.equal(c.phNumber('0917 123 4567'), '+639171234567');
  assert.equal(c.phNumber('+63 2 8123 4567'), '+63281234567');
  assert.equal(c.phNumber('(02) 8123-4567'), '+63281234567');
  assert.equal(c.phNumber('1800-1-888-1234'), '');
  assert.equal(c.phNumber('+82 10 1234 5678'), '');
  assert.equal(c.phNumber('123'), '');
});

test('aiCall: Manila business hours Mon-Sat 09-18', () => {
  const at = (s: string) => Date.parse(s + '+08:00');
  assert.equal(c.manilaBusinessHours(at('2026-11-30T09:00:00')), true); // Mon
  assert.equal(c.manilaBusinessHours(at('2026-11-30T18:00:00')), false);
  assert.equal(c.manilaBusinessHours(at('2026-11-29T10:00:00')), false); // Sun
  assert.equal(c.manilaBusinessHours(at('2026-12-05T11:00:00')), true); // Sat
});

test('aiCall: script always starts with the AI + transcription disclosure and the hard limits', () => {
  const s = c.callScript({ goal: 'Ask when the container is released', may_say: '', must_not: '' });
  assert.match(s.split('\n')[0], /AI assistant .* transcribed/);
  assert.match(s, /가격·결제·취소·계약 동의/);
  assert.match(c.transcriptText('x1', [{ who: '상대', text: 'Tomorrow' }], ''), /1\. 상대: Tomorrow/);
});

test('aiCall: off by default', async () => {
  assert.equal(await c.aiCallEnabled(), false);
});

test('pickRoom: 대소문자만 다른 같은 방은 PC 카톡 실제 이름으로', async () => {
  const o = await import('../src/lib/officePc');
  const rooms = [
    { room: 'manila office', tab: 'chats', who: '', from: 'mapped' as const },
    { room: 'MANILA OFFICE', tab: 'chats', who: '', from: 'pc_list' as const },
    { room: 'KF - 오선영 (세부)', tab: 'chats', who: '', from: 'pc_list' as const },
  ];
  assert.equal(o.pickRoom(rooms, 'manila office').exact?.room, 'MANILA OFFICE');
  assert.equal(o.pickRoom(rooms, 'Manila  Office').exact?.room, 'MANILA OFFICE');
  assert.equal(o.pickRoom(rooms, 'KF-오선영(세부)').exact?.room, 'KF - 오선영 (세부)');
  const two = [...rooms, { room: 'Manila Office', tab: 'chats', who: '', from: 'pc_list' as const }];
  assert.equal(o.pickRoom(two, 'manila office').exact, null);
});
