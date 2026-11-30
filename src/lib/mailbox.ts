/**
 * 두 번째 메일함(네이버·회사 메일) 읽기 (wave4 PB · P11). 회사 서버(backend/api/dorothy_mail.php)가 IMAP 으로
 * 읽기만 한다. 앱 비밀번호는 연결할 때 서버로 한 번 보내 서버에만 저장되고, 이 폰에는 남기지 않는다.
 * 보내기는 지금처럼 Gmail 만(확인 카드 뒤).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { companyCall } from './company';

const FILE = 'dorothy_mail.php';
/** 연결돼 있는지만 이 폰에 적어 둔다(도구를 보일지 정하려고). 비밀번호는 아님. */
export const MAILBOX_ON_KEY = 'dorothy.mailbox.on';

export type MailboxStatus = { configured: boolean; host: string | null; user: string | null; label: string | null; last_ok_at: string | null };
export type MailItem = { uid: number; from: string; subject: string; date: string; unread: boolean };

export async function mailboxOn(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(MAILBOX_ON_KEY)) === '1';
  } catch {
    return false;
  }
}

async function remember(on: boolean) {
  await AsyncStorage.setItem(MAILBOX_ON_KEY, on ? '1' : '0').catch(() => {});
}

export async function mailboxStatus(): Promise<MailboxStatus> {
  const r = await companyCall<MailboxStatus>(FILE, { params: { action: 'status' } });
  if (!r.ok) throw new Error(r.message || '메일함 상태를 못 읽었어요.');
  await remember(!!r.configured);
  return { configured: !!r.configured, host: r.host ?? null, user: r.user ?? null, label: r.label ?? null, last_ok_at: r.last_ok_at ?? null };
}

/** 네이버면 서버 주소를 채워 준다(사장님이 주소를 몰라도 되게). */
export function imapHostFor(email: string, typed = ''): string {
  const t = typed.trim().toLowerCase();
  if (t) return t;
  const dom = email.trim().toLowerCase().split('@')[1] ?? '';
  if (dom === 'naver.com') return 'imap.naver.com';
  if (dom === 'daum.net' || dom === 'hanmail.net') return 'imap.daum.net';
  if (dom === 'gmail.com') return 'imap.gmail.com';
  return '';
}

export async function mailboxConnect(input: { host: string; user: string; pass: string; label?: string }): Promise<{ ok: boolean; message: string }> {
  const r = await companyCall<{ user?: string; recent_7d?: number }>(FILE, { body: { action: 'connect', ...input }, timeoutMs: 45000 });
  if (!r.ok) return { ok: false, message: r.message || '연결하지 못했어요.' };
  await remember(true);
  return { ok: true, message: `연결했어요 (${r.user ?? ''}) — 최근 7일 메일 ${r.recent_7d ?? 0}통 보임` };
}

export async function mailboxDisconnect(): Promise<boolean> {
  const r = await companyCall(FILE, { body: { action: 'disconnect' } });
  if (r.ok) await remember(false);
  return !!r.ok;
}

/** 순수: 목록 → 도구 답 글. */
export function formatMailList(label: string, items: MailItem[], since: string): string {
  if (!items.length) return `${label} 받은편지함: ${since} 이후 맞는 메일이 없어요.`;
  return (
    `${label} 받은편지함 (${since} 이후, 최신순 ${items.length}통 — 보낸 사람·제목만, 본문은 mail_read):\n` +
    items.map((m) => `- [uid ${m.uid}] ${m.unread ? '🔵 ' : ''}${m.date.replace(/\s*\(.*\)$/, '').slice(0, 31)} · ${m.from} · ${m.subject || '(제목 없음)'}`).join('\n')
  );
}

export async function mailSearch(opts: { q?: string; since?: string; unread?: boolean; limit?: number }): Promise<string> {
  const p: Record<string, string> = { action: 'search' };
  if (opts.q?.trim()) p.q = opts.q.trim();
  if (opts.since && /^\d{4}-\d{2}-\d{2}$/.test(opts.since)) p.since = opts.since;
  if (opts.unread) p.unread = '1';
  p.limit = String(Math.min(Math.max(opts.limit ?? 10, 1), 20));
  const r = await companyCall<{ items?: MailItem[]; label?: string; since?: string }>(FILE, { params: p, timeoutMs: 60000 });
  if (!r.ok) {
    if (r.error === 'not_configured') await remember(false);
    return `메일함을 읽지 못했어요: ${r.message || r.error || '알 수 없는 오류'}`;
  }
  return formatMailList(r.label || '두 번째 메일함', r.items ?? [], r.since || '');
}

export async function mailRead(uid: number): Promise<string> {
  const r = await companyCall<{ from?: string; to?: string; subject?: string; date?: string; text?: string; attachments?: string[]; truncated?: boolean; label?: string }>(FILE, {
    params: { action: 'read', uid: String(uid) },
    timeoutMs: 60000,
  });
  if (!r.ok) return `메일을 읽지 못했어요: ${r.message || r.error || '알 수 없는 오류'}`;
  return [
    `메일함: ${r.label ?? ''} · uid ${uid}`,
    `보낸 사람: ${r.from ?? ''}`,
    `받는 사람: ${r.to ?? ''}`,
    `날짜: ${r.date ?? ''}`,
    `제목: ${r.subject ?? ''}`,
    r.attachments?.length ? `첨부(이름만): ${r.attachments.join(', ')}` : '',
    '',
    (r.text ?? '').trim() || '(본문 글자 없음)',
    r.truncated ? '\n(메일이 커서 앞부분만 읽었어요)' : '',
  ]
    .filter((x) => x !== '')
    .join('\n');
}
