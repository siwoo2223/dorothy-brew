// 답장 카드 [보내기]의 길 이어 가기(#239, #232): 순서, 분명한 실패에만 다음 길, 모르면 멈춤, 방·메신저 지키기.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { OFFICE_APP } from '../src/lib/officeInbox';
import type { OfficeRoom } from '../src/lib/officePc';
import { autoVerdict, pickAutoSends, type AutoCtx } from '../src/lib/delegation';
import { isKakaoApp, phoneAppFor, planKakaoSend, REPLY_WINDOW_MS, runKakaoSend, SEND_UNSURE, shareViaFor, textHash, type RouteCard, type SendRouteDeps, type UnsureMark } from '../src/lib/sendRoute';
import type { ChatDraft, ChatTurn } from '../src/lib/types';
import { unsureStore } from '../src/lib/sendRouteDeps';

const ROOM = 'KF - 오선영 (세부)';
const TEXT = '네, 확인하고 바로 말씀드릴게요.';
const pc = (room: string, from: OfficeRoom['from'] = 'pc_list'): OfficeRoom => ({ room, tab: '', who: '', from });

type Opts = {
  /** 최근(6시간 안) 알림이 있는 방. */
  recent?: string[];
  /** 오래된 알림 동작까지 포함한 방(안 주면 recent 와 같음). */
  stored?: string[];
  lastApp?: string | null;
  reply?: (room: string) => { ok: boolean; room?: string; app?: string; error?: string } | Error;
  company?: boolean;
  pcRooms?: OfficeRoom[] | Error;
  blocked?: string;
  pcSend?: (room: string) => { ok: boolean; message: string; expiresAt?: string } | Error;
  kakaoShare?: 'kakao' | 'chooser' | null;
  systemShare?: boolean;
  marks?: Map<string, UnsureMark>;
  /** 진짜 저장소(unsureStore)를 끼울 때. */
  unsure?: SendRouteDeps['unsure'];
};

/** 가짜 길들. calls = 실제로 불린 '나가는' 호출(읽기는 안 적음). */
function fake(o: Opts = {}) {
  const calls: string[] = [];
  const marks = o.marks ?? new Map<string, UnsureMark>();
  const deps: SendRouteDeps = {
    repliableRooms: async (maxAgeMs) => (maxAgeMs <= REPLY_WINDOW_MS ? (o.recent ?? []) : (o.stored ?? o.recent ?? [])),
    lastAppOf: async () => o.lastApp ?? null,
    replyToRoom: async (room, text) => {
      calls.push(`phone:${room}:${text}`);
      const r = o.reply ? o.reply(room) : { ok: true, room, app: '카카오톡' };
      if (r instanceof Error) throw r;
      return r;
    },
    companyOn: () => o.company ?? true,
    officeRooms: async () => {
      if (o.pcRooms instanceof Error) throw o.pcRooms;
      return { rooms: o.pcRooms ?? [], blocked: o.blocked ?? '' };
    },
    officeSend: async (room, text, clientId) => {
      calls.push(`pc:${room}:${text}:${clientId}`);
      const r = o.pcSend ? o.pcSend(room) : { ok: true, message: '', expiresAt: '2026-12-14 10:20:00' };
      if (r instanceof Error) throw r;
      return r;
    },
    shareToKakao: (text) => {
      calls.push(`kakaoShare:${text}`);
      return o.kakaoShare === undefined ? 'kakao' : o.kakaoShare;
    },
    systemShare: async (text) => {
      calls.push(`systemShare:${text}`);
      return o.systemShare ?? true;
    },
    unsure: o.unsure ?? {
      get: async (id) => marks.get(id) ?? null,
      set: async (id, m) => { marks.set(id, m); },
      clear: async (id) => { marks.delete(id); },
    },
  };
  return { deps, calls, marks };
}
// 기본 카드는 '카카오톡' 방이라고 적힌 카드. 앱 표시가 없는 카드는 card({ app: undefined }).
const card = (over: Partial<RouteCard> = {}): RouteCard => ({ id: 'c1', kind: 'kakao', room: ROOM, text: TEXT, app: '카카오톡', ...over });
const H = textHash(TEXT);

test('planKakaoSend: 휴대폰 카톡은 알림 답장 먼저, 사무실 PC 방·PC 카드는 PC 먼저, 다른 메신저는 카톡 길 없음', () => {
  assert.deepEqual(planKakaoSend({ kind: 'kakao' }), ['phone', 'systemShare']); // 어느 메신저인지 모르면 카톡 길 없음
  assert.deepEqual(planKakaoSend({ kind: 'kakao', app: '카카오톡' }), ['phone', 'officePc', 'kakaoShare']);
  assert.deepEqual(planKakaoSend({ kind: 'kakao', app: OFFICE_APP }), ['officePc', 'phone', 'kakaoShare']);
  assert.deepEqual(planKakaoSend({ kind: 'kakaoPc' }), ['officePc', 'phone', 'kakaoShare']);
  for (const app of ['Telegram', 'Viber', 'WhatsApp', 'LINE', '바이버(사무실 PC)', '문자']) {
    assert.deepEqual(planKakaoSend({ kind: 'kakao', app }), ['phone', 'systemShare'], app);
  }
});

test('isKakaoApp · shareViaFor · phoneAppFor: 사무실 PC 카톡은 휴대폰 카카오톡과 같은 카톡', () => {
  assert.equal(isKakaoApp(undefined), false);
  assert.equal(isKakaoApp('카카오톡'), true);
  assert.equal(isKakaoApp(OFFICE_APP), true);
  assert.equal(isKakaoApp('Telegram'), false);
  assert.equal(shareViaFor(OFFICE_APP), 'kakao');
  assert.equal(shareViaFor(''), 'system');
  assert.equal(shareViaFor('카카오톡'), 'kakao');
  assert.equal(shareViaFor('Viber'), 'system');
  assert.equal(phoneAppFor(OFFICE_APP), '카카오톡');
  assert.equal(phoneAppFor('Telegram'), 'Telegram');
});

test('알림이 있는 방: 휴대폰 알림 답장 한 번으로 끝 — PC·공유는 부르지 않는다', async () => {
  const f = fake({ recent: [ROOM, '다른 방'], pcRooms: [pc(ROOM)] });
  const r = await runKakaoSend(card(), f.deps);
  assert.equal(r.outcome, 'sent');
  assert.equal(r.via, 'phone');
  assert.deepEqual(f.calls, [`phone:${ROOM}:${TEXT}`]);
  assert.match(r.message, /휴대폰 알림 답장으로 KF - 오선영 \(세부\)에 보냈어요/);
  assert.doesNotMatch(r.message, /↪/);
});

test('#239 알림이 없는 방: 실패로 끝나지 않고 사무실 PC 줄에 넣는다 — "아직 보낸 건 아님"과 건너뛴 이유를 말한다', async () => {
  const f = fake({ recent: [], pcRooms: [pc(ROOM)] });
  const r = await runKakaoSend(card(), f.deps);
  assert.equal(r.outcome, 'queued');
  assert.equal(r.ok, true);
  assert.deepEqual(f.calls, [`pc:${ROOM}:${TEXT}:c1`]); // 카드 id = client_id(두 번 눌러도 한 번)
  assert.match(r.message, /사무실 PC 카톡 보낼 줄에 넣었어요 → KF - 오선영 \(세부\)/);
  assert.match(r.message, /아직 보낸 건 아니에요/);
  assert.match(r.message, /10:20\(카톡 설정 시간대\)까지/);
  assert.match(r.message, /↪ 휴대폰 알림 답장으로는 못 보냈어요 — 이 방의 최근 알림이 휴대폰에 없어요/);
  assert.deepEqual(r.skipped.map((s) => s.via), ['phone']);
});

test('사무실 PC 방 초안: PC 먼저 — 알림이 있어도 휴대폰으로 또 보내지 않는다', async () => {
  const f = fake({ recent: [ROOM], pcRooms: [pc(ROOM)] });
  const r = await runKakaoSend(card({ app: OFFICE_APP }), f.deps);
  assert.equal(r.outcome, 'queued');
  assert.deepEqual(f.calls, [`pc:${ROOM}:${TEXT}:c1`]);
});

test('#232 PC 도우미가 꺼져 있으면(서버가 막음) 줄에 넣지 않고 휴대폰 알림 답장으로 넘어간다', async () => {
  const f = fake({ recent: [ROOM], pcRooms: [pc(ROOM)], blocked: 'PC 발송 도우미가 꺼져 있어요.' });
  const r = await runKakaoSend(card({ kind: 'kakaoPc' }), f.deps);
  assert.equal(r.outcome, 'sent');
  assert.deepEqual(f.calls, [`phone:${ROOM}:${TEXT}`]);
  assert.match(r.message, /↪ 사무실 PC 카톡으로는 못 보냈어요 — PC 발송 도우미가 꺼져 있어요/);
});

test('둘 다 안 되면 카톡 공유 화면을 연다 — 보낸 게 아니라고 말하고 두 길의 이유를 다 적는다', async () => {
  const f = fake({ recent: [], pcRooms: new Error('회사 서버에 연결할 수 없어요(인터넷 또는 응답 늦음).') });
  const r = await runKakaoSend(card(), f.deps);
  assert.equal(r.outcome, 'shared');
  assert.equal(r.via, 'kakaoShare');
  assert.deepEqual(f.calls, [`kakaoShare:${TEXT}`]); // 상태 읽기가 안 됐으니 줄에 넣는 호출은 아예 없음
  assert.match(r.message, /카톡 공유 화면을 열었어요/);
  assert.match(r.message, /아직 보낸 건 아니에요/);
  assert.match(r.message, /↪ 휴대폰 알림 답장으로는 못 보냈어요/);
  assert.match(r.message, /↪ 사무실 PC 카톡으로는 못 보냈어요 — 사무실 PC 상태를 읽지 못했어요\(회사 서버에 연결할 수 없어요/);
});

test('회사 연결이 없으면 PC는 건너뛴다. 카톡이 없으면 휴대폰 공유창, 그것도 안 되면 실패(이유 전부)', async () => {
  const a = fake({ company: false, kakaoShare: 'chooser' });
  const ra = await runKakaoSend(card(), a.deps);
  assert.equal(ra.via, 'systemShare');
  assert.match(ra.message, /휴대폰 공유창을 열었어요/);
  assert.match(ra.message, /회사 현황 연결이 안 돼 있어요/);
  const b = fake({ company: false, kakaoShare: null, systemShare: false });
  const rb = await runKakaoSend(card(), b.deps);
  assert.equal(rb.outcome, 'failed');
  assert.equal(rb.ok, false);
  assert.match(rb.message, /^보내지 못했어요/);
  assert.equal(rb.skipped.length, 3);
  assert.equal(b.calls.some((c) => c.startsWith('phone:') || c.startsWith('pc:')), false);
});

test('두 번 보내기 금지: PC 줄에 넣는 호출의 응답이 끊기면 멈춘다 — 휴대폰·공유로 넘기지 않는다', async () => {
  const f = fake({ recent: [ROOM], pcRooms: [pc(ROOM)], pcSend: () => new Error('회사 서버에 연결할 수 없어요(인터넷 또는 응답 늦음).') });
  const r = await runKakaoSend(card({ app: OFFICE_APP }), f.deps);
  assert.equal(r.outcome, 'unsure');
  assert.equal(r.ok, false);
  assert.ok(r.message.startsWith(SEND_UNSURE));
  assert.match(r.message, /들어갔는지 확인하지 못했어요/);
  assert.deepEqual(f.calls, [`pc:${ROOM}:${TEXT}:c1`]);
  assert.deepEqual(f.marks.get('c1'), { via: 'officePc', room: ROOM, h: H });
  assert.match(r.message, /\[나갔어요\]/); // 나갔을 때 카드를 끝내는 방법도 말한다
  assert.match(r.message, /\[안 나갔어요\]/);
});

test('두 번 보내기 금지: 멈춘 카드를 다시 누르면 같은 PC 줄만(같은 client_id) — 서버가 거절해도 다른 길로 안 넘긴다', async () => {
  const marks = new Map<string, UnsureMark>([['c1', { via: 'officePc', room: ROOM }]]);
  // (1) 이번엔 서버가 받음 → 줄에 넣음, 표시 지움. 휴대폰 알림이 있어도(휴대폰 먼저인 카드여도) 휴대폰으로는 안 보낸다.
  const a = fake({ recent: [ROOM], marks, pcRooms: [] });
  const ra = await runKakaoSend(card(), a.deps);
  assert.equal(ra.outcome, 'queued');
  assert.deepEqual(a.calls, [`pc:${ROOM}:${TEXT}:c1`]);
  assert.equal(marks.has('c1'), false);
  // (2) 서버가 분명히 거절 → 실패로 끝, 휴대폰·공유 호출 없음, 표시는 남김.
  marks.set('c1', { via: 'officePc', room: ROOM });
  const b = fake({ recent: [ROOM], marks, pcSend: () => ({ ok: false, message: 'PC 발송 도우미가 꺼져 있어요.\n(보내지 않았어요)' }) });
  const rb = await runKakaoSend(card(), b.deps);
  assert.equal(rb.outcome, 'unsure');
  assert.equal(rb.ok, false);
  assert.deepEqual(b.calls, [`pc:${ROOM}:${TEXT}:c1`]);
  assert.ok(rb.message.startsWith(SEND_UNSURE)); // 멈춘 상태 그대로: 카드는 공유 줄을 숨기고 [나갔어요]·[안 나갔어요]를 보여 준다
  assert.match(rb.message, /나갔는지 먼저 봐 주세요/);
  assert.equal(marks.has('c1'), true);
  // (3) 다른 카드는 영향 없음.
  const c = fake({ recent: [ROOM], marks });
  assert.equal((await runKakaoSend(card({ id: 'c2' }), c.deps)).via, 'phone');
});

test('두 번 보내기 금지: 서버가 "안 넣었다"고 답한 때만 다음 길로 간다', async () => {
  const f = fake({ recent: [ROOM], pcRooms: [pc(ROOM)], pcSend: () => ({ ok: false, message: '오늘 보낼 수 있는 양을 다 썼어요.\n(보내지 않았어요)' }) });
  const r = await runKakaoSend(card({ app: OFFICE_APP }), f.deps);
  assert.equal(r.outcome, 'sent');
  assert.deepEqual(f.calls, [`pc:${ROOM}:${TEXT}:c1`, `phone:${ROOM}:${TEXT}`]);
  assert.match(r.message, /↪ 사무실 PC 카톡으로는 못 보냈어요 — 오늘 보낼 수 있는 양을 다 썼어요/);
});

test('두 번 보내기 금지: 알림 답장이 던지면(나갔는지 모름) 멈춘다. "안 됐다"는 답이면 다음 길', async () => {
  const a = fake({ recent: [ROOM], pcRooms: [pc(ROOM)], reply: () => new Error('bridge') });
  const ra = await runKakaoSend(card(), a.deps);
  assert.equal(ra.outcome, 'unsure');
  assert.deepEqual(a.calls, [`phone:${ROOM}:${TEXT}`]);
  assert.deepEqual(a.marks.get('c1'), { via: 'phone', room: ROOM, h: H });
  const b = fake({ recent: [ROOM], pcRooms: [pc(ROOM)], reply: () => ({ ok: false, error: '전송에 실패했어요(알림이 사라졌거나 앱이 막았을 수 있어요).' }) });
  const rb = await runKakaoSend(card(), b.deps);
  assert.equal(rb.outcome, 'queued');
  assert.match(rb.message, /↪ 휴대폰 알림 답장으로는 못 보냈어요 — 전송에 실패했어요/);
});

test('엉뚱한 방 금지(휴대폰): 이름이 겹치는 다른 방 알림이 있으면 알림 답장을 쓰지 않는다 — 오래된 알림도 본다', async () => {
  // 네이티브는 이름 일부만 겹쳐도 가장 최근 방으로 보낸다: 'KF - 오선영 (세부)' ⊃ '오선영'.
  const a = fake({ recent: [ROOM, '오선영'], pcRooms: [pc(ROOM)] });
  const ra = await runKakaoSend(card(), a.deps);
  assert.equal(ra.outcome, 'queued');
  assert.equal(a.calls.some((c) => c.startsWith('phone:')), false);
  assert.match(ra.message, /이름이 겹치는 다른 방\("오선영"\)/);
  // 6시간이 지난 알림 동작이어도 네이티브에는 남아 있다.
  const b = fake({ recent: [ROOM], stored: [ROOM, 'kf - 오선영 (세부) 2'], company: false });
  const rb = await runKakaoSend(card(), b.deps);
  assert.equal(rb.outcome, 'shared');
  assert.equal(b.calls.some((c) => c.startsWith('phone:')), false);
});

test('엉뚱한 방 금지(휴대폰): 비슷한 이름뿐이면 보내지 않는다. 최근 알림이 아니면(오래된 것만) 보내지 않는다', async () => {
  const a = fake({ recent: ['KF - 오선영 (마닐라)'], company: false });
  const ra = await runKakaoSend(card(), a.deps);
  assert.equal(a.calls.some((c) => c.startsWith('phone:')), false);
  assert.equal(ra.outcome, 'shared');
  const b = fake({ recent: [], stored: [ROOM], company: false });
  await runKakaoSend(card(), b.deps);
  assert.equal(b.calls.some((c) => c.startsWith('phone:')), false);
});

test('엉뚱한 방 금지(PC): 글자를 잘못 읽은 방 이름은 PC 줄에 넣지 않고 공유 화면으로(방은 사장님이 고름)', async () => {
  const f = fake({ recent: [], pcRooms: [pc('KF - 오선영 (세부)'), pc('빨통')] });
  const r = await runKakaoSend(card({ room: '끌통', app: OFFICE_APP }), f.deps);
  assert.equal(r.outcome, 'shared');
  assert.deepEqual(f.calls, [`kakaoShare:${TEXT}`]);
  assert.match(r.message, /PC 카톡 목록에 이름이 똑같은 방이 없어요\(비슷한 방: 빨통\)/);
  // 띄어쓰기·대소문자만 다르면 같은 방 — PC 카톡에서 읽은 실제 이름으로 넣는다.
  const g = fake({ recent: [], pcRooms: [pc('MANILA OFFICE')] });
  const rg = await runKakaoSend(card({ room: 'manila office', app: OFFICE_APP }), g.deps);
  assert.equal(rg.outcome, 'queued');
  assert.deepEqual(g.calls, [`pc:MANILA OFFICE:${TEXT}:c1`]);
});

test('메신저 섞임 금지: 텔레그램·바이버·왓츠앱 초안은 PC 카톡 줄·카톡 공유 화면을 절대 부르지 않는다', async () => {
  for (const app of ['Telegram', 'Viber', 'WhatsApp', '바이버(사무실 PC)']) {
    const f = fake({ recent: [], pcRooms: [pc(ROOM)] });
    const r = await runKakaoSend(card({ app }), f.deps);
    assert.equal(r.outcome, 'shared', app);
    assert.equal(r.via, 'systemShare', app);
    assert.deepEqual(f.calls, [`systemShare:${TEXT}`], app);
  }
  // 알림이 있으면 그 메신저의 알림 답장으로.
  const t = fake({ recent: [ROOM], lastApp: 'Telegram', reply: (room) => ({ ok: true, room, app: 'Telegram' }) });
  const rt = await runKakaoSend(card({ app: 'Telegram' }), t.deps);
  assert.equal(rt.outcome, 'sent');
  assert.doesNotMatch(rt.message, /⚠️/);
});

test('메신저 섞임 금지: 앱 표시 없는 카드(재촉 초안 등)는 증거가 없다고 카톡으로 보지 않는다 — PC 카톡 줄·카톡 공유 화면을 부르지 않는다', async () => {
  // 텔레그램 방에 보낸 요청의 재촉: 열흘 뒤라 휴대폰 알림 기록이 없고(lastApp null), 사무실 PC 카톡에 이름이 똑같은 방이 있다.
  for (const lastApp of [null, 'Telegram', '카카오톡']) {
    const f = fake({ recent: [], lastApp, pcRooms: [pc(ROOM)] });
    const r = await runKakaoSend(card({ app: undefined }), f.deps);
    assert.equal(r.outcome, 'shared', String(lastApp));
    assert.equal(r.via, 'systemShare', String(lastApp));
    assert.deepEqual(f.calls, [`systemShare:${TEXT}`], String(lastApp)); // pc: · kakaoShare: 없음
    assert.match(r.message, /어느 메신저 방인지 적혀 있지 않아/);
  }
  // 알림이 있으면 알림 답장은 된다(그 방 알림에 바로 답하는 것이라 메신저가 섞이지 않는다).
  const g = fake({ recent: [ROOM], lastApp: 'Telegram', reply: (room) => ({ ok: true, room, app: 'Telegram' }) });
  assert.equal((await runKakaoSend(card({ app: undefined }), g.deps)).via, 'phone');
});

test('받을 것·재촉 초안이 보낸 방의 메신저를 그대로 옮긴다 — 텔레그램 방의 재촉이 카톡 카드가 되지 않는다', async () => {
  const { awaitingFromSend } = await import('../src/lib/waiting');
  const now = Date.parse('2026-12-14T02:00:00Z');
  const tg = awaitingFromSend({ kind: 'kakao', room: 'Maria Santos', text: '패킹리스트 보내주세요', app: 'Telegram' }, [], now);
  assert.ok(tg);
  assert.equal(tg.source, 'Telegram');
  assert.deepEqual(tg.via, { kind: 'kakao', to: 'Maria Santos', app: 'Telegram' });
  assert.deepEqual(planKakaoSend({ kind: 'kakao', app: tg.via?.app }), ['phone', 'systemShare']);
  // 재촉 초안을 만드는 두 곳(백그라운드 확인 · 할 일의 [초안 써 줘])이 그 메신저를 초안 카드에 옮긴다.
  for (const file of ['waitingTask.ts', 'followupDraft.ts']) {
    const made = readFileSync(new URL(`../src/lib/${file}`, import.meta.url), 'utf8');
    assert.match(made, /room: f\.via\?\.to \|\| f\.who, text: draft, \.\.\.\(f\.via\?\.app \? \{ app: f\.via\.app \} : \{\}\), who: f\.who, cat: 'nudge'/, file);
  }
  // 카톡 방·사무실 PC 방은 그대로 카톡. 모르는 방은 app 없이(→ 카톡 길 없음).
  assert.equal(awaitingFromSend({ kind: 'kakao', room: '강사장님', text: '서류 보내주세요', app: OFFICE_APP }, [], now)?.source, '카카오톡');
  assert.deepEqual(awaitingFromSend({ kind: 'kakao', room: '강사장님', text: '서류 보내주세요' }, [], now)?.via, { kind: 'kakao', to: '강사장님' });
  // 대화에서 만든 답장 카드는 만들 때 메신저를 카드에 적는다.
  const src = readFileSync(new URL('../src/lib/assistant.ts', import.meta.url), 'utf8');
  const tool = src.slice(src.indexOf("case 'send_kakao_reply':"), src.indexOf("case 'dev_request':"));
  assert.match(tool, /lastAppOf\(m\.exact\)/);
  assert.match(tool, /\.\.\.\(app \? \{ app \} : \{\}\)/);
});

test('두 번 보내기 금지: PC 줄에서 멈춘 초안은 맡긴 일(자동 보내기)이 휴대폰으로 또 보내지 않는다', async () => {
  const mem = new Map<string, string>();
  const kv = { getItem: async (k: string) => mem.get(k) ?? null, setItem: async (k: string, v: string) => { mem.set(k, v); } };
  const store = unsureStore(kv as never);
  // 초안 카드 d1: 휴대폰 알림은 6시간이 지났고, PC 줄에 넣는 호출의 응답이 끊겼다(서버는 받았을 수 있다).
  const f = fake({ recent: [], stored: [ROOM], pcRooms: [pc(ROOM)], pcSend: () => new Error('회사 서버에 연결할 수 없어요(인터넷 또는 응답 늦음).'), unsure: store });
  const r = await runKakaoSend(card({ id: 'd1' }), f.deps);
  assert.equal(r.outcome, 'unsure');
  // 자동 보내기는 다른 실행(백그라운드)에서 같은 저장소를 읽는다.
  const unsure = new Set(await unsureStore(kv as never).ids());
  assert.deepEqual([...unsure], ['d1']);
  const NOW = Date.parse('2026-12-14T02:00:00Z'); // 마닐라 10시
  const draft = { id: 'd1', kind: 'kakao', room: ROOM, text: TEXT, app: '카카오톡', who: ROOM, cat: 'reply' } as ChatDraft;
  const turn = { id: 't2', role: 'assistant', text: '', createdAt: new Date(NOW - 40 * 60_000).toISOString(), drafts: [draft] } as ChatTurn;
  const ctx: AutoCtx = { modes: { reply: 'auto' }, stats: [{ cat: 'reply', ready: true } as never], rules: [], now: NOW, decided: new Set(), sentToday: 0 };
  assert.equal(autoVerdict(turn, draft, ctx).v, 'send'); // 표시가 없으면 나갈 초안(이 시험이 헛돌지 않게)
  assert.equal(autoVerdict(turn, draft, { ...ctx, unsure }).v, 'ask');
  assert.match(autoVerdict(turn, draft, { ...ctx, unsure }).why, /확인이 필요/);
  assert.deepEqual(pickAutoSends([turn], { ...ctx, unsure }), []);
  // 사장님이 [안 나갔어요]로 멈춤을 풀면 다시 평소대로.
  await store.clear('d1');
  assert.deepEqual(await unsureStore(kv as never).ids(), []);
  // 자동 보내기 작업이 실제로 그 표시를 읽어 넘기고, 못 읽으면 보내지 않는다.
  const task = readFileSync(new URL('../src/lib/delegationTask.ts', import.meta.url), 'utf8');
  assert.match(task, /unsure = new Set\(await unsureMarks\.ids\(\)\)/);
  assert.ok(task.indexOf('unsureMarks.ids()') < task.indexOf('pickAutoSends(chat'));
  assert.match(task.slice(task.indexOf('pickAutoSends(chat'), task.indexOf('if (!picks.length)')), /\bunsure,/);
});

test('막다른 길 금지: 서버가 받지 않은 게 확실한 오류(토큰 거절·배포 전)는 멈추지 않고 다음 길로 간다', async () => {
  const refused = Object.assign(new Error('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.'), { notSent: true });
  const f = fake({ recent: [ROOM], pcRooms: [pc(ROOM)], pcSend: () => refused });
  const r = await runKakaoSend(card({ app: OFFICE_APP }), f.deps);
  assert.equal(r.outcome, 'sent');
  assert.equal(r.via, 'phone');
  assert.equal(f.marks.size, 0);
  assert.match(r.message, /↪ 사무실 PC 카톡으로는 못 보냈어요 — 회사 서버가 접근을 거부했어요/);
  // company.ts 가 그 세 가지에만 표시를 붙인다(연결 끊김·읽지 못한 응답은 '모름'으로 남는다).
  const src = readFileSync(new URL('../src/lib/company.ts', import.meta.url), 'utf8');
  const call = src.slice(src.indexOf('export async function companyCall'));
  assert.equal(call.split('throw notSent(').length - 1, 3);
  assert.match(call, /throw new Error\('회사 서버에 연결할 수 없어요/);
  assert.match(call, /throw new Error\(`회사 서버 응답을 읽지 못했어요/);
});

test('두 번 보내기 금지: 멈춘 뒤 글을 고쳐 다시 누르면 보내지 않는다(앞 글이 이미 줄에 있을 수 있다)', async () => {
  const marks = new Map<string, UnsureMark>([['c1', { via: 'officePc', room: ROOM, h: H }]]);
  const f = fake({ recent: [ROOM], marks, pcRooms: [pc(ROOM)] });
  const r = await runKakaoSend(card({ text: '네, 운임은 12,500페소입니다.' }), f.deps);
  assert.equal(r.outcome, 'unsure');
  assert.ok(r.message.startsWith(SEND_UNSURE));
  assert.match(r.message, /고친 글은 보내지 않았어요/);
  assert.deepEqual(f.calls, []);
  assert.equal(marks.has('c1'), true);
  // 같은 글이면(앞뒤 빈칸만 다름) 같은 길로 다시 해 본다.
  const g = fake({ marks, pcRooms: [pc(ROOM)] });
  assert.equal((await runKakaoSend(card({ text: ` ${TEXT} ` }), g.deps)).outcome, 'queued');
});

test('두 번 보내기 금지: 멈춤 표시를 폰에 못 적어도 이번 실행 동안은 기억한다. 표시를 못 읽으면 보내지 않는다', async () => {
  const kv = { getItem: async () => null, setItem: async () => { throw new Error('storage full'); } };
  const store = unsureStore(kv as never);
  const a = fake({ recent: [], pcRooms: [pc(ROOM)], pcSend: () => new Error('timeout'), unsure: store });
  const ra = await runKakaoSend(card(), a.deps);
  assert.equal(ra.outcome, 'unsure');
  assert.match(ra.message, /멈춤 표시를 폰에 적지 못했어요/);
  assert.deepEqual(await store.ids(), ['c1']);
  // 다시 누름: 이번엔 PC 상태 읽기가 안 되고 휴대폰 알림은 있다 — 그래도 휴대폰으로 안 넘어간다.
  const b = fake({ recent: [ROOM], pcRooms: new Error('down'), pcSend: () => new Error('timeout'), unsure: store });
  const rb = await runKakaoSend(card(), b.deps);
  assert.equal(rb.outcome, 'unsure');
  assert.deepEqual(b.calls, [`pc:${ROOM}:${TEXT}:c1`]);
  // 표시 읽기가 깨지면 어느 길도 부르지 않는다.
  const broken = { get: async () => { throw new Error('io'); }, set: async () => {}, clear: async () => {} };
  const c = fake({ recent: [ROOM], pcRooms: [pc(ROOM)], unsure: broken });
  const rc = await runKakaoSend(card(), c.deps);
  assert.equal(rc.outcome, 'failed');
  assert.deepEqual(c.calls, []);
});

test('두 번 보내기 금지: 실제 알림 답장 길은 네이티브 호출이 깨지면 던진다(삼켜서 "안 됨"으로 바꾸지 않는다)', () => {
  const deps = readFileSync(new URL('../src/lib/sendRouteDeps.ts', import.meta.url), 'utf8');
  assert.match(deps, /replyToRoom: \(room, text\) => inbox\.replyToRoomStrict\(room, text\)/);
  const inbox = readFileSync(new URL('../src/lib/inbox.ts', import.meta.url), 'utf8');
  const strict = inbox.slice(inbox.indexOf('export async function replyToRoomStrict'), inbox.indexOf('export const replyDebugSupported'));
  assert.match(strict, /return native\.replyToRoom\(room, text\);/);
  assert.doesNotMatch(strict, /catch/);
});

test('PC 줄에 넣은 것은 보낸 게 아니다: 화면이 회신 대기를 닫지 않고 "보냄"으로 적지 않는다', () => {
  const chat = readFileSync(new URL('../src/app/chat.tsx', import.meta.url), 'utf8');
  assert.match(chat, /if \(!queued\) for \(const f of owed\) actions\.completeFollowup\(f\.id\);/);
  assert.equal(chat.split("res.outcome === 'queued'").length - 1, 2); // 대화 중 카드 · 초안 카드
  assert.match(chat, /사무실 PC 줄에 넣음\(아직 안 나감\)/);
});

test('메신저 섞임 금지: 카톡 초안인데 같은 이름 방의 알림이 다른 메신저에서 왔으면 알림 답장을 쓰지 않는다', async () => {
  const f = fake({ recent: [ROOM], lastApp: 'Telegram', pcRooms: [pc(ROOM)] });
  const r = await runKakaoSend(card({ app: '카카오톡' }), f.deps);
  assert.equal(r.outcome, 'queued');
  assert.equal(f.calls.some((c) => c.startsWith('phone:')), false);
  assert.match(r.message, /같은 이름의 방 알림이 Telegram에서 왔어요/);
  // 그래도 다른 방·다른 메신저로 나갔다고 네이티브가 알려 주면 숨기지 않는다.
  const g = fake({ recent: [ROOM], reply: () => ({ ok: true, room: '오선영', app: 'LINE' }) });
  const rg = await runKakaoSend(card({ app: '카카오톡' }), g.deps);
  assert.match(rg.message, /⚠️ 알림 답장이 "오선영" 방으로 나갔어요/);
  assert.match(rg.message, /⚠️ 카카오톡이 아니라 LINE로 나갔어요/);
});

test('빈 글·빈 방은 어떤 길도 부르지 않는다', async () => {
  const f = fake({ recent: [ROOM], pcRooms: [pc(ROOM)] });
  assert.equal((await runKakaoSend(card({ text: '  ' }), f.deps)).outcome, 'failed');
  assert.equal((await runKakaoSend(card({ room: '' }), f.deps)).outcome, 'failed');
  assert.deepEqual(f.calls, []);
});

test('unsureStore: 멈춘 카드 표시를 적고 지운다 — 깨진 값은 없는 것으로, 30장까지만', async () => {
  const mem = new Map<string, string>();
  const store = { getItem: async (k: string) => mem.get(k) ?? null, setItem: async (k: string, v: string) => { mem.set(k, v); } };
  const s = unsureStore(store as never);
  assert.equal(await s.get('a'), null);
  await s.set('a', { via: 'officePc', room: ROOM });
  assert.deepEqual(await unsureStore(store as never).get('a'), { via: 'officePc', room: ROOM }); // 앱을 다시 열어도 남음
  await s.clear('a');
  assert.equal(await s.get('a'), null);
  for (let i = 0; i < 35; i++) await s.set(`k${i}`, { via: 'phone', room: `방${i}` });
  assert.equal(await s.get('k0'), null);
  assert.deepEqual(await s.get('k34'), { via: 'phone', room: '방34' });
  for (const k of mem.keys()) mem.set(k, '[broken');
  assert.equal(await s.get('k34'), null);
});

test('연결: 인증번호·빨간 경고 검사를 지난 뒤에만 길을 타고, 대화 두뇌가 알림 답장·PC 줄을 직접 부르지 않는다', () => {
  const src = readFileSync(new URL('../src/lib/assistant.ts', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function executePendingAction('), src.indexOf('export async function undoAction('));
  const [otp, red, send] = [body.indexOf('otpBlocked(outgoing)'), body.indexOf('unackedRed('), body.indexOf('sendKakaoCard(')];
  assert.ok(otp > 0 && red > otp && send > red, '순서: 인증번호 → 빨간 경고 → 보내기');
  assert.equal(body.split('sendKakaoCard(').length - 1, 1);
  const pickle = src.slice(src.indexOf('async function executePickleAction('));
  assert.ok(pickle.indexOf('otpBlocked(a.text)') > 0 && pickle.indexOf('otpBlocked(a.text)') < pickle.indexOf('sendKakaoCard('));
  assert.doesNotMatch(src, /replyToRoom\(|officeSend\(/);
  // 화면은 '공유 화면을 연 것'을 보낸 것으로 적지 않는다.
  const chat = readFileSync(new URL('../src/app/chat.tsx', import.meta.url), 'utf8');
  assert.equal(chat.split("res.outcome === 'shared'").length - 1, 2);
});
