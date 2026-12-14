// 단계적 위임(백그라운드): 사장님이 맡긴 일 종류의 결재함 초안을 유예 뒤 휴대폰 카톡 답장으로 대신 보낸다.
// 고를 규칙은 delegation.ts(순수). 'dorothy.chat'·'dorothy.followups'는 직접 고치지 않는다 — 보낸 것은 신뢰 기록(auto)에
// 적고(앱이 그걸 보고 카드를 '보냄'으로 닫는다), 회신 대기 정리는 받은 함(incoming)으로 넘긴다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { logActivity } from './activityLog';
import { DELEGABLE, GATE_DAYS, manilaDay, parseDelegation, pickAutoSends, type Delegation, type DelegateMode } from './delegation';
import { logError } from './errorLog';
import { peekIncoming, pushIncoming, pushIncomingChat } from './incoming';
import { rulesFrom } from './rules';
import { unsureMarks } from './sendUnsure';
import { trustStats, type DraftCat } from './trust';
import { readTrustLog, recordAutoSent } from './trustLog';
import type { ChatTurn, Followup, Memory } from './types';

export const DELEGATION_KEY = 'dorothy.delegation';

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v.filter(Boolean) as T[]) : []);

export async function readDelegation(): Promise<Delegation> {
  return parseDelegation(await readJson<unknown>(DELEGATION_KEY, {}));
}

export async function setDelegationMode(cat: DraftCat, mode: DelegateMode): Promise<Delegation> {
  if (!DELEGABLE.includes(cat)) return readDelegation();
  const next = { ...(await readDelegation()), [cat]: mode };
  await AsyncStorage.setItem(DELEGATION_KEY, JSON.stringify(next));
  return parseDelegation(next);
}

/** 한 번 실행: 지금 나갈 초안을 대신 보낸다. 보낸 수를 돌려준다. */
export async function runDelegation(opts: { now?: number } = {}): Promise<number> {
  const now = opts.now ?? Date.now();
  const modes = await readDelegation();
  if (!Object.values(modes).includes('auto')) return 0;

  const [stored, incoming, log, memories, followups] = await Promise.all([
    readJson<unknown>('dorothy.chat', []).then((v) => list<ChatTurn>(v)),
    peekIncoming<ChatTurn>('chat').then((b) => b.items).catch(() => [] as ChatTurn[]),
    readTrustLog(),
    readJson<unknown>('dorothy.memories', []).then((v) => list<Memory>(v)),
    readJson<unknown>('dorothy.followups', []).then((v) => list<Followup>(v)),
  ]);
  const ids = new Set(stored.map((t) => t.id));
  const chat = [...stored, ...incoming.filter((t) => t && !ids.has(t.id))];
  const today = manilaDay(now);
  // 사장님이 [보내기]를 눌렀는데 나갔는지 모르는 채 멈춘 초안(사무실 PC 줄 응답 끊김 등)은 대신 보내지 않는다 — 같은 글이 두 번 나간다.
  // 그 표시를 못 읽으면 이번에는 아무것도 대신 보내지 않는다.
  let unsure: Set<string>;
  try {
    unsure = new Set(await unsureMarks.ids());
  } catch (e) {
    logError('delegation.unsure', e);
    return 0;
  }
  const picks = pickAutoSends(chat, {
    modes,
    stats: trustStats(log, now, GATE_DAYS),
    rules: rulesFrom(memories),
    now,
    decided: new Set(log.map((e) => e.key)),
    sentToday: log.filter((e) => e.outcome === 'auto' && manilaDay(e.at) === today).length,
    unsure,
  });
  if (!picks.length) return 0;

  /* eslint-disable @typescript-eslint/no-require-imports */
  const inbox: typeof import('./inbox') = require('./inbox');
  const send: typeof import('./sendCheck') = require('./sendCheck');
  const otp: typeof import('./otp') = require('./otp');
  const never: typeof import('./neverShare') = require('./neverShare');
  const waiting: typeof import('./waiting') = require('./waiting');
  const waitingTask: typeof import('./waitingTask') = require('./waitingTask');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const neverShare = await never.getNeverShare().catch(() => [] as string[]);
  const sms = await inbox.getSms(now - 30 * 60_000, 50).catch(() => [] as { body?: string; type?: string }[]);
  const smsBodies = sms.filter((x) => x.type !== 'sent').map((x) => x.body ?? '');

  const sent: { room: string; text: string }[] = [];
  const done: Followup[] = [];
  for (const p of picks) {
    const { room, text } = p.draft;
    // 보내기 직전 검사(확인 카드와 같은 것). 걸리면 대신 보내지 않고 사장님 결재로 남긴다.
    if (send.unackedRed(send.checkOutgoing(text, { recipient: room, neverShare }), []).length) continue;
    if (otp.otpVerdict(text, smsBodies)) continue;
    try {
      const r = await inbox.replyToRoom(room, text);
      if (!r.ok) continue; // 알림이 사라져 답장할 수 없음 → 사장님이 결재함에서
      await recordAutoSent(p.key, p.cat, text);
      sent.push({ room: r.room ?? room, text });
      logActivity({ kind: 'sent', what: `🤖 대신 보냄: ${text}`, to: r.room ?? room, turnId: p.turnId }).catch(() => {});
      waitingTask.recordDorothySend({ kind: 'kakao', to: room, text }).catch(() => {});
      // 그 회신 대기를 끝냄으로(앱이 받은 함에서 합친다).
      const open = followups.filter((f) => !f.done && f.direction !== 'awaiting');
      const own = open.find((f) => f.id === p.draft.followupId);
      const finish = own ? [own] : p.draft.followupId && p.draft.who ? open.filter((f) => f.id.startsWith('wr-') && waiting.sameName(f.who, p.draft.who!)) : [];
      for (const f of finish) if (!done.some((x) => x.id === f.id)) done.push({ ...f, done: true });
    } catch (e) {
      logError('delegation.send', e);
    }
  }
  if (!sent.length) return 0;
  if (done.length) await pushIncoming('followups', done).catch(() => {});
  const lines = sent.map((s) => `- ${s.room}: "${s.text.length > 60 ? `${s.text.slice(0, 60)}…` : s.text}"`);
  await pushIncomingChat({
    id: `auto-${now}`,
    role: 'assistant',
    createdAt: new Date(now).toISOString(),
    text: `🤖 맡기신 일이라 대신 보냈어요 (${sent.length}건)\n${lines.join('\n')}\n\n잘못 보낸 게 있으면 말씀해 주세요. 맡기기는 [신뢰 계기판](dorothy:/trust)에서 끌 수 있어요.`,
  }).catch(() => {});
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const notifications: typeof import('./notifications') = require('./notifications');
    await notifications.notifyNow('todo', {
      title: `🤖 도로시가 대신 보냈어요 ${sent.length}건`,
      body: sent.map((s) => s.room).join(' · '),
      url: `/chat?turn=auto-${now}`,
    });
  } catch {
    // 알림 실패는 넘어간다(대화 글은 남음)
  }
  return sent.length;
}
