import * as contacts from './contacts';
import type { Followup } from './types';
import {
  callLogGranted,
  getCalls,
  getSeenRooms,
  getSentReplies,
  getSms,
  notificationAccessGranted,
  replyWatchGranted,
  smsGranted,
  type CallEntry,
  type SeenRoom,
  type SentReply,
  type SmsEntry,
} from './inbox';

/**
 * Auto-clears "회신 대기" items that the owner has already handled, from signals the phone can see:
 *  - messenger replies: the accessibility watcher records when the owner sends a KakaoTalk/messenger
 *    message (room-title hints only), so a follow-up whose person matches a reply sent AFTER it was
 *    registered is treated as answered. When the title strip gave no usable name, the room the owner
 *    had opened just before (the messenger cleared that room's notification) stands in for it.
 *  - sent SMS: a text the owner sent to the person's number (or a contact with that name).
 *  - phone call-backs: an outgoing call to the person after the follow-up was registered answers a
 *    "부재중 전화 → 전화 회신" item.
 * Matching is conservative (clear only on a real name/number match) so a still-open reply is never
 * dropped by mistake. Opening a room alone never clears anything.
 */

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const digits = (s: string) => s.replace(/\D/g, '');
/** A send this soon after the owner opened a room is taken to be in that room. */
const SEEN_WINDOW_MS = 3 * 60 * 1000;

/** A follow-up that is about calling someone back, not messaging them. */
function isCallback(f: Followup): boolean {
  const s = `${f.source ?? ''} ${f.what}`;
  return /전화|부재중|콜백|call/i.test(s);
}

function nameMatches(who: string, hint: string): boolean {
  const a = norm(who);
  const b = norm(hint);
  if (a.length < 2 || b.length < 2) return false;
  return a.includes(b) || b.includes(a);
}

/** True when `number` is the person's number written in `who` (last 9 digits, so +63/0 prefixes match). */
function numberMatches(who: string, number: string): boolean {
  const w = digits(who);
  return w.length >= 7 && digits(number).endsWith(w.slice(-9));
}

/** The room the owner opened most recently before `time` (within SEEN_WINDOW_MS) in the same app. */
function roomOpenedBefore(time: number, app: string, seen: SeenRoom[]): SeenRoom | undefined {
  let best: SeenRoom | undefined;
  for (const s of seen) {
    if (s.app !== app || s.time > time || time - s.time > SEEN_WINDOW_MS) continue;
    if (!best || s.time > best.time) best = s;
  }
  return best;
}

/**
 * True when a messenger reply sent after `since` plausibly answers this person: its room hints name
 * them, or (hints naming nobody we wait on) the room opened just before the send was theirs.
 * `others` are the other people with open follow-ups, so a send whose hints name one of them is theirs.
 */
export function replyAnswers(who: string, since: number, replies: SentReply[], seen: SeenRoom[] = [], others: string[] = []): boolean {
  return replies.some((r) => {
    if (r.time < since) return false;
    const hints = r.hints ?? [];
    if (hints.some((h) => nameMatches(who, h))) return true;
    if (others.some((o) => hints.some((h) => nameMatches(o, h)))) return false;
    const opened = roomOpenedBefore(r.time, r.app, seen);
    return !!opened && opened.time >= since && nameMatches(who, opened.room);
  });
}

/** True when an outgoing call after `since` reaches this person (by name or number). */
export function callAnswers(who: string, since: number, calls: CallEntry[]): boolean {
  return calls.some((c) => {
    if (c.type !== 'outgoing' || c.time < since) return false;
    if (numberMatches(who, c.number)) return true;
    return !!c.name && nameMatches(who, c.name);
  });
}

/** True when an SMS the owner sent after `since` went to this person (by number, or a contact's name). */
export function smsAnswers(who: string, since: number, sms: SmsEntry[], nameOf: (number: string) => string | null = contacts.nameFor): boolean {
  return sms.some((s) => {
    if (s.type !== 'sent' || s.time < since) return false;
    if (numberMatches(who, s.address)) return true;
    const name = nameOf(s.address);
    return !!name && nameMatches(who, name);
  });
}

export type Cleared = { id: string; who: string; reason: 'kakao' | 'call' | 'sms' | 'office' };

/**
 * Finds the open follow-ups that signals say are already handled. Pure: it does not change anything —
 * the caller completes the returned ids. `windowMs` bounds how far back signals are read.
 */
export async function findHandledFollowups(all: Followup[], windowMs = 14 * 24 * 60 * 60 * 1000): Promise<Cleared[]> {
  // '받을 것'(상대가 줄 것)은 사장님이 보낸 걸로 정리되지 않는다 — 상대가 답해야 빠진다(waitingTask.findAnsweredAwaiting).
  const open = all.filter((f) => f.direction !== 'awaiting');
  if (open.length === 0) return [];
  // 2026-12-07 #197 - 사무실 PC 카톡·바이버에서 답장한 방(도우미가 목록에서 봄)은 휴대폰 신호 없이도 빠진다.
  const office = await findOfficeHandled(open);
  const rest = open.filter((f) => !office.some((c) => c.id === f.id));
  const phone = await findPhoneHandled(rest, windowMs);
  return [...office, ...phone];
}

/** 사무실 PC 에서 답장한 회신 대기(카톡·바이버 방에서 온 것). 회사 연결이 없으면 빈 목록. */
export async function findOfficeHandled(open: Followup[]): Promise<Cleared[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const officeInbox: typeof import('./officeInbox') = require('./officeInbox');
  if (!open.some((f) => officeInbox.isOfficeTracked(f))) return [];
  const data = await officeInbox.fetchOfficeInbox(72).catch(() => null);
  const ids = new Set(officeInbox.officeHandledIds(open, data?.handled));
  return open.filter((f) => ids.has(f.id)).map((f) => ({ id: f.id, who: f.who, reason: 'office' as const }));
}

async function findPhoneHandled(open: Followup[], windowMs: number): Promise<Cleared[]> {
  if (open.length === 0) return [];
  const startOf = (f: Followup, floor: number) => (f.createdAt ? Date.parse(f.createdAt) || floor : floor);
  // Read signals only from the oldest open follow-up on (and never more than windowMs back).
  const floor = Date.now() - windowMs;
  const since = Math.max(floor, Math.min(...open.map((f) => startOf(f, floor))));
  const watch = replyWatchGranted();
  const [replies, seen, calls, sms] = await Promise.all([
    watch ? getSentReplies(since, 300).catch(() => []) : Promise.resolve<SentReply[]>([]),
    watch && notificationAccessGranted() ? getSeenRooms(since, 400) : Promise.resolve<SeenRoom[]>([]),
    (await callLogGranted().catch(() => false)) ? getCalls(since, 500).catch(() => []) : Promise.resolve<CallEntry[]>([]),
    (await smsGranted().catch(() => false))
      ? getSms(since, 500).then((list) => list.filter((s) => s.type === 'sent')).catch(() => [])
      : Promise.resolve<SmsEntry[]>([]),
  ]);
  if (replies.length === 0 && calls.length === 0 && sms.length === 0) return [];
  // Sent SMS carry only a number; load contacts so a follow-up named "김 대표" can match it.
  if (sms.length) await contacts.loadContacts().catch(() => []);

  const out: Cleared[] = [];
  for (const f of open) {
    const start = startOf(f, floor);
    if (isCallback(f)) {
      if (callAnswers(f.who, start, calls)) out.push({ id: f.id, who: f.who, reason: 'call' });
      continue;
    }
    const others = open.filter((o) => o.id !== f.id && !nameMatches(o.who, f.who)).map((o) => o.who);
    if (replyAnswers(f.who, start, replies, seen, others)) out.push({ id: f.id, who: f.who, reason: 'kakao' });
    else if (smsAnswers(f.who, start, sms)) out.push({ id: f.id, who: f.who, reason: 'sms' });
  }
  return out;
}
