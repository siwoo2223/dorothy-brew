/**
 * 사무실 PC 카톡 새 메시지 (2026-12-05).
 *
 * 요청 - "카톡 어제 저녁에 들어왔던건데 왜 오늘 아침에 브리핑이 안되었던거야" / "컴퓨터는 항시 켜져있는데":
 * PC 카톡을 쓰는 동안에는 휴대폰에 카톡 알림이 안 와서, 휴대폰 알림만 읽는 도로시가 고객 문의를 놓쳤다.
 * 그래서 사무실 PC 발송 도우미가 3분마다 PC 카톡 채팅 목록을 읽어 회사 서버에 올리고
 * (backend/api/dorothy_kakao_inbox.php), 도로시는 그걸 아침 브리핑과 챙김에 휴대폰 알림과 함께 넣는다.
 *
 * 방을 열지 않고 목록만 읽은 것이라 미리보기는 첫 줄(긴 메시지는 앞부분)만 있다.
 * 순수 함수(manilaToMs·toMessages·isQuestion·formatOfficeInbox)는 tests/officeInbox.test.ts.
 */
import type { InboxMessage } from './inbox';

export type OfficeInboxItem = { room: string; preview: string; time_label: string; unread: number; seen_at: string };
export type OfficeAgentState = { online: boolean; seen: string; inbox_seen_at: string; inbox_check: boolean };
export type OfficeInbox = { items: OfficeInboxItem[]; agent: OfficeAgentState };

export const OFFICE_APP = '카카오톡(사무실 PC)';

/** 서버 시각 'YYYY-MM-DD HH:MM:SS'(마닐라) → ms. 모양이 이상하면 NaN. */
export function manilaToMs(s: string): number {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec((s ?? '').trim());
  return m ? Date.parse(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+08:00`) : NaN;
}

/** 휴대폰 알림과 같은 모양으로(챙김·할 일 감지가 그대로 쓰게). */
export function toMessages(items: OfficeInboxItem[]): InboxMessage[] {
  return items
    .map((it) => ({ time: manilaToMs(it.seen_at), app: OFFICE_APP, conversation: it.room, sender: it.room, text: it.preview || '(미리보기 없음)' }))
    .filter((m) => Number.isFinite(m.time))
    .sort((a, b) => a.time - b.time);
}

/** 답이 필요해 보이는 말(물음표, 가능·얼마·언제·문의 등). */
export function isQuestion(text: string): boolean {
  return /[?？]\s*$|[?？]\s|가능한가|가능할까|가능해|얼마|언제|문의|되나요|있나요|할까요|어떻게|어떤|부탁/.test(text ?? '');
}

/** 고객방(KF - …)이나 1:1 처럼 보이는 방이 먼저. */
function roomRank(room: string): number {
  return /^kf\s*[-–]/i.test(room) ? 0 : /^(kf|엠플러스)/i.test(room) ? 2 : 1;
}

/**
 * 브리핑에 넣을 글. 방마다 가장 최근 줄 하나(같은 방 여러 번이면 '외 n번'), ❓는 답이 필요해 보이는 것.
 * 도우미가 오래 조용하면(30분 넘게) 그 사실도 적는다 — 빈 목록이 '아무도 안 보냄'으로 읽히지 않게.
 */
export function formatOfficeInbox(data: OfficeInbox, nowMs: number, max = 40): string {
  const byRoom = new Map<string, OfficeInboxItem[]>();
  for (const it of data.items) {
    if (!it.room) continue;
    byRoom.set(it.room, [...(byRoom.get(it.room) ?? []), it]);
  }
  const rooms = [...byRoom.entries()]
    .map(([room, list]) => {
      const sorted = [...list].sort((a, b) => manilaToMs(b.seen_at) - manilaToMs(a.seen_at));
      return { room, last: sorted[0], count: sorted.length, q: sorted.some((x) => isQuestion(x.preview)) };
    })
    .sort((a, b) => Number(b.q) - Number(a.q) || roomRank(a.room) - roomRank(b.room) || manilaToMs(b.last.seen_at) - manilaToMs(a.last.seen_at))
    .slice(0, max);
  const lines = rooms.map(({ room, last, count, q }) => {
    const when = last.seen_at.slice(5, 16);
    const extra = count > 1 ? ` (외 ${count - 1}번 더 옴)` : '';
    const unread = last.unread ? `, 안읽음 ${last.unread}` : '';
    return `- ${q ? '❓ ' : ''}[${room}] ${when}${last.time_label ? ` (카톡 ${last.time_label})` : ''}: ${last.preview || '(미리보기 없음)'}${unread}${extra}`;
  });
  const seenMs = manilaToMs(data.agent.inbox_seen_at || data.agent.seen);
  const quietMin = Number.isFinite(seenMs) ? Math.round((nowMs - seenMs) / 60000) : null;
  const note = !data.agent.inbox_check
    ? '(사무실 PC 카톡 읽기가 꺼져 있음)'
    : !data.agent.online
      ? `(⚠️ 사무실 PC 발송 도우미가 꺼져 있거나 연결이 끊김${data.agent.seen ? ` — 마지막 연결 ${data.agent.seen.slice(5, 16)}` : ''}. 그 뒤 카톡은 못 읽었을 수 있음)`
      : quietMin != null && quietMin > 30 && !lines.length
        ? `(사무실 PC 카톡 목록을 마지막으로 읽은 지 ${quietMin}분)`
        : '';
  return [lines.join('\n') || '(사무실 PC 카톡에 새로 온 것 없음)', note].filter(Boolean).join('\n');
}

/** 회사 서버에서 최근 N시간 것. 회사 연결이 없거나 서버에 아직 없으면 null. */
export async function fetchOfficeInbox(hours = 24): Promise<OfficeInbox | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const company: typeof import('./company') = require('./company');
  if (!company.companyConfigured() && !(await company.loadCompanyConfig().catch(() => false))) return null;
  try {
    const r = await company.companyCall<{ items?: OfficeInboxItem[]; agent?: OfficeAgentState }>('dorothy_kakao_inbox.php', {
      params: { hours: String(hours) },
      timeoutMs: 15000,
    });
    if (!r.ok || !Array.isArray(r.items)) return null;
    return {
      items: r.items.filter((x) => x && typeof x.room === 'string'),
      agent: { online: !!r.agent?.online, seen: r.agent?.seen ?? '', inbox_seen_at: r.agent?.inbox_seen_at ?? '', inbox_check: r.agent?.inbox_check !== false },
    };
  } catch {
    return null;
  }
}
