/**
 * 사무실 PC 카톡 새 메시지 (2026-12-05).
 *
 * 요청 - "카톡 어제 저녁에 들어왔던건데 왜 오늘 아침에 브리핑이 안되었던거야" / "컴퓨터는 항시 켜져있는데":
 * PC 카톡을 쓰는 동안에는 휴대폰에 카톡 알림이 안 와서, 휴대폰 알림만 읽는 도로시가 고객 문의를 놓쳤다.
 * 그래서 사무실 PC 발송 도우미가 3분마다 PC 카톡 채팅 목록을 읽어 회사 서버에 올리고
 * (backend/api/dorothy_kakao_inbox.php), 도로시는 그걸 아침 브리핑과 챙김에 휴대폰 알림과 함께 넣는다.
 *
 * 방을 열지 않고 목록만 읽은 것이라 미리보기는 첫 줄(긴 메시지는 앞부분)만 있다.
 *
 * 2026-12-07 #197 - "답장이 필요한 건 회신 대기에 자동으로, 답장하면 저절로 빠지게 / 바이버가 멈추면 알려줘":
 *  - 바이버 방은 서버에 '[바이버] 방이름'으로 온다 → 앱 이름 '바이버(사무실 PC)'·앞머리 뗀 방 이름으로.
 *  - handled = 도우미가 목록에서 본 '사장님이 그 방에 답장함'(방 이름·시각만). 회신 대기 판단과 저절로 빠지기에 쓴다.
 *  - inbox_ok_at_viber = 도우미가 바이버 목록을 마지막으로 잘 읽은 시각 → 낮에 2시간 넘게 멈추면 알림(viberStall).
 * 순수 함수(manilaToMs·toMessages·isQuestion·formatOfficeInbox·officeReplied·officeHandledIds·viberStall)는
 * tests/officeInbox.test.ts.
 */
import type { InboxMessage } from './inbox';
import type { Followup } from './types';
import { sameName } from './waiting';

export type OfficeInboxItem = {
  room: string;
  preview: string;
  time_label: string;
  unread: number;
  seen_at: string;
  /** 2026-12-15 'phone' = 폰 카톡 알림에서 온 것(방 이름·글이 정확함). 없으면 사무실 PC 목록(글자 인식). */
  source?: string;
  sender?: string;
};
/** 사장님이 그 방에 답장함(대화 내용 없음). room 은 서버 그대로('[바이버] …' 포함). */
export type OfficeHandled = { room: string; seen_at: string };
export type OfficeAgentState = {
  online: boolean;
  seen: string;
  inbox_seen_at: string;
  inbox_check: boolean;
  /** 도우미가 카톡·바이버 목록을 마지막으로 잘 읽은 시각(서버 시각, 예전 서버면 ''). */
  inbox_ok_at_kakao?: string;
  inbox_ok_at_viber?: string;
  /** 서버 지금 시각(ok_at 과 같은 시간대). */
  now?: string;
};
/**
 * 2026-12-15 송장방 박스 정리: 도우미가 방 사진의 라벨 글자를 읽어 주면 같은 응답의 photos[] 로 온다(없으면 빈 목록 — 예전 서버).
 * 칸 설명은 SONGJANG 데이터 흐름(PR 설명) 참고. 시각은 items 와 같은 서버 시각(마닐라).
 */
export type OfficePhotoText = {
  room: string;
  seen_at: string;
  sent_at?: string;
  id?: string;
  sender?: string;
  ocr_text: string;
  tracking_nos?: string[];
  label_code?: string;
  supplier?: string;
  supplier_phone?: string;
};
export type OfficeInbox = { items: OfficeInboxItem[]; handled?: OfficeHandled[]; photos?: OfficePhotoText[]; agent: OfficeAgentState };

export const OFFICE_APP = '카카오톡(사무실 PC)';
export const OFFICE_VIBER_APP = '바이버(사무실 PC)';
const VIBER_PREFIX = /^\s*\[바이버\]\s*/;

/** 서버 방 이름 → (앱 이름, 방 이름). '[바이버] 방' 이면 바이버. */
export function officeSource(room: string): { app: string; room: string; viber: boolean } {
  const raw = String(room ?? '');
  if (VIBER_PREFIX.test(raw)) return { app: OFFICE_VIBER_APP, room: raw.replace(VIBER_PREFIX, '').trim(), viber: true };
  return { app: OFFICE_APP, room: raw.trim(), viber: false };
}

/** 서버 시각 'YYYY-MM-DD HH:MM:SS'(마닐라) → ms. 모양이 이상하면 NaN. */
export function manilaToMs(s: string): number {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec((s ?? '').trim());
  return m ? Date.parse(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+08:00`) : NaN;
}

// ───────────── #271 글자 인식(OCR)으로 깨진 미리보기 ─────────────
// 사무실 PC 도우미는 카톡 채팅 목록을 '글자 인식'으로 읽는다(설정 find_mode=ocr). 그래서 "안녕6kÅtl으",
// "했는:및 언제품" 처럼 일부가 엉뚱한 글자로 읽히는 줄이 생긴다(인코딩 문제가 아님). 원문을 고칠 수는 없으니
// 깨져 보이는 줄에 표시를 달아, 화면과 도로시가 그 글을 그대로 믿지 않게 한다.

/** 깨진 줄 앞에 붙는 표시. */
export const OCR_TAG = '[PC 글자 인식·일부 틀릴 수 있음] ';
/** 원문 칸 아래 안내. */
export const OCR_NOTE = '사무실 PC 화면을 글자 인식으로 읽은 글이라 일부 글자가 틀릴 수 있어요. 정확한 원문은 카톡에서 확인해 주세요.';

/**
 * 한글 문장인데 글자 인식이 틀린 흔적이 있으면 true.
 *  - 한글 문장 안의 라틴 확장 글자(Å, é, ø …)나 깨진 글자 기호(�)
 *  - 한글 사이에 낀 엉뚱한 기호(했는:및, 가|나)
 *  - 한글 바로 뒤에 숫자+영어 소문자가 섞인 덩어리(안녕6kt) — '20kg', 'KF드라이'처럼 흔한 모양은 제외
 */
export function looksGarbled(text: string): boolean {
  const s = String(text ?? '');
  if (s.includes('\uFFFD')) return true;
  if (!/[가-힣]/.test(s)) return false;
  if (/[\u00C0-\u024F]/.test(s)) return true;
  if (/[가-힣][:;|\\{}^`~][가-힣]/.test(s)) return true;
  if (/[가-힣]\d[a-z]{2,}(?!\w)/.test(s) && !/[가-힣]\d(kg|cm|mm|cbm|pcs|ea|box)\b/i.test(s)) return true;
  return false;
}

/** 깨져 보이면 표시를 단다(이미 달려 있으면 그대로). */
export function markGarbled(text: string): string {
  const s = String(text ?? '');
  return !s.startsWith(OCR_TAG) && looksGarbled(s) ? OCR_TAG + s : s;
}

/** 휴대폰 알림과 같은 모양으로(챙김·할 일 감지가 그대로 쓰게). 글자 인식이 깨진 줄은 표시를 단다(#271). */
export function toMessages(items: OfficeInboxItem[]): InboxMessage[] {
  return items
    .map((it) => {
      const src = officeSource(it.room);
      if (it.source === 'phone') return { time: manilaToMs(it.seen_at), app: '카카오톡', conversation: src.room, sender: it.sender || src.room, text: it.preview || '(미리보기 없음)' };
      return { time: manilaToMs(it.seen_at), app: src.app, conversation: src.room, sender: src.room, text: it.preview ? markGarbled(it.preview) : '(미리보기 없음)' };
    })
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
    const label = officeSource(room).viber ? '바이버' : '카톡';
    return `- ${q ? '❓ ' : ''}[${room}] ${when}${last.time_label ? ` (${label} ${last.time_label})` : ''}: ${last.preview ? (last.source === 'phone' ? last.preview : markGarbled(last.preview)) : '(미리보기 없음)'}${unread}${extra}`;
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

/** 이 폰이 카톡 알림을 직접 읽으면 서버의 폰 알림 줄은 뺀다(같은 글이 두 번 잡히지 않게). 컴퓨터용 도로시는 그대로 쓴다. */
export function forThisDevice(items: OfficeInboxItem[], readsNotifications: boolean): OfficeInboxItem[] {
  return readsNotifications ? items.filter((x) => x.source !== 'phone') : items;
}

/** 회사 서버에서 최근 N시간 것. 회사 연결이 없거나 서버에 아직 없으면 null. */
export async function fetchOfficeInbox(hours = 24): Promise<OfficeInbox | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const company: typeof import('./company') = require('./company');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const inbox: typeof import('./inbox') = require('./inbox');
  if (!company.companyConfigured() && !(await company.loadCompanyConfig().catch(() => false))) return null;
  try {
    const r = await company.companyCall<{ items?: OfficeInboxItem[]; handled?: OfficeHandled[]; photos?: OfficePhotoText[]; agent?: OfficeAgentState }>('dorothy_kakao_inbox.php', {
      params: { hours: String(hours), phone: '1' },
      timeoutMs: 15000,
    });
    if (!r.ok || !Array.isArray(r.items)) return null;
    return {
      items: forThisDevice(r.items.filter((x) => x && typeof x.room === 'string'), inbox.notificationAccessGranted()),
      handled: (Array.isArray(r.handled) ? r.handled : []).filter((x) => x && typeof x.room === 'string' && typeof x.seen_at === 'string'),
      photos: (Array.isArray(r.photos) ? r.photos : []).filter((x) => x && typeof x.room === 'string' && typeof x.seen_at === 'string' && typeof x.ocr_text === 'string'),
      agent: {
        online: !!r.agent?.online,
        seen: r.agent?.seen ?? '',
        inbox_seen_at: r.agent?.inbox_seen_at ?? '',
        inbox_check: r.agent?.inbox_check !== false,
        inbox_ok_at_kakao: r.agent?.inbox_ok_at_kakao ?? '',
        inbox_ok_at_viber: r.agent?.inbox_ok_at_viber ?? '',
        now: r.agent?.now ?? '',
      },
    };
  } catch {
    return null;
  }
}

// ───────────── #197 회신 대기 ↔ 사무실 PC 답장 ─────────────
/** 카톡 쪽 답장 표시가 맞는 앱(사무실 PC 카톡·휴대폰 카톡 — 같은 카톡 계정). */
const KAKAO_APPS = new Set([OFFICE_APP, '카카오톡']);

/** since 뒤에 사장님이 사무실 PC 에서 이 방에 답장했는지(앱이 같은 쪽 — 카톡은 카톡, 바이버는 바이버). */
export function officeReplied(handled: OfficeHandled[] | undefined, room: string, app: string, since: number): boolean {
  const viber = app === OFFICE_VIBER_APP;
  if (!viber && !KAKAO_APPS.has(app)) return false;
  return (handled ?? []).some((h) => {
    const src = officeSource(h.room);
    return src.viber === viber && manilaToMs(h.seen_at) > since && sameName(src.room, room);
  });
}

/** 사무실 PC 답장으로 빠질 수 있는 회신 대기인지(열린 '해 줄 것' 중 카톡·바이버 방에서 온 것). */
export function isOfficeTracked(f: Followup): boolean {
  if (!f || f.done || f.direction === 'awaiting' || /전화|부재중|콜백/.test(String(f.what ?? ''))) return false;
  return f.source === OFFICE_VIBER_APP || KAKAO_APPS.has(String(f.source ?? ''));
}

/** 회신 대기(해 줄 것) 중 사무실 PC 에서 답장한 것으로 보이는 id. */
export function officeHandledIds(open: Followup[], handled: OfficeHandled[] | undefined): string[] {
  if (!handled?.length) return [];
  return open
    .filter(isOfficeTracked)
    .filter((f) => {
      const since = Date.parse(f.createdAt);
      return Number.isFinite(since) && officeReplied(handled, (f.via?.kind === 'kakao' && f.via.to) || f.who, String(f.source), since);
    })
    .map((f) => f.id);
}

/** 같은 카톡 방이 휴대폰 알림에도 있으면 사무실 PC 쪽(미리보기 첫 줄뿐) 방은 뺀다. */
export function dropOfficeDupes<T extends { app: string; room: string }>(rooms: T[]): T[] {
  return rooms.filter((r) => r.app !== OFFICE_APP || !rooms.some((o) => o.app === '카카오톡' && sameName(o.room, r.room)));
}

// ───────────── #197 바이버 멈춤 알림 ─────────────
export const VIBER_STALL_MS = 2 * 3_600_000;
export const VIBER_STALL_KEY = 'dorothy.officeInbox.viberStallAlerted';

export type StallDecision = { alert: false } | { alert: true; okAt: string; reason: string };

/**
 * 바이버 목록 읽기가 멈췄다고 알릴지. 낮(마닐라 8–21시)에만, 마지막으로 잘 읽은 지 2시간 넘었고,
 * 이 멈춤(같은 ok_at)을 아직 안 알렸을 때. 도우미가 아직 신호를 안 보내는 옛 버전이면(ok_at 없음) 조용히.
 */
export function viberStall(agent: OfficeAgentState, nowMs: number, lastAlertedOkAt: string | null): StallDecision {
  const okAt = String(agent.inbox_ok_at_viber ?? '');
  if (!agent.inbox_check || !okAt) return { alert: false };
  const hour = new Date(nowMs + 8 * 3_600_000).getUTCHours();
  if (hour < 8 || hour >= 21) return { alert: false };
  const serverNow = manilaToMs(String(agent.now ?? ''));
  const okMs = manilaToMs(okAt);
  if (!Number.isFinite(okMs)) return { alert: false };
  const age = (Number.isFinite(serverNow) ? serverNow : nowMs) - okMs;
  if (age <= VIBER_STALL_MS || lastAlertedOkAt === okAt) return { alert: false };
  const hours = Math.floor(age / 3_600_000);
  const why = !agent.online
    ? `사무실 PC 도우미 연결이 끊겼어요${agent.seen ? `(마지막 연결 ${agent.seen.slice(5, 16)})` : ''}`
    : '바이버 창이 닫혀 있거나 채팅 목록을 못 읽고 있어요';
  return { alert: true, okAt, reason: `${why} — 마지막 갱신 ${okAt.slice(5, 16)}(${hours}시간 전)` };
}
