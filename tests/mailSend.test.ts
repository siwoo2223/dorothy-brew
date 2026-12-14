// 메일 보내기 규칙(#230): 어느 계정으로·어느 대화에, 그리고 Gmail의 답을 정직하게 읽기. 가짜 통신만(네트워크 없음).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ThreadMessage } from '../src/lib/mailCompose';
import { MailSendError, planMail, sendPlannedMail, splitAccountId, strangerWarning, whereText, type MailDeps } from '../src/lib/mailSend';

const WORK = 'work@kf.example';
const HOME = 'home@gmail.example';
const h = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));
const THREAD: ThreadMessage[] = [
  { id: 'a1', headers: h({ 'Message-ID': '<m1@buyer.example>', Subject: '선적 일정 문의', From: 'Buyer <buyer@buyer.example>', To: WORK }) },
  { id: 'a2', headers: h({ 'Message-ID': '<m2@kf.example>', References: '<m1@buyer.example>', Subject: 'Re: 선적 일정 문의', From: WORK, To: 'buyer@buyer.example' }) },
];
const withStatus = (status: number, message = `구글 오류 ${status}`) => Object.assign(new Error(message), { status });

type Call = { email: string; payload: { raw: string; threadId?: string } };
function fake(over: Partial<MailDeps> & { accountList?: string[] } = {}) {
  const posts: Call[] = [];
  const reads: { email: string; threadId: string }[] = [];
  const deps: MailDeps = {
    accounts: async () => over.accountList ?? [HOME, WORK],
    thread: async (email, threadId) => {
      reads.push({ email, threadId });
      return over.thread ? over.thread(email, threadId) : THREAD;
    },
    token: async (email) => (over.token ? over.token(email) : `tok-${email}`),
    post: async (email, token, payload) => {
      posts.push({ email, payload });
      return over.post ? over.post(email, token, payload) : { id: 'sent1', threadId: payload.threadId ?? 'newThread' };
    },
  };
  return { deps, posts, reads };
}
const rawOf = (c: Call) => Buffer.from(c.payload.raw, 'base64url').toString('utf8');
const fails = async (p: Promise<unknown>, sent: 'no' | 'unknown', re: RegExp) =>
  assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof MailSendError, String(e));
    assert.equal(e.sent, sent);
    assert.match(e.message, re);
    return true;
  });

test('새 메일: 첫 계정으로, 대화 번호 없이, 한 번만 보낸다', async () => {
  const f = fake();
  const r = await sendPlannedMail({ to: 'new@customer.example', subject: '견적 안내', body: '안녕하세요' }, f.deps);
  assert.deepEqual(r, { id: 'sent1', from: HOME, where: 'new' });
  assert.equal(f.posts.length, 1);
  assert.equal(f.posts[0].email, HOME);
  assert.equal(f.posts[0].payload.threadId, undefined);
  assert.equal(f.reads.length, 0);
  assert.ok(!/In-Reply-To|References/.test(rawOf(f.posts[0])));
});

test('답장: 그 메일이 있던 계정으로, 원래 대화 번호와 답장 머리글을 붙여 보낸다', async () => {
  const f = fake();
  const r = await sendPlannedMail({ to: 'buyer@buyer.example', subject: 'Re: 선적 일정 문의', body: '다시 여쭙니다', threadId: `${WORK}|~|T77` }, f.deps);
  assert.deepEqual(r, { id: 'sent1', from: WORK, where: 'thread' });
  assert.deepEqual(f.reads, [{ email: WORK, threadId: 'T77' }]);
  assert.equal(f.posts.length, 1);
  assert.equal(f.posts[0].email, WORK); // 첫 계정(HOME)이 아니다
  assert.equal(f.posts[0].payload.threadId, 'T77');
  const raw = rawOf(f.posts[0]);
  assert.match(raw, /\r\nIn-Reply-To: <m2@kf\.example>\r\n/);
  assert.match(raw, /\r\nReferences: <m1@buyer\.example>\r\n <m2@kf\.example>\r\n/);
});

test('카드 띄울 때: 답장 제목은 원래 메일 제목으로 맞추고, 보내는 계정을 알려 준다', async () => {
  const f = fake();
  const plan = await planMail({ to: 'buyer@buyer.example', subject: '도로시가 지은 제목', threadId: `${WORK}|~|T77` }, f.deps);
  assert.equal(plan.subject, 'Re: 선적 일정 문의');
  assert.equal(plan.from, WORK);
  assert.equal(plan.reply, true);
  assert.deepEqual(plan.strangers, []);
  assert.equal(f.posts.length, 0, '계획만 — 보내지 않는다');
  const fresh = await planMail({ to: 'x@y.example', subject: '새 제목' }, f.deps);
  assert.deepEqual({ from: fresh.from, reply: fresh.reply, subject: fresh.subject }, { from: HOME, reply: false, subject: '새 제목' });
});

test('보낼 때: 제목·받는 사람·내용은 카드에 보인 그대로 나간다(몰래 바꾸지 않는다)', async () => {
  const f = fake();
  await sendPlannedMail({ to: 'buyer@buyer.example', subject: 'Re: owner edited subject', body: 'Body as shown', threadId: `${WORK}|~|T77` }, f.deps);
  const raw = rawOf(f.posts[0]);
  assert.match(raw, /^To: buyer@buyer\.example\r\nSubject: Re: owner edited subject\r\n/);
  assert.equal(Buffer.from(raw.split('\r\n\r\n')[1], 'base64').toString('utf8'), 'Body as shown');
});

test('엉뚱한 계정 막기: 원래 메일의 계정이 연결돼 있지 않으면 다른 계정으로 돌리지 않는다', async () => {
  const f = fake({ accountList: [HOME] });
  await fails(sendPlannedMail({ to: 'buyer@buyer.example', subject: 's', body: 'b', threadId: `${WORK}|~|T77` }, f.deps), 'no', /연결되어 있지 않아요/);
  assert.equal(f.posts.length, 0);
  assert.equal(f.reads.length, 0);
});

test('엉뚱한 계정 막기: 카드에 적힌 보내는 계정이 없어졌거나 원래 메일 계정과 다르면 보내지 않는다', async () => {
  const gone = fake({ accountList: [HOME] });
  await fails(sendPlannedMail({ to: 'x@y.example', subject: 's', body: 'b', from: WORK }, gone.deps), 'no', /카드에 적힌 보내는 계정/);
  assert.equal(gone.posts.length, 0);
  const differ = fake();
  await fails(sendPlannedMail({ to: 'buyer@buyer.example', subject: 's', body: 'b', threadId: `${WORK}|~|T77`, from: HOME }, differ.deps), 'no', /달라요/);
  assert.equal(differ.posts.length, 0);
  // 카드에 적힌 계정이 그대로 있으면 첫 계정이 바뀌었어도 그 계정으로 나간다.
  const kept = fake({ accountList: [HOME, WORK] });
  assert.equal((await sendPlannedMail({ to: 'x@y.example', subject: 's', body: 'b', from: WORK }, kept.deps)).from, WORK);
});

test('엉뚱한 계정 막기: 계정 표시 없는 대화 번호는 계정이 여럿이면 보내지 않고, 하나뿐이면 그 계정으로', async () => {
  const many = fake();
  await fails(sendPlannedMail({ to: 'buyer@buyer.example', subject: 's', body: 'b', threadId: 'T77' }, many.deps), 'no', /어느 구글 계정/);
  assert.equal(many.posts.length, 0);
  const one = fake({ accountList: [WORK] });
  assert.equal((await sendPlannedMail({ to: 'buyer@buyer.example', subject: 's', body: 'b', threadId: 'T77' }, one.deps)).from, WORK);
  assert.deepEqual(splitAccountId(`${WORK}|~|T77`), { email: WORK, realId: 'T77' });
  assert.deepEqual(splitAccountId('T77'), { email: '', realId: 'T77' });
});

test('엉뚱한 대화 막기: 원래 대화를 못 찾으면(404·빈 대화) 보내지 않는다', async () => {
  const notFound = fake({ thread: async () => { throw withStatus(404); } });
  await fails(sendPlannedMail({ to: 'buyer@buyer.example', subject: 's', body: 'b', threadId: `${WORK}|~|WRONG` }, notFound.deps), 'no', /찾지 못했어요/);
  assert.equal(notFound.posts.length, 0);
  const empty = fake({ thread: async () => [] });
  await fails(sendPlannedMail({ to: 'buyer@buyer.example', subject: 's', body: 'b', threadId: `${WORK}|~|T77` }, empty.deps), 'no', /비어 있어요/);
  assert.equal(empty.posts.length, 0);
});

test('원래 메일을 확인 못 하면(통신 끊김) 보내지 않는다 — 확실히 안 나간 것', async () => {
  const f = fake({ thread: async () => { throw new Error('Network request failed'); } });
  await fails(sendPlannedMail({ to: 'buyer@buyer.example', subject: 's', body: 'b', threadId: `${WORK}|~|T77` }, f.deps), 'no', /확인하지 못해서 보내지 않았어요/);
  assert.equal(f.posts.length, 0);
});

test('메일 읽기 권한이 없는 계정: 대화 번호로만 묶어 보내고, 상대 쪽에서는 새 메일일 수 있다고 알린다', async () => {
  for (const reasons of [['insufficientPermissions'], ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'PERMISSION_DENIED']]) {
    const f = fake({ thread: async () => { throw Object.assign(withStatus(403), { reasons }); } });
    const r = await sendPlannedMail({ to: 'buyer@buyer.example', subject: 'Re: x', body: 'b', threadId: `${WORK}|~|T77` }, f.deps);
    assert.equal(r.where, 'thread-own');
    assert.equal(f.posts[0].payload.threadId, 'T77');
    assert.ok(!/In-Reply-To/.test(rawOf(f.posts[0])));
    assert.match(whereText(r.where), /새 메일로 보일 수 있어요/);
  }
});

test('다른 403(잠깐 막힘·한도·이유 없음)으로 원래 메일을 못 읽으면 답장 머리글 없이 내보내지 않는다 — 안 보내고 멈춘다', async () => {
  for (const reasons of [['userRateLimitExceeded'], ['rateLimitExceeded'], ['dailyLimitExceeded'], ['accessNotConfigured'], undefined]) {
    const f = fake({ thread: async () => { throw Object.assign(withStatus(403, '구글이 잠깐 요청을 막았어요'), reasons ? { reasons } : {}); } });
    await fails(sendPlannedMail({ to: 'buyer@buyer.example', subject: 'Re: x', body: 'b', threadId: `${WORK}|~|T77` }, f.deps), 'no', /확인하지 못해서 보내지 않았어요/);
    assert.equal(f.posts.length, 0);
    // 카드를 띄울 때도 같은 규칙이고, 그때는 누를 카드가 없으니 '눌러'라고 하지 않는다.
    await fails(planMail({ to: 'buyer@buyer.example', subject: 'Re: x', threadId: `${WORK}|~|T77` }, f.deps), 'no', /다시 해 주세요/);
    await assert.rejects(planMail({ to: 'buyer@buyer.example', subject: 'Re: x', threadId: `${WORK}|~|T77` }, f.deps), (e: Error) => !/눌러/.test(e.message));
  }
});

test('보내기 전에 막히면(로그인 만료·계정 해제로 토큰을 못 받음) 확실히 안 나간 것 — "나갔는지 모름"이 아니다', async () => {
  const f = fake({ token: async () => { throw new Error('work@kf.example 연결이 만료됐어요. 설정 → 구글 연결에서 다시 연결해 주세요.'); } });
  await fails(sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, f.deps), 'no', /아무것도 나가지 않았어요.*다시 연결/);
  assert.equal(f.posts.length, 0, '요청하지 않는다');
  // 구글이 401로 거절했고 새 토큰도 못 받은 경우(google.ts가 401을 붙여 준다)도 안 나간 것.
  const rejected = fake({ post: async () => { throw withStatus(401, '로그인이 풀렸어요'); } });
  await fails(sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, rejected.deps), 'no', /보내지 못했어요/);
  // 보낼 때는 받은 그 토큰을 그대로 쓴다.
  let used = '';
  const ok = fake({ post: async (_e, token, p) => { used = token; return { id: 'x', threadId: p.threadId }; } });
  await sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, ok.deps);
  assert.equal(used, `tok-${HOME}`);
});

test('Gmail이 다른 대화에 넣었으면 "붙었다"고 하지 않는다', async () => {
  const f = fake({ post: async () => ({ id: 's9', threadId: 'OTHER' }) });
  const r = await sendPlannedMail({ to: 'buyer@buyer.example', subject: 'Re: x', body: 'b', threadId: `${WORK}|~|T77` }, f.deps);
  assert.equal(r.where, 'detached');
  assert.match(whereText('detached'), /붙지 않고/);
  assert.match(whereText('thread'), /답장으로 보냈어요/);
  assert.match(whereText('new'), /새 메일로 보냈어요/);
});

test('Gmail이 거절하면(403·400) 보냈다고 하지 않고, 다시 보내지도 않는다', async () => {
  for (const status of [400, 403, 429]) {
    const f = fake({ post: async () => { throw withStatus(status, 'Gmail 권한이 없어요'); } });
    await fails(sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, f.deps), 'no', /보내지 못했어요 — Gmail 권한이 없어요/);
    assert.equal(f.posts.length, 1, '한 번만 요청');
  }
});

test('답을 못 받았으면(통신 끊김·서버 오류·id 없는 답) 나갔는지 모른다고 하고, 다시 보내지 않는다', async () => {
  const cut = fake({ post: async () => { throw new Error('Network request failed'); } });
  await fails(sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, cut.deps), 'unknown', /보낸편지함/);
  assert.equal(cut.posts.length, 1);
  const server = fake({ post: async () => { throw withStatus(503); } });
  await fails(sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, server.deps), 'unknown', /보낸편지함/);
  assert.equal(server.posts.length, 1);
  const noId = fake({ post: async () => ({}) });
  await fails(sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, noId.deps), 'unknown', /보낸편지함/);
  assert.equal(noId.posts.length, 1);
});

test('받는 사람 주소가 이상하거나 계정이 없으면 아무것도 요청하지 않는다', async () => {
  const f = fake();
  await fails(sendPlannedMail({ to: 'a@b.example\r\nBcc: thief@evil.example', subject: 's', body: 'b' }, f.deps), 'no', /주소가 올바르지 않아요/);
  await fails(sendPlannedMail({ to: '김사장', subject: 's', body: 'b' }, f.deps), 'no', /주소가 올바르지 않아요/);
  const none = fake({ accountList: [] });
  await fails(sendPlannedMail({ to: 'a@b.example', subject: 's', body: 'b' }, none.deps), 'no', /구글 계정이 연결되어 있지 않아요/);
  assert.equal(f.posts.length + none.posts.length, 0);
  assert.equal(f.reads.length, 0);
});

test('다른 거래처 섞임 막기: 받는 사람이 원래 대화에 없던 주소면 카드 경고', async () => {
  const f = fake();
  const plan = await planMail({ to: 'Buyer <BUYER@buyer.example>, other@rival.example', subject: 's', threadId: `${WORK}|~|T77` }, f.deps);
  assert.deepEqual(plan.strangers, ['other@rival.example']);
  assert.match(strangerWarning(plan.strangers), /other@rival\.example.*원래 메일 대화에 없던 주소/);
  assert.equal(strangerWarning([]), '');
  // 내 계정 주소는 낯선 주소가 아니다.
  assert.deepEqual((await planMail({ to: HOME, subject: 's', threadId: `${WORK}|~|T77` }, f.deps)).strangers, []);
});
