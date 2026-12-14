// 저장되는 메일 카드(#230): 두 번 보내기 막기, 취소·옛 카드 되살아남 막기, 보낸 결과 남기기. 가짜 저장소만.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mailCardDrafts, mailGate, mailRouteLine, mailTarget, sendMailCard, sentStampText, supersededMailCards, supersededNote, UNSURE_MESSAGE, MAIL_CARD_TTL_MS, type MailCardState } from '../src/lib/mailCard';

const NOW = Date.parse('2026-12-14T15:02:00+08:00');
const iso = (ms: number) => new Date(ms).toISOString();
const H = 3600_000;

type D = { id: string; kind: string; to?: string; subject?: string; body?: string; threadId?: string; status?: 'sent' | 'cancelled'; cat?: string; mail?: MailCardState };
type T = { id: string; role: string; createdAt: string; drafts?: D[] };
const mail = (id: string, over: Partial<D> = {}): D => ({ id, kind: 'gmail', to: 'buyer@a.example', subject: 'Re: 문의', body: '본문', threadId: 'me@kf.example|~|T1', cat: 'chat', ...over });
const turn = (id: string, ageMs: number, drafts: D[]): T => ({ id, role: 'assistant', createdAt: iso(NOW - ageMs), drafts });

/** 앱의 저장소 흉내: patch 는 store.setChatDraftMail 과 같은 일을 한다. '앱을 다시 열어도' 이 chat 은 남는다. */
function store(chat: T[], execute: (a: unknown) => Promise<{ ok: boolean; message: string; mail?: { from?: string; note?: string } }>) {
  const s = { chat, calls: 0, patches: [] as { status?: string; mail: MailCardState; subject?: string }[] };
  const deps = {
    chat: () => s.chat,
    patch: (turnId: string, draftId: string, p: { status?: 'sent'; mail: MailCardState; subject?: string; body?: string }) => {
      s.patches.push(p);
      s.chat = s.chat.map((t) => (t.id === turnId ? { ...t, drafts: t.drafts?.map((d) => (d.id === draftId ? { ...d, ...(p.status ? { status: p.status } : {}), ...(p.subject != null ? { subject: p.subject } : {}), ...(p.body != null ? { body: p.body } : {}), mail: p.mail } : d)) } : t));
    },
    execute: async (a: unknown) => {
      s.calls++;
      return execute(a);
    },
    now: () => NOW,
  };
  const draft = (turnId = 't1', id = 'm1') => s.chat.find((t) => t.id === turnId)?.drafts?.find((d) => d.id === id);
  return { s, deps, draft };
}
const okSend = async () => ({ ok: true, message: '기존 메일에 답장으로 보냈어요', mail: { from: 'me@kf.example', note: '기존 메일에 답장으로 보냈어요' } });

test('보내기: 한 번 보내고, 카드에 보냄 도장(시각·어디로·계정)이 남는다', async () => {
  const { s, deps, draft } = store([turn('t1', H, [mail('m1', { mail: { from: 'me@kf.example', warn: '경고' } })])], okSend);
  const res = await sendMailCard('t1', 'm1', { any: 1 }, deps);
  assert.equal(res.ok, true);
  assert.equal(s.calls, 1);
  assert.ok(s.patches[0].mail.tryAt, '보내기 전에 "보내는 중"을 먼저 저장');
  assert.equal(draft()?.status, 'sent');
  assert.deepEqual(draft()?.mail, { from: 'me@kf.example', warn: '경고', sentAt: iso(NOW), note: '기존 메일에 답장으로 보냈어요' });
  assert.equal(sentStampText(draft()?.mail), '✅ 보냄 12/14 15:02 · 기존 메일에 답장으로 보냈어요 · me@kf.example');
});

test('카드에서 고쳐 보냈으면: 저장된 초안(도장)의 제목·내용은 실제로 나간 것으로 바뀐다. 못 보냈으면 그대로', async () => {
  const edited = { kind: 'gmail', to: 'buyer@a.example', subject: 'Re: 문의 (수정 견적)', body: '고친 본문' };
  const sent = store([turn('t1', H, [mail('m1')])], okSend);
  await sendMailCard('t1', 'm1', edited, sent.deps);
  assert.equal(sent.draft()?.subject, 'Re: 문의 (수정 견적)');
  assert.equal(sent.draft()?.body, '고친 본문');
  assert.equal(sent.s.patches[0].subject, undefined, '보내기 전 표시에는 제목을 건드리지 않는다');
  const refused = store([turn('t1', H, [mail('m1')])], async () => { throw Object.assign(new Error('거절'), { sent: 'no' }); });
  await assert.rejects(sendMailCard('t1', 'm1', edited, refused.deps), /거절/);
  assert.equal(refused.draft()?.subject, 'Re: 문의');
  assert.equal(refused.draft()?.body, '본문');
  const stopped = store([turn('t1', H, [mail('m1')])], async () => ({ ok: false, message: '금액 확인' }));
  await sendMailCard('t1', 'm1', edited, stopped.deps);
  assert.equal(stopped.draft()?.subject, 'Re: 문의');
});

test('두 번 보내기 막기: 이미 보낸 카드는 다시 눌러도(앱을 다시 연 뒤에도, 결재함에서 와도) 안 나간다', async () => {
  const { s, deps } = store([turn('t1', H, [mail('m1')])], okSend);
  await sendMailCard('t1', 'm1', {}, deps);
  // 화면에는 옛 카드가 아직 그려져 있을 수 있다 — 저장된 상태를 다시 읽어 막는다.
  await assert.rejects(sendMailCard('t1', 'm1', {}, deps), /이미 보냈어요/);
  await assert.rejects(sendMailCard('t1', 'm1', {}, deps), /이미 보냈어요/);
  assert.equal(s.calls, 1);
});

test('두 번 보내기 막기: 같은 카드를 동시에 두 번 눌러도(대화와 다른 화면) 한 번만 나간다', async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { s, deps } = store([turn('t1', H, [mail('m1')])], async () => {
    await gate;
    return okSend();
  });
  const first = sendMailCard('t1', 'm1', {}, deps);
  await assert.rejects(sendMailCard('t1', 'm1', {}, deps), /지금 보내는 중/);
  release();
  assert.equal((await first).ok, true);
  assert.equal(s.calls, 1);
});

test('취소한 카드·새 초안으로 바뀐 카드·이틀 지난 카드·없어진 카드는 보내지 않는다', async () => {
  const cases: [T[], RegExp][] = [
    [[turn('t1', H, [mail('m1', { status: 'cancelled' })])], /취소했거나 새 초안으로 바뀐/],
    [[turn('t1', MAIL_CARD_TTL_MS + 1, [mail('m1')])], /이틀이 넘은/],
    [[turn('t1', H, [])], /찾지 못했어요/],
    [[], /찾지 못했어요/],
    [[turn('t1', H, [{ id: 'm1', kind: 'kakao' }])], /찾지 못했어요/],
  ];
  for (const [chat, re] of cases) {
    const { s, deps } = store(chat, okSend);
    await assert.rejects(sendMailCard('t1', 'm1', {}, deps), re);
    assert.equal(s.calls, 0);
  }
  assert.equal(mailGate([turn('t1', MAIL_CARD_TTL_MS - 1, [mail('m1')])], 't1', 'm1', NOW).ok, true);
});

test('Gmail이 거절하면: 보냄으로 적지 않고 이유를 카드에 남긴다. 고친 뒤 다시 누르면 보낸다', async () => {
  let fail = true;
  const { s, deps, draft } = store([turn('t1', H, [mail('m1', { mail: { from: 'me@kf.example' } })])], async () => {
    if (fail) throw Object.assign(new Error('보내지 못했어요 — Gmail 권한이 없어요'), { sent: 'no' });
    return okSend();
  });
  await assert.rejects(sendMailCard('t1', 'm1', {}, deps), /Gmail 권한이 없어요/);
  assert.equal(draft()?.status, undefined);
  assert.deepEqual(draft()?.mail, { from: 'me@kf.example', fail: '보내지 못했어요 — Gmail 권한이 없어요' });
  assert.equal(sentStampText(draft()?.mail), '', '못 보낸 카드에는 보냄 도장이 없다');
  fail = false;
  assert.equal((await sendMailCard('t1', 'm1', {}, deps)).ok, true);
  assert.equal(s.calls, 2);
  assert.equal(draft()?.status, 'sent');
  assert.equal(draft()?.mail?.fail, undefined);
});

test('나갔는지 모를 때: 다음 누름은 보내지 않고 보낸편지함부터 확인시킨다. 그 다음 누름에 보낸다', async () => {
  let cut = true;
  const { s, deps, draft } = store([turn('t1', H, [mail('m1')])], async () => {
    if (cut) throw Object.assign(new Error('나갔는지 확인하지 못했어요'), { sent: 'unknown' });
    return okSend();
  });
  await assert.rejects(sendMailCard('t1', 'm1', {}, deps), /확인하지 못했어요/);
  assert.ok(draft()?.mail?.tryAt, '"보내는 중" 표시가 남는다');
  assert.equal(draft()?.status, undefined);
  cut = false;
  await assert.rejects(sendMailCard('t1', 'm1', {}, deps), (e: Error) => e.message === UNSURE_MESSAGE);
  assert.equal(s.calls, 1, '확인시키는 누름에는 보내지 않는다');
  assert.equal(draft()?.mail?.tryAt, undefined);
  assert.equal(draft()?.mail?.fail, UNSURE_MESSAGE);
  assert.equal((await sendMailCard('t1', 'm1', {}, deps)).ok, true);
  assert.equal(s.calls, 2);
});

test('보내는 중에 앱이 꺼졌으면: 다시 연 뒤 첫 누름은 확인부터', async () => {
  const { s, deps } = store([turn('t1', H, [mail('m1', { mail: { tryAt: iso(NOW - 60_000) } })])], okSend);
  const g = mailGate(s.chat, 't1', 'm1', NOW);
  assert.deepEqual(g, { ok: false, why: 'check', message: UNSURE_MESSAGE });
  await assert.rejects(sendMailCard('t1', 'm1', {}, deps), /보낸편지함/);
  assert.equal(s.calls, 0);
});

test('보내기 전 검사에서 멈추면(금액 경고 등): 보냄으로 적지 않고, 다음 누름을 막지도 않는다', async () => {
  const { s, deps, draft } = store([turn('t1', H, [mail('m1')])], async () => ({ ok: false, message: '보내지 않았어요 — 금액 확인' }));
  const res = await sendMailCard('t1', 'm1', {}, deps);
  assert.equal(res.ok, false);
  assert.equal(draft()?.status, undefined);
  assert.deepEqual(draft()?.mail, {});
  assert.equal(mailGate(s.chat, 't1', 'm1', NOW).ok, true);
});

test('고쳐 쓴 메일: 같은 곳으로 가는 옛 카드만 닫는다(다른 메일·도로시가 먼저 올린 초안·보낸 것은 그대로)', () => {
  const chat = [
    turn('t1', 3 * H, [mail('old-same'), mail('old-other', { threadId: 'me@kf.example|~|T2', to: 'gcash@help.example' })]),
    turn('t2', 2 * H, [mail('bg-nudge', { cat: 'nudge' }), mail('sent-same', { status: 'sent' }), mail('new-mail-same-to', { threadId: undefined, to: 'New@Customer.example', subject: '견적 안내' }), mail('new-mail-other-subject', { threadId: undefined, to: 'new@customer.example', subject: '출항 일정 안내' })]),
    turn('t3', MAIL_CARD_TTL_MS + H, [mail('too-old')]),
    turn('t4', 0, [mail('fresh')]),
  ];
  assert.deepEqual(supersededMailCards(chat, [{ id: 'fresh', to: 'buyer@a.example', threadId: 'me@kf.example|~|T1' }], NOW), [{ turnId: 't1', draftId: 'old-same' }]);
  // 새 메일은 받는 사람과 제목이 모두 같을 때만(대소문자·띄어쓰기 무시) — 같은 거래처에 보내는 다른 메일(출항 일정)은 닫지 않는다.
  assert.deepEqual(supersededMailCards(chat, [{ id: 'x', to: 'new@customer.example', subject: '견적  안내' }], NOW), [{ turnId: 't2', draftId: 'new-mail-same-to' }]);
  // 오전에 써 둔 견적 메일이 있는데 오후에 같은 거래처로 전혀 다른 새 메일을 부탁: 아무것도 닫지 않는다.
  assert.deepEqual(supersededMailCards(chat, [{ id: 'z', to: 'new@customer.example', subject: '입금 확인 부탁' }], NOW), []);
  assert.equal(supersededNote(0), '');
  assert.match(supersededNote(1), /옛 초안 1개는 닫았어요/);
  assert.notEqual(mailTarget({ to: 'a@b.example', subject: '견적' }), mailTarget({ to: 'a@b.example', subject: '일정' }));
  assert.equal(mailTarget({ to: 'a@b.example', subject: '견적', threadId: 'me|~|T1' }), mailTarget({ to: 'x@y.example', subject: 'Re: 다른 제목', threadId: 'me|~|T1' }));
  // 두 통을 잇달아 부탁한 경우(거래처 + GCash): 서로 다른 곳이라 아무것도 닫지 않는다.
  assert.deepEqual(supersededMailCards(chat, [{ id: 'y', to: 'third@else.example', threadId: 'me@kf.example|~|T9' }], NOW), []);
});

test('카드 저장: 사장님 부탁 메일로(cat chat), 같은 곳으로 두 번 준비했으면 마지막 것만, 확인 누름 기록은 저장하지 않는다', () => {
  const a = { id: 'a', kind: 'gmail' as const, to: 'b@a.example', subject: 's1', body: 'b1', threadId: 'me|~|T1', acked: ['MONEY'], mail: { from: 'me@kf.example', warn: 'w', tryAt: 'x', fail: 'y' } };
  const b = { ...a, id: 'b', body: 'b2' };
  const c = { id: 'c', kind: 'gmail' as const, to: 'gcash@help.example', subject: 's3', body: 'b3' };
  assert.deepEqual(mailCardDrafts([a, b, c]), [
    { id: 'b', kind: 'gmail', to: 'b@a.example', subject: 's1', body: 'b2', threadId: 'me|~|T1', cat: 'chat', mail: { from: 'me@kf.example', warn: 'w' } },
    { id: 'c', kind: 'gmail', to: 'gcash@help.example', subject: 's3', body: 'b3', cat: 'chat' },
  ]);
  assert.deepEqual(mailCardDrafts([]), []);
  // 한 번에 같은 거래처로 서로 다른 새 메일 두 통(견적 + 출항 일정): 카드 두 장이 모두 남는다. 같은 제목으로 다시 쓴 것만 마지막 하나.
  const inv = { id: 'i', kind: 'gmail' as const, to: 'a@cust.example', subject: '견적서 보내드립니다', body: '견적' };
  const sail = { id: 's', kind: 'gmail' as const, to: 'A@cust.example', subject: '출항 일정 안내', body: '일정' };
  assert.deepEqual(mailCardDrafts([inv, sail]).map((d) => d.id), ['i', 's']);
  assert.deepEqual(mailCardDrafts([inv, sail, { ...inv, id: 'i2', body: '견적(고침)' }]).map((d) => d.id), ['s', 'i2']);
});

test('카드 한 줄: 답장인지 새 메일인지와 보내는 계정', () => {
  assert.equal(mailRouteLine({ threadId: 'work@kf.example|~|T1' }), '↩️ 기존 메일에 답장 · 보내는 계정: work@kf.example');
  assert.equal(mailRouteLine({ mail: { from: 'home@gmail.example' } }), '🆕 새 메일 · 보내는 계정: home@gmail.example');
  assert.equal(mailRouteLine({}), '🆕 새 메일 · 보내는 계정: 연결된 구글 계정');
  assert.equal(sentStampText(undefined), '');
  assert.equal(sentStampText({ sentAt: 'nonsense' }), '');
});
