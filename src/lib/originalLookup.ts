/**
 * 2026-12-10 #229 - 답장 초안 위에 보여 줄 '상대 원문'을 찾는다(결재함 카드·대화의 보내기 확인 카드).
 * 카톡: 이 폰 알림 기록(없으면 사무실 PC 카톡 목록)에서 그 방 최근 메시지 3줄.
 * 메일: 받는 사람이 보낸 최근 메일(같은 스레드가 있으면 그것)의 제목·미리보기.
 * 읽기만 한다(보내는 일 없음). 못 찾거나 실패하면 '' — 화면은 '원문 없음'.
 */
import type { InboxMessage } from './inbox';
import type { MailSummary } from './google';
import { quoteOf, sameName } from './waiting';

const SEP = '|~|';
const realId = (id: string) => {
  const i = String(id ?? '').indexOf(SEP);
  return i === -1 ? String(id ?? '') : id.slice(i + SEP.length);
};

/** 메일 주소만(이름 <a@b.com> → a@b.com). */
export function bareEmail(s: string): string {
  const m = String(s ?? '').match(/[^\s<>"',;]+@[^\s<>"',;]+/);
  return m ? m[0].toLowerCase() : '';
}

/** 그 방 최근 상대 메시지 → 원문 줄(오래된 것부터 3줄). 없으면 ''. */
export function roomQuote(msgs: InboxMessage[], room: string): string {
  const mine = (Array.isArray(msgs) ? msgs : [])
    .filter((m) => m && sameName(m.conversation || m.sender, room))
    .sort((a, b) => a.time - b.time);
  if (!mine.length) return '';
  const group = new Set(mine.map((m) => m.sender).filter(Boolean)).size > 1;
  return quoteOf(mine.slice(-3), group);
}

/** 받은 메일 목록 → 원문 한 덩어리. 같은 스레드가 있으면 그 메일, 없으면 가장 최근 것. */
export function mailQuote(mails: MailSummary[], threadId?: string): string {
  const list = (Array.isArray(mails) ? mails : []).filter(Boolean);
  if (!list.length) return '';
  const want = threadId ? realId(threadId) : '';
  const pick = (want && list.find((m) => realId(m.threadId) === want)) || list[0];
  const body = [pick.subject, pick.snippet].map((x) => String(x ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' — ');
  return body.length > 480 ? `${body.slice(0, 479)}…` : body;
}

export type OriginalTarget = { kind: 'kakao' | 'kakaoPc' | 'gmail'; room?: string; to?: string; threadId?: string };

/** 원문 찾기(비동기). 실패해도 throw 하지 않고 ''. */
export async function findOriginal(t: OriginalTarget): Promise<string> {
  try {
    if (t.kind === 'gmail') {
      const addr = bareEmail(t.to ?? '');
      if (!addr) return '';
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const google: typeof import('./google') = require('./google');
      const mails = await google.searchMail(`from:${addr} newer_than:60d`, 10);
      return mailQuote(mails, t.threadId);
    }
    const room = String(t.room ?? '').trim();
    if (!room) return '';
    const since = Date.now() - 7 * 86_400_000;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const inbox: typeof import('./inbox') = require('./inbox');
    if (inbox.notificationAccessGranted()) {
      const q = roomQuote(await inbox.getMessages(since, 800).catch(() => []), room);
      if (q) return q;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const office: typeof import('./officeInbox') = require('./officeInbox');
    const box = await office.fetchOfficeInbox(72).catch(() => null);
    return box ? roomQuote(office.toMessages(box.items), room) : '';
  } catch {
    return '';
  }
}
