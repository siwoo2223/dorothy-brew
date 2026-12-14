/**
 * 메일 확인 카드의 상태(#230) — 순수 계산과, 한 번에 한 번만 보내게 하는 문지기.
 *
 * 메일 카드는 도로시 말(대화 턴)에 초안으로 저장돼 다음 말을 보내도·앱을 다시 열어도 남는다. 남는 만큼 위험도 생긴다:
 * 같은 카드를 두 번 누르기(대화와 결재함, 다시 연 뒤), 취소한 카드가 다시 뜨기, 고친 새 초안이 있는데 옛 초안 보내기.
 * 그래서 [보내기]는 늘 sendMailCard 하나로만 지나가고, 지금 저장된 상태를 다시 읽어 확인한 뒤에만 보낸다.
 */

/** 초안에 같이 저장되는 메일 카드 정보. 비밀은 없다(주소·시각·결과 문구뿐). */
export type MailCardState = {
  /** 보내는 구글 계정(카드에 보이고, 보낼 때 이 계정으로만 보낸다). */
  from?: string;
  /** 카드에 보일 경고(받는 사람이 원래 대화에 없던 주소 등). */
  warn?: string;
  /** 보내기를 시작한 시각(ISO). 남아 있으면 지난 보내기의 끝을 보지 못한 것 — 다시 보내기 전에 확인시킨다. */
  tryAt?: string;
  /** 마지막 실패 이유(카드에 빨갛게). */
  fail?: string;
  /** 보낸 시각(ISO)과 결과 한 마디('기존 메일에 답장으로 보냈어요' 등). 보낸 뒤 카드 자리에 도장으로 남는다. */
  sentAt?: string;
  note?: string;
};

type Draft = { id: string; kind: string; to?: string; subject?: string; threadId?: string; status?: 'sent' | 'cancelled'; cat?: string; mail?: MailCardState };
type Turn = { id: string; role: string; createdAt: string; drafts?: (Draft | null | undefined)[] };

export const MAIL_CARD_TTL_MS = 48 * 3600_000;
const SEP = '|~|';

/** 카드 맨 위 한 줄: 새 메일인지 답장인지, 어느 계정으로 보내는지. */
export function mailRouteLine(a: { threadId?: string; mail?: MailCardState }): string {
  const thread = String(a.threadId ?? '').trim();
  const i = thread.indexOf(SEP);
  const account = String(a.mail?.from || (i > 0 ? thread.slice(0, i) : '')).trim();
  return `${thread ? '↩️ 기존 메일에 답장' : '🆕 새 메일'} · 보내는 계정: ${account || '연결된 구글 계정'}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 보낸 뒤 카드 자리에 남는 도장: '✅ 보냄 12/14 15:02 · 기존 메일에 답장으로 보냈어요 · a@b.com'. */
export function sentStampText(m: MailCardState | undefined): string {
  const at = Date.parse(m?.sentAt ?? '');
  if (!Number.isFinite(at)) return '';
  const d = new Date(at);
  const when = `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return [`✅ 보냄 ${when}`, m?.note, m?.from].filter(Boolean).join(' · ');
}

export type MailGate =
  | { ok: true }
  /** check = 지난 보내기의 끝을 못 봤다: 이번에는 보내지 않고 확인시킨다(한 번 더 누르면 보낸다). */
  | { ok: false; why: 'sent' | 'cancelled' | 'gone' | 'expired' | 'check'; message: string };

export const UNSURE_MESSAGE =
  "지난번 보내기가 끝났는지 확인하지 못했어요. 두 번 가지 않게 Gmail '보낸편지함'을 먼저 봐 주세요. 안 갔으면 [보내기]를 한 번 더 눌러 주세요. 이미 갔으면 [취소]로 이 카드를 닫아 주세요.";

/** 지금 저장된 상태로 이 카드를 보내도 되는지. 카드가 그려질 때의 값이 아니라 누른 그 순간의 대화 기록을 넣는다. */
export function mailGate(chat: readonly Turn[], turnId: string, draftId: string, now: number): MailGate {
  const turn = chat.find((t) => t && t.id === turnId);
  const d = turn?.drafts?.find((x) => x && x.id === draftId);
  if (!turn || !d || d.kind !== 'gmail') return { ok: false, why: 'gone', message: '이 메일 카드를 찾지 못했어요(대화에서 지워졌어요). 보내지 않았어요 — 도로시에게 다시 써 달라고 해 주세요.' };
  if (d.status === 'sent') return { ok: false, why: 'sent', message: '이 메일은 이미 보냈어요. 다시 보내지 않았어요.' };
  if (d.status === 'cancelled') return { ok: false, why: 'cancelled', message: '취소했거나 새 초안으로 바뀐 카드예요. 보내지 않았어요.' };
  if (!(now - Date.parse(turn.createdAt) < MAIL_CARD_TTL_MS)) return { ok: false, why: 'expired', message: '준비한 지 이틀이 넘은 메일이에요. 내용이 낡았을 수 있어 보내지 않았어요 — 도로시에게 다시 써 달라고 해 주세요.' };
  if (d.mail?.tryAt) return { ok: false, why: 'check', message: UNSURE_MESSAGE };
  return { ok: true };
}

const sending = new Set<string>();

type SendResult = { ok: boolean; message: string; mail?: { from?: string; note?: string } };

export type MailCardSendDeps<A, R extends SendResult> = {
  /** 지금 저장된 대화(누른 그 순간). */
  chat: () => readonly Turn[];
  /** 초안에 상태를 적는다(바로 저장된다). mail 은 통째로 바꾼다. */
  /** subject·body 는 보냈을 때만 온다: 카드에서 고쳐 보낸 그대로를 초안에 적어, 도장이 실제로 나간 제목을 보여 주게. */
  patch: (turnId: string, draftId: string, patch: { status?: 'sent'; mail: MailCardState; subject?: string; body?: string }) => void;
  /** 실제 보내기(대화 카드와 같은 executePendingAction). 보냈으면 mail 에 결과가 온다. */
  execute: (a: A) => Promise<R>;
  now: () => number;
};

const unsure = (e: unknown) => (e as { sent?: unknown } | null)?.sent === 'unknown';

/**
 * 저장된 메일 카드의 [보내기] — 보내는 길은 이것 하나다.
 * 1) 저장된 상태를 다시 읽어 이미 보냈거나 취소·기한 지난 카드는 막고, 2) 같은 카드가 동시에 두 번 눌리는 것을 막고,
 * 3) 보내기 전에 '보내는 중' 표시를 저장해(앱이 꺼져도 남는다) 끝을 못 본 보내기를 다음에 확인시키고,
 * 4) 결과(보냄 도장 / 실패 이유)를 카드에 남긴다. 못 보냈으면 이유를 던진다(카드가 빨갛게 보여 준다).
 */
export async function sendMailCard<A, R extends SendResult>(turnId: string, draftId: string, action: A, deps: MailCardSendDeps<A, R>): Promise<R> {
  const key = `${turnId}:${draftId}`;
  if (sending.has(key)) throw new Error('이 메일은 지금 보내는 중이에요. 잠시만 기다려 주세요.');
  sending.add(key);
  try {
    const gate = mailGate(deps.chat(), turnId, draftId, deps.now());
    const saved = deps.chat().find((t) => t && t.id === turnId)?.drafts?.find((x) => x && x.id === draftId)?.mail ?? {};
    const keep: MailCardState = { ...(saved.from ? { from: saved.from } : {}), ...(saved.warn ? { warn: saved.warn } : {}) };
    if (!gate.ok) {
      // 확인시킨 뒤에는 표시를 지워, 사장님이 보낸편지함을 보고 한 번 더 누르면 보내진다.
      if (gate.why === 'check') deps.patch(turnId, draftId, { mail: { ...keep, fail: gate.message } });
      throw new Error(gate.message);
    }
    deps.patch(turnId, draftId, { mail: { ...keep, tryAt: new Date(deps.now()).toISOString() } });
    let res: R;
    try {
      res = (await deps.execute(action)) as R;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // 나갔는지 모르면 '보내는 중' 표시를 남겨 다음 누름에서 확인시킨다. 확실히 안 나갔으면 지운다.
      deps.patch(turnId, draftId, { mail: unsure(e) ? { ...keep, tryAt: new Date(deps.now()).toISOString(), fail: message } : { ...keep, fail: message } });
      throw e instanceof Error ? e : new Error(message);
    }
    if (!res.ok) {
      // 보내기 전 검사(인증번호·금액 경고)에서 멈춘 것: 아무것도 나가지 않았다.
      deps.patch(turnId, draftId, { mail: keep });
      return res;
    }
    // 카드에서 [고치기]로 바꿔 보냈으면 그 제목·내용이 나간 것이다 — 저장된 초안도 나간 그대로 맞춘다.
    const went = action as { subject?: unknown; body?: unknown } | null;
    const asSent = { ...(typeof went?.subject === 'string' ? { subject: went.subject } : {}), ...(typeof went?.body === 'string' ? { body: went.body } : {}) };
    deps.patch(turnId, draftId, { status: 'sent', ...asSent, mail: { ...keep, ...(res.mail?.from ? { from: res.mail.from } : {}), sentAt: new Date(deps.now()).toISOString(), note: res.mail?.note } });
    return res;
  } finally {
    sending.delete(key);
  }
}

const norm = (s: string | undefined) => String(s ?? '').toLowerCase().replace(/\s+/g, '');

/**
 * '같은 메일'인지 가리는 열쇠. 답장은 같은 원래 메일(대화)이면 같은 메일이다. 새 메일은 받는 사람과 제목이 모두 같아야 한다 —
 * 받는 사람만 보면 한 거래처에 보내는 서로 다른 메일(견적 안내와 출항 일정)이 하나로 합쳐져 하나가 사라진다.
 */
export function mailTarget(d: { to?: string; subject?: string; threadId?: string }): string {
  const thread = String(d.threadId ?? '').trim();
  return thread ? `t:${thread}` : `n:${norm(d.to)}${SEP}${norm(d.subject)}`;
}

/**
 * 새 메일 카드가 올라올 때 정리할 옛 카드: 사장님이 고쳐 달라고 해서 같은 메일(같은 원래 메일, 새 메일이면 같은 받는 사람·같은 제목)을
 * 다시 쓴 초안이면, 아직 안 보낸 옛 초안은 닫는다(옛 글이 실수로 나가지 않게). 다른 메일 카드는 그대로 둔다.
 * 사장님 부탁으로 만든 카드(cat 'chat')만 본다 — 도로시가 먼저 올린 재촉·답장 초안은 건드리지 않는다.
 * 닫을 때는 화면이 supersededNote 로 그 사실을 대화에 적는다(말없이 사라지지 않게).
 */
export function supersededMailCards(chat: readonly Turn[], fresh: readonly { id: string; to?: string; subject?: string; threadId?: string }[], now: number): { turnId: string; draftId: string }[] {
  const target = mailTarget;
  const targets = new Set(fresh.map(target));
  const ids = new Set(fresh.map((f) => f.id));
  const out: { turnId: string; draftId: string }[] = [];
  for (const turn of chat) {
    if (!turn || turn.role !== 'assistant' || !Array.isArray(turn.drafts)) continue;
    if (!(now - Date.parse(turn.createdAt) < MAIL_CARD_TTL_MS)) continue;
    for (const d of turn.drafts) {
      if (!d || d.kind !== 'gmail' || d.status || d.cat !== 'chat' || ids.has(d.id)) continue;
      if (targets.has(target(d))) out.push({ turnId: turn.id, draftId: d.id });
    }
  }
  return out;
}

/** 옛 초안을 닫았을 때 그 답 끝에 붙이는 한 줄(닫은 게 없으면 ''). */
export function supersededNote(count: number): string {
  return count > 0 ? `✋ 같은 메일을 새로 썼어요. 아직 안 보낸 옛 초안 ${count}개는 닫았어요(옛 글은 나가지 않아요).` : '';
}

type MailAction = { id: string; kind: 'gmail'; to: string; subject: string; body: string; threadId?: string; mail?: MailCardState };

/**
 * 이번 답에서 도로시가 준비한 메일 카드들 → 그 말에 저장할 초안(cat 'chat' = 사장님 부탁으로 만든 것).
 * 같은 메일(mailTarget)을 두 번 준비했으면 마지막 것만 남긴다 — 받는 사람이 같아도 제목이 다른 새 메일은 따로 남는다.
 * 저장하는 것은 받는 사람·제목·내용·보내는 계정뿐이다.
 */
export function mailCardDrafts(actions: readonly MailAction[]) {
  const target = mailTarget;
  return actions
    .filter((a, i) => !actions.slice(i + 1).some((later) => target(later) === target(a)))
    .map((a) => ({
      id: a.id,
      kind: 'gmail' as const,
      to: a.to,
      subject: a.subject,
      body: a.body,
      ...(a.threadId ? { threadId: a.threadId } : {}),
      cat: 'chat' as const,
      ...(a.mail?.from || a.mail?.warn ? { mail: { ...(a.mail.from ? { from: a.mail.from } : {}), ...(a.mail.warn ? { warn: a.mail.warn } : {}) } } : {}),
    }));
}
