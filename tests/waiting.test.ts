// 회신 대기·받을 것(waiting): 업무 시간 계산, 광고 방 걸러내기, '보내 주세요' 요청 감지, 서류마감 기준 기한,
// 오래 답 못 한 방 찾기, 초안 프롬프트·응답 파싱, 알림 글. 모두 순수 함수(Haiku 호출 없음).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as w from '../src/lib/waiting';
import type { Sailing } from '../src/lib/types';

const H = 3600000;
const at = (s: string) => Date.parse(s + '+08:00');
const sail: Sailing[] = [{ id: 's1', carrier: 'HMM', voyageNo: '18차', docCutoff: '2026-12-03', createdAt: '', source: 'manual' }];
const ask = at('2026-11-30T10:00:00');

test('business hours and Manila quiet hours', () => {
  assert.equal(w.businessMsBetween(at('2026-11-30T09:00:00'), at('2026-11-30T12:00:00')), 3 * H); // Mon
  assert.equal(w.businessMsBetween(at('2026-11-29T09:00:00'), at('2026-11-29T18:00:00')), 0); // Sun
  assert.equal(w.businessMsBetween(at('2026-11-28T18:00:00'), at('2026-11-30T09:00:00')), 2 * H); // Sat 18-19 + Mon 8-9
  assert.equal(w.businessMsBetween(at('2026-11-30T21:00:00'), at('2026-12-01T07:30:00')), 0);
  assert.equal(w.isQuietManila(at('2026-11-30T22:10:00')), true);
  assert.equal(w.isQuietManila(at('2026-11-30T06:59:00')), true);
  assert.equal(w.isQuietManila(at('2026-11-30T07:00:00')), false);
});

test('ad-like rooms are skipped', () => {
  assert.equal(w.isAdLike({ time: 1, app: '카카오톡', conversation: 'CU', sender: 'CU', text: '(광고) 12월 행사 안내' }), true);
  assert.equal(w.isAdLike({ time: 1, app: '카카오톡', conversation: '강사장님', sender: '강사장님', text: '내일 픽업 가능할까요?' }), false);
  assert.equal(w.isAdLike({ time: 1, app: '카카오톡', conversation: '카카오페이', sender: '카카오페이', text: '결제 완료' }), true);
  assert.equal(w.isAdLike({ time: 1, app: 'Viber', conversation: 'com.viber.voip', sender: 'x', text: 'y' }), true);
  assert.equal(w.isAdLike({ time: 1, app: '카카오톡', conversation: '쇼핑몰', sender: '쇼핑몰', text: '무료수신거부 080-123-4567' }), true);
});

test('detectAsk: only real requests for something to be sent', () => {
  const a1 = w.detectAsk('사장님 패킹리스트랑 인보이스 오늘 중으로 보내주세요');
  assert.deepEqual(a1?.items, ['패킹리스트', '인보이스']);
  assert.equal(a1?.what, '패킹리스트·인보이스 받기');
  assert.equal(w.detectAsk('인보이스 보내드립니다. 확인 부탁드려요'), null);
  assert.equal(w.detectAsk('인보이스 확인해 주세요'), null);
  assert.equal(w.detectAsk('Please send the packing list and CBM by tomorrow')?.items.join(','), '패킹리스트,CBM');
  assert.equal(w.detectAsk('Attached is the invoice, please check'), null);
  assert.equal(w.detectAsk('입금 부탁드립니다')?.kind, 'pay');
  assert.equal(w.detectAsk('입금했습니다 확인 부탁드려요'), null);
  assert.equal(w.detectAsk('네 알겠습니다 감사합니다'), null);
  assert.equal(w.detectAsk('박스 사이즈 알려주세요')?.items.join(), 'CBM');
  assert.equal(w.detectAsk('서류랑 패킹리스트 부탁해요')?.items.join(), '패킹리스트');
});

test('awaitingDue: a day before the booked doc cut-off, 10:00 Manila', () => {
  const d1 = w.awaitingDue(ask, 'doc', '18차 패킹리스트', sail);
  assert.equal(d1.dueAt, new Date(at('2026-12-02T10:00:00')).toISOString());
  assert.match(d1.dueNote!, /HMM 18차 서류마감 12\/03 하루 전/);
  const d2 = w.awaitingDue(ask, 'doc', '패킹리스트', sail);
  assert.match(d2.dueNote!, /^다음 서류마감 12\/03/);
  // 자동으로 모은(부킹 안 한) 배는 기한의 근거로 쓰지 않는다.
  const d3 = w.awaitingDue(ask, 'doc', '패킹리스트', [{ ...sail[0], source: 'auto' }]);
  assert.equal(d3.dueNote, undefined);
  assert.equal(d3.dueAt, new Date(at('2026-12-01T10:00:00')).toISOString());
  const d4 = w.awaitingDue(at('2026-11-28T15:00:00'), 'doc', 'x', []); // Sat → Mon
  assert.equal(d4.dueAt, new Date(at('2026-11-30T10:00:00')).toISOString());
  const d5 = w.awaitingDue(ask, 'pay', 'x', sail);
  assert.equal(d5.dueAt, new Date(at('2026-12-03T10:00:00')).toISOString());
  // 마감이 오늘이면 두 시간 뒤.
  const d6 = w.awaitingDue(at('2026-12-03T09:00:00'), 'doc', '18차', sail);
  assert.equal(d6.dueAt, new Date(at('2026-12-03T11:00:00')).toISOString());
});

test('findWaitingRooms, draft prompt/parse and notification copy', () => {
  const now = at('2026-11-30T15:00:00');
  const msgs = [
    { time: at('2026-11-30T10:00:00'), app: '카카오톡', conversation: '강사장님', sender: '강사장님', text: '내일 픽업 가능할까요?' },
    { time: at('2026-11-30T14:30:00'), app: '카카오톡', conversation: '가나푸드', sender: '가나푸드', text: '견적 부탁드려요' }, // 30분 → 아직
    { time: at('2026-11-30T09:00:00'), app: '카카오톡', conversation: 'CU', sender: 'CU', text: '(광고) 행사' },
    { time: at('2026-11-30T09:00:00'), app: '카카오톡', conversation: '세나', sender: '세나', text: 'CBM 3.2입니다' },
    { time: at('2026-11-30T09:30:00'), app: '카카오톡', conversation: '세나', sender: '세나', text: '네 알겠습니다 사장님' },
    { time: at('2026-11-30T09:00:00'), app: '문자', conversation: 'BDO', sender: 'BDO', text: 'deposit' },
    { time: at('2026-11-30T08:00:00'), app: '카카오톡', conversation: '환전방A', sender: 'a', text: '환율 58.1' },
    { time: at('2026-11-30T11:00:00'), app: 'Viber', conversation: 'Maria', sender: 'Maria', text: 'hello sir when ETA' },
    { time: at('2026-11-30T11:05:00'), app: 'Viber', conversation: 'Maria', sender: 'Maria', text: '알림 답장 보낸 말' },
  ];
  const rooms = w.findWaitingRooms(msgs, {
    now,
    skipApps: ['문자'],
    skipRooms: ['환전방A'],
    repliedAfter: (room, _app, since) => room === '세나' && since < at('2026-11-30T12:00:00'),
    ownText: (room, text) => room === 'Maria' && text === '알림 답장 보낸 말',
  });
  assert.deepEqual(rooms.map((r) => r.room), ['강사장님']);
  const rooms2 = w.findWaitingRooms(msgs, { now, skipApps: ['문자'], skipRooms: ['환전방A'] });
  assert.deepEqual(rooms2.map((r) => r.room).sort(), ['Maria', '세나', '강사장님'].sort());
  const rooms3 = w.findWaitingRooms(msgs, {
    now,
    skipApps: ['문자'],
    skipRooms: ['환전방A'],
    alreadyAlerted: (k, t) => k === w.roomKey('카카오톡', '강사장님') && t === msgs[0].time,
  });
  assert.ok(!rooms3.some((r) => r.room === '강사장님'));

  const a1 = w.detectAsk('사장님 패킹리스트랑 인보이스 오늘 중으로 보내주세요')!;
  const p = w.buildDraftPrompt({
    rooms: rooms2,
    nudges: [w.makeAwaiting({ id: 'x', who: '세나', ask: a1, askAt: ask, source: '카카오톡', text: '18차', sailings: sail })],
    style: '짧게 말함',
    now,
  });
  assert.match(p.user, /\[R1\]/);
  assert.match(p.user, /\[N1\] 세나 · 패킹리스트·인보이스 받기/);
  const parsed = w.parseDraftJson('여기요 {"rooms":[{"id":"R1","kind":"reply","gist":"픽업 여부","draft":"네 가능합니다"},{"id":"R2","kind":"weird"}],"nudges":[{"id":"N1","draft":"패킹리스트 부탁드려요"}]} 끝');
  assert.equal(parsed.rooms[0].kind, 'reply');
  assert.equal(parsed.rooms[1].kind, 'skip');
  assert.equal(parsed.nudges[0].draft, '패킹리스트 부탁드려요');
  assert.deepEqual(w.parseDraftJson('garbage'), { rooms: [], nudges: [] });

  const txt = w.digestText({
    rooms: [{ room: '강사장님', app: '카카오톡', gist: '픽업 여부', lastAt: msgs[0].time }],
    nudges: [{ who: '세나', what: '패킹리스트 받기', line: '기한 지남(12/02 10:00)' }],
    alerts: ['김 대표 견적 요청'],
    unverified: true,
    hasDrafts: true,
    now,
  });
  assert.match(txt, /^🔎 도로시가 확인했어요 · 회신 대기 1곳 · 받을 것 1건/);
  assert.match(txt, /• \[강사장님\(카톡\)\]\(dorothy:\/src\?k=msg&app=[^)]+&room=[^)]+\) — 픽업 여부/);
  assert.match(txt, /• 김 대표 견적 요청/);
  const linked = w.digestText({ rooms: [], nudges: [], alerts: [{ text: '세나 BL 보냄', href: 'dorothy:/src?k=msg&app=x&room=y' }], unverified: false, hasDrafts: false, now });
  assert.match(linked, /• \[세나 BL 보냄\]\(dorothy:\/src\?k=msg&app=x&room=y\)/);
  assert.match(linked, /줄을 누르면 원래 앱/);
  assert.match(w.notifyCopy({ rooms: [], nudges: [{ who: '세나', what: 'x', line: '' }], hasDrafts: false, alerts: [{ text: '세나 BL 보냄', href: 'dorothy:/src?k=call&n=123' }] }).body, /새로 온 것: 세나 BL 보냄$/);
  assert.match(txt, /• 세나 — 패킹리스트 받기 · 기한 지남/);
  assert.match(txt, /\[보내기\]를 눌러야만 보내져요/);
  const room = { room: '강사장님', app: '카카오톡', gist: '픽업 여부', lastAt: 0 };
  assert.equal(w.notifyCopy({ rooms: [room], nudges: [], hasDrafts: true }).title, '강사장님: 회신 초안 준비됨');
  assert.match(w.notifyCopy({ rooms: [room], nudges: [{ who: '세나', what: '패킹리스트 받기', line: '' }], hasDrafts: true }).title, /회신 대기 1곳 · 받을 것 1건/);
  const d1 = w.awaitingDue(ask, 'doc', '18차 패킹리스트', sail);
  assert.ok(w.dueLine({ dueAt: d1.dueAt, dueNote: d1.dueNote }, now));
});

test('names, numbers, mail addresses', () => {
  assert.equal(w.sameNumber('+63 917 123 4567', '09171234567'), true);
  assert.equal(w.sameName('세나', '세나글로벌'), true);
  assert.equal(w.sameName('a', 'abc'), false);
  assert.equal(w.mailName('"Kim Lee" <kim@x.com>, b@y.com'), 'Kim Lee');
  assert.equal(w.mailAddress('"Kim Lee" <kim@x.com>, b@y.com'), 'kim@x.com');
  assert.equal(w.mailAddress('kim@x.com'), 'kim@x.com');
  assert.equal(w.mailName('kim@x.com'), 'kim@x.com');
});

test('awaitingFromSend: a sent "please send" becomes 받을 것', () => {
  const af = w.awaitingFromSend({ kind: 'kakao', room: '강사장님', text: '18차 패킹리스트 보내주세요' }, sail, ask);
  assert.equal(af?.direction, 'awaiting');
  assert.equal(af?.via?.to, '강사장님');
  assert.equal(w.awaitingFromSend({ kind: 'kakao', room: '강사장님', text: '네 내일 픽업 갑니다' }, sail, ask), null);
  const ag = w.awaitingFromSend({ kind: 'gmail', to: 'Kim <kim@x.com>', subject: 'Invoice request', body: 'Please send the invoice', threadId: 't' }, sail, ask);
  assert.equal(ag?.who, 'Kim');
});
