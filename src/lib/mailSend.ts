/**
 * 메일 보내기의 판단(#230): 어느 계정으로, 새 메일인지 기존 메일에 답장인지, 그리고 Gmail의 답을 정직하게 읽기.
 * 실제 통신(계정 목록·원래 대화 읽기·보내기)은 밖에서 넣어 준다(google.ts) — 여기서는 규칙만, 그래서 시험할 수 있다.
 *
 * 지키는 것:
 * - 답장은 그 메일이 있던 계정으로만. 그 계정이 지금 연결돼 있지 않으면 다른 계정으로 돌리지 않고 멈춘다.
 * - 카드에 적힌 '보내는 계정'과 다른 계정으로는 보내지 않는다.
 * - 원래 대화를 못 찾으면(다른 계정 메일·지워짐) 보내지 않는다.
 * - 보내기 요청은 딱 한 번. 실패해도 여기서 다시 보내지 않는다(두 번 보내기 방지).
 * - Gmail이 거절했으면 '안 보냄', 답을 못 받았으면 '보내졌는지 모름'으로 구분해 알린다.
 */
import { addressesIn, buildRawMail, parseAddressList, pickReplyHeaders, replySubject, toBase64Url, MailAddressError, type ThreadMessage } from './mailCompose';

/** google.ts 의 SEP 와 같다: 'email|~|id' — 메일·대화 id에 어느 계정 것인지 붙여 둔 표시. */
export const ACCOUNT_SEP = '|~|';

export function splitAccountId(id: string | undefined): { email: string; realId: string } {
  const v = String(id ?? '').trim();
  const i = v.indexOf(ACCOUNT_SEP);
  return i === -1 ? { email: '', realId: v } : { email: v.slice(0, i).trim(), realId: v.slice(i + ACCOUNT_SEP.length).trim() };
}

export type MailDeps = {
  /** 지금 연결된 구글 계정들(첫 번째가 기본 계정). */
  accounts: () => Promise<string[]>;
  /** 그 계정에서 원래 대화의 메일들(머리글만). 실패하면 status(구글 응답 코드)가 달린 오류를 던진다. */
  thread: (email: string, threadId: string) => Promise<ThreadMessage[]>;
  /** 그 계정의 보내기 열쇠(토큰). 보내기 요청 전에 받는다 — 여기서 실패하면(로그인 만료·계정 해제) 아무것도 나가지 않은 것이다. */
  token: (email: string) => Promise<string>;
  /** 그 계정으로 한 통 보낸다(한 번만 부른다). */
  post: (email: string, token: string, payload: { raw: string; threadId?: string }) => Promise<{ id?: string; threadId?: string }>;
};

/** sent: 'no' = 확실히 안 나감(다시 눌러도 됨) · 'unknown' = 나갔는지 모름(보낸편지함 확인 뒤에만 다시). */
export class MailSendError extends Error {
  sent: 'no' | 'unknown';
  constructor(message: string, sent: 'no' | 'unknown' = 'no') {
    super(message);
    this.name = 'MailSendError';
    this.sent = sent;
  }
}

const statusOf = (e: unknown): number | undefined => {
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' && s > 0 ? s : undefined;
};
/** 구글이 알려 준 거절 이유들(GoogleApiError.reasons). 없으면 빈 목록. */
const reasonsOf = (e: unknown): string[] => {
  const r = (e as { reasons?: unknown } | null)?.reasons;
  return Array.isArray(r) ? r.map((x) => String(x ?? '').toLowerCase()) : [];
};
/** 403 가운데 '이 계정에 메일 읽기 권한(체크)이 없음'만. 잠깐 막힘·한도·API 꺼짐 같은 다른 403은 아니다. */
const noReadScope = (e: unknown) => reasonsOf(e).some((r) => r === 'insufficientpermissions' || r === 'access_token_scope_insufficient');
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200);

export type MailInput = { to: string; subject: string; body?: string; threadId?: string; /** 카드에 적힌 보내는 계정(있으면 그 계정으로만). */ from?: string };

export type MailPlan = {
  /** 보내는 계정. */
  from: string;
  /** 기존 메일에 답장인지. */
  reply: boolean;
  threadId?: string;
  /** 답장이면 원래 메일 제목에 맞춘 제목, 아니면 주어진 제목. */
  subject: string;
  inReplyTo?: string;
  references: string[];
  /** 원래 메일의 머리글을 읽었는지(false면 상대 쪽에서는 새 메일로 보일 수 있다). */
  headers: boolean;
  /** 받는 사람 중 원래 대화에 없던 주소(카드에 경고). */
  strangers: string[];
};

/**
 * 보낼 계정과 답장 정보를 정한다(보내지는 않는다). 카드를 띄울 때 한 번, [보내기] 때 한 번 더 부른다.
 * 정할 수 없으면 MailSendError(sent 'no').
 */
export async function planMail(input: MailInput, deps: MailDeps): Promise<MailPlan> {
  const recipients = parseAddressList(input.to);
  if (!recipients) throw new MailSendError(new MailAddressError(input.to).message);
  const accounts = (await deps.accounts()).map((a) => String(a ?? '').trim()).filter(Boolean);
  if (!accounts.length) throw new MailSendError('구글 계정이 연결되어 있지 않아요. 설정 → 구글 연결에서 연결해 주세요. (보내지 않았어요)');
  const has = (email: string) => accounts.find((a) => a.toLowerCase() === email.toLowerCase());
  const wanted = String(input.from ?? '').trim();
  const routed = splitAccountId(input.threadId);

  if (!routed.realId) {
    const from = wanted ? has(wanted) : accounts[0];
    if (!from) throw new MailSendError(`카드에 적힌 보내는 계정(${wanted})이 지금 연결되어 있지 않아요. 다른 계정으로 보내지 않았어요 — 설정 → 구글 연결에서 다시 연결하거나, 도로시에게 메일을 다시 써 달라고 해 주세요.`);
    return { from, reply: false, subject: String(input.subject ?? '').trim(), references: [], headers: false, strangers: [] };
  }

  // 답장: 그 메일이 있던 계정으로만.
  if (!routed.email && accounts.length > 1) {
    throw new MailSendError('어느 구글 계정의 메일에 답장하는지 알 수 없어요(계정이 여러 개예요). 보내지 않았어요 — 도로시에게 그 메일을 다시 찾아 답장을 써 달라고 해 주세요.');
  }
  const from = routed.email ? has(routed.email) : accounts[0];
  if (!from) throw new MailSendError(`원래 메일이 있던 계정(${routed.email})이 지금 연결되어 있지 않아요. 다른 계정으로 보내지 않았어요 — 설정 → 구글 연결에서 그 계정을 다시 연결해 주세요.`);
  if (wanted && wanted.toLowerCase() !== from.toLowerCase()) {
    throw new MailSendError(`카드에 적힌 보내는 계정(${wanted})과 원래 메일의 계정(${from})이 달라요. 보내지 않았어요 — 도로시에게 메일을 다시 써 달라고 해 주세요.`);
  }

  let messages: ThreadMessage[];
  try {
    messages = await deps.thread(from, routed.realId);
  } catch (e) {
    const status = statusOf(e);
    if (status === 404 || status === 400) {
      throw new MailSendError(`${from} 계정에서 원래 메일 대화를 찾지 못했어요(지워졌거나 다른 계정의 메일일 수 있어요). 엉뚱한 곳에 붙지 않게 보내지 않았어요.`);
    }
    if (status === 403 && noReadScope(e)) {
      // 메일 읽기 권한이 없는 계정: 머리글은 못 붙이지만 Gmail 대화 번호로는 묶어 보낸다(결과에 그대로 알린다).
      // 다른 403(잠깐 막힘·한도)은 아래로: 답장 머리글 없이 내보내지 않고 멈춘다 — 조금 뒤 다시 하면 진짜 답장으로 나간다.
      return { from, reply: true, threadId: routed.realId, subject: String(input.subject ?? '').trim(), references: [], headers: false, strangers: [] };
    }
    throw new MailSendError(`원래 메일을 확인하지 못해서 보내지 않았어요 — ${reasonOf(e)} 잠시 뒤 다시 해 주세요.`);
  }
  const picked = pickReplyHeaders(messages);
  if (!picked) throw new MailSendError(`${from} 계정에서 원래 메일 대화가 비어 있어요(지워졌을 수 있어요). 보내지 않았어요.`);
  const known = new Set([...picked.addresses, ...accounts.map((a) => a.toLowerCase())]);
  const strangers = addressesIn(...recipients.map((r) => r.address)).filter((a) => !known.has(a));
  return {
    from,
    reply: true,
    threadId: routed.realId,
    subject: replySubject(picked.subject, input.subject),
    inReplyTo: picked.inReplyTo,
    references: picked.references,
    headers: !!picked.inReplyTo,
    strangers,
  };
}

export type MailSent = {
  id: string;
  from: string;
  /**
   * new = 새 메일 · thread = 기존 메일에 답장으로 붙음 · thread-own = 내 Gmail에서는 묶였지만 답장 머리글은 못 붙임 ·
   * detached = 답장으로 보냈지만 Gmail이 다른 대화로 넣음.
   */
  where: 'new' | 'thread' | 'thread-own' | 'detached';
};

/**
 * 사장님이 [보내기]를 누른 메일 한 통을 보낸다. 카드에 보인 받는 사람·제목·내용 그대로 나가고, 답장이면
 * 보이지 않는 답장 머리글만 덧붙인다. 보내기 요청은 한 번뿐이고 다시 시도하지 않는다.
 */
export async function sendPlannedMail(input: MailInput & { body: string }, deps: MailDeps): Promise<MailSent> {
  const plan = await planMail(input, deps);
  let raw: string;
  try {
    raw = buildRawMail({ to: input.to, subject: input.subject, body: input.body, inReplyTo: plan.inReplyTo, references: plan.references });
  } catch (e) {
    throw new MailSendError(reasonOf(e));
  }
  // 보내기 열쇠를 먼저 받는다: 여기서 막히면(로그인 만료·계정 해제·새로 받기 실패) 요청 자체를 안 한 것이라 확실히 안 나갔다.
  let token: string;
  try {
    token = await deps.token(plan.from);
  } catch (e) {
    throw new MailSendError(`보내지 못했어요(아무것도 나가지 않았어요) — ${reasonOf(e)}`);
  }
  let res: { id?: string; threadId?: string };
  try {
    res = await deps.post(plan.from, token, { raw: toBase64Url(raw), ...(plan.threadId ? { threadId: plan.threadId } : {}) });
  } catch (e) {
    // 구글이 답을 준 거절(코드 있음)은 확실히 안 나간 것. 답을 못 받았으면(통신 끊김 등) 나갔는지 알 수 없다.
    // 구글 서버 오류(5xx)도 나갔는지 장담할 수 없다.
    const status = statusOf(e);
    if (status && status < 500) throw new MailSendError(`보내지 못했어요 — ${reasonOf(e)}`);
    throw new MailSendError(`보내는 중에 문제가 생겨서, 메일이 나갔는지 확인하지 못했어요. 다시 누르기 전에 Gmail '보낸편지함'을 먼저 봐 주세요(두 번 가지 않게). (${reasonOf(e)})`, 'unknown');
  }
  const id = String(res?.id ?? '').trim();
  if (!id) throw new MailSendError("Gmail이 보냈다는 답을 주지 않았어요. 다시 누르기 전에 Gmail '보낸편지함'을 먼저 봐 주세요(두 번 가지 않게).", 'unknown');
  const where: MailSent['where'] = !plan.reply ? 'new' : String(res.threadId ?? '') !== plan.threadId ? 'detached' : plan.headers ? 'thread' : 'thread-own';
  return { id, from: plan.from, where };
}

/** 보낸 결과 한 마디(카드의 도장·대화 줄에 그대로). */
export function whereText(where: MailSent['where']): string {
  if (where === 'thread') return '기존 메일에 답장으로 보냈어요';
  if (where === 'thread-own') return '기존 메일에 이어 보냈어요(상대 메일함에서는 새 메일로 보일 수 있어요)';
  if (where === 'detached') return '보냈지만 기존 메일에 붙지 않고 새 메일로 갔어요';
  return '새 메일로 보냈어요';
}

/** 카드에 붙일 경고: 받는 사람이 원래 대화에 없던 주소일 때. 없으면 ''. */
export function strangerWarning(strangers: readonly string[]): string {
  return strangers.length ? `받는 사람 ${strangers.join(', ')} 은(는) 원래 메일 대화에 없던 주소예요. 맞는지 꼭 확인해 주세요.` : '';
}
