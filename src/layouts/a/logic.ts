/**
 * A 화면(대화가 홈)의 순수 계산: 머리줄 '확인 N'·서랍 '확인 기다리는 것' 목록, 아침 인사에 넣을 브리핑 항목과
 * 그 항목을 누르면 열 화면, 할 일 후보 말의 첫 줄, 서랍의 '지난 대화' 두 줄. 아무것도 불러오지 않는다(node 점검에서 씀).
 * 숫자는 모두 이 폰 저장소(store)에 있는 것만 센다.
 */
import type { BriefItem } from '../../lib/briefItems';
import type { AppState } from '../../lib/store';
import type { ChatTurn, TodoCandidate } from '../../lib/types';
import { mailName, sameName } from '../../lib/waiting';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const MANILA_MS = 8 * HOUR;

/** 도로시가 먼저 써 둔 초안 카드를 띄우는 시간(대화 화면 chat.tsx의 DRAFT_TTL_MS와 같은 값). */
export const DRAFT_TTL_MS = 48 * HOUR;

/** 마닐라 날짜 'YYYY-MM-DD'(마닐라는 서머타임이 없어 +8시간 고정). */
export const manilaYmdOf = (ms: number) => new Date(ms + MANILA_MS).toISOString().slice(0, 10);

/** '방금' · '25분' · '3시간' · '2일' (기다린 시간). */
export function shortWait(ms: number): string {
  if (!Number.isFinite(ms) || ms < 60_000) return '방금';
  if (ms < HOUR) return `${Math.floor(ms / 60_000)}분`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}시간`;
  return `${Math.floor(ms / DAY)}일`;
}

export type WaitTone = 'danger' | 'warn' | 'accent' | 'sub';
/** '확인 기다리는 것' 한 줄. turnId가 있으면 대화의 그 말로, 없으면 href 화면으로 간다. */
export type WaitItem = { key: string; tone: WaitTone; title: string; value?: string; turnId?: string; href?: string };

type WaitState = Pick<AppState, 'chat' | 'todoCandidates' | 'memoryQueue' | 'tasks' | 'followups'>;

const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v.filter((x) => x != null) : []);
const ms = (iso: string | undefined) => (iso ? Date.parse(iso) : NaN);

/** 후보가 어디서 왔는지에 따른 짧은 이름: '통화에서 나온 할 일 2개' / '카톡에서 온 할 일 1개' / '등록할 할 일 3개'. */
export function candidateTitle(cands: TodoCandidate[]): string {
  const n = cands.length;
  const calls = cands.filter((c) => c.source === 'call').length;
  if (calls === n) return `통화에서 나온 할 일 ${n}개`;
  if (calls === 0) return `카톡에서 온 할 일 ${n}개`;
  return `등록할 할 일 ${n}개`;
}

/** 할 일 후보 말의 첫 줄(대화에 올릴 글). */
export function candidateIntro(cands: TodoCandidate[]): string {
  const n = cands.length;
  const calls = cands.filter((c) => c.source === 'call');
  const names = (xs: TodoCandidate[], strip: RegExp) => [...new Set(xs.map((c) => String(c.room || c.who || '').replace(strip, '').trim()).filter(Boolean))];
  let head: string;
  if (calls.length === n) {
    const who = names(calls, /^통화:\s*/);
    head = who.length === 1 ? `📞 ${who[0]} 통화에서 나온 할 일 ${n}개예요.` : `📞 통화에서 나온 할 일 ${n}개예요.`;
  } else if (calls.length === 0) {
    const rooms = names(cands, /^$/);
    head = rooms.length === 1 ? `💬 '${rooms[0]}' 방에서 부탁받은 할 일 ${n}개예요.` : `💬 카톡에서 부탁받은 할 일 ${n}개예요.`;
  } else head = `📥 새로 찾은 할 일 ${n}개예요.`;
  return `${head} 맞는 것만 체크해서 넣어 주세요.`;
}

/** 아직 남은 후보가 붙은 가장 최근 말(대화에 있으면). */
export function candidateTurnId(chat: ChatTurn[] | undefined, pendingIds: Set<string>): string | null {
  const turns = list(chat);
  for (let i = turns.length - 1; i >= 0; i--) {
    const ids = turns[i].todoIds;
    if (Array.isArray(ids) && ids.some((id) => pendingIds.has(id))) return turns[i].id;
  }
  return null;
}

/**
 * 사장님 확인을 기다리는 것(서랍 맨 위 + 머리줄 '확인 N'). 한 줄 = 하나의 확인할 메시지:
 * 아직 안 보낸 답장·재촉 초안(48시간 안), 기한 지난 받을 것, 기한 지난·오늘 할 일, 등록 전 할 일 후보, 확인할 기억.
 */
export function waitingItems(s: WaitState, now = Date.now()): WaitItem[] {
  const followups = list(s.followups);
  const openAwaiting = followups.filter((f) => !f.done && f.direction === 'awaiting');
  const drafts: WaitItem[] = [];
  const nudged = new Set<string>();
  for (const turn of list(s.chat)) {
    if (turn.role !== 'assistant' || !Array.isArray(turn.drafts)) continue;
    const at = ms(turn.createdAt);
    if (!(now - at < DRAFT_TTL_MS)) continue;
    for (const d of turn.drafts) {
      if (!d || d.status || d.kind === 'brainNote') continue; // 위키 정리 카드는 답장 기다림이 아니다
      const who = (d.who || (d.kind === 'kakao' ? d.room : d.to) || '').trim();
      if (d.cat === 'chat' && d.kind === 'gmail') {
        // 사장님이 부탁해 만든 메일 카드(#230): 회신 대기와 상관없이 보낼 때까지 남는다.
        drafts.push({ key: `d-${turn.id}-${d.id}`, tone: 'warn', title: `${d.who || mailName(d.to) || who ? `${d.who || mailName(d.to) || who} ` : ''}메일 보내기`, value: '카드 있음', turnId: turn.id });
      } else if (d.followupId) {
        // 사장님이 카톡에서 직접 답해 회신 대기가 저절로 빠졌으면 더는 기다리는 게 아니다.
        const f = followups.find((x) => x.id === d.followupId);
        if (f?.done) continue;
        const waited = now - (f ? ms(f.createdAt) : at);
        drafts.push({ key: `d-${turn.id}-${d.id}`, tone: waited >= 3 * HOUR ? 'danger' : 'warn', title: who ? `${who} 답장` : '답장 초안', value: shortWait(waited), turnId: turn.id });
      } else {
        // 재촉 초안: 그 받을 것을 이미 받았으면(정리됨) 뺀다.
        if (who && !openAwaiting.some((f) => sameName(f.who, who))) continue;
        if (who) nudged.add(who);
        drafts.push({ key: `d-${turn.id}-${d.id}`, tone: 'warn', title: `${who ? `${who} 재촉` : '재촉 초안'}${d.kind === 'gmail' ? ' (메일)' : ''}`, value: '초안 있음', turnId: turn.id });
      }
    }
  }

  const lateAwaiting = openAwaiting
    .filter((f) => Number.isFinite(ms(f.dueAt)) && ms(f.dueAt) <= now && ![...nudged].some((w) => sameName(w, f.who)))
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
  const awaiting: WaitItem[] =
    lateAwaiting.length > 3
      ? [{ key: 'aw', tone: 'danger', title: `기한 지난 받을 것 ${lateAwaiting.length}건`, href: '/tasks' }]
      : lateAwaiting.map((f) => ({ key: `aw-${f.id}`, tone: 'danger' as const, title: `${f.who} · ${f.what}`, value: '기한 지남', href: '/tasks' }));

  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const open = list(s.tasks).filter((x) => !x.done && Number.isFinite(ms(x.dueAt)));
  const overdue = open.filter((x) => ms(x.dueAt) < now);
  const today = open.filter((x) => ms(x.dueAt) >= now && ms(x.dueAt) <= end.getTime());
  const taskItem = (xs: typeof open, key: string, tone: WaitTone, many: string, one: string): WaitItem[] =>
    !xs.length ? [] : [{ key, tone, title: xs.length === 1 ? xs[0].title : `${many} ${xs.length}개`, value: xs.length === 1 ? one : undefined, href: '/tasks' }];

  const cands = list(s.todoCandidates);
  const candItem: WaitItem[] = cands.length
    ? [{ key: 'cand', tone: 'accent', title: candidateTitle(cands), turnId: candidateTurnId(s.chat, new Set(cands.map((c) => c.id))) ?? undefined, href: '/tasks' }]
    : [];
  const mem = list(s.memoryQueue);
  const memItem: WaitItem[] = mem.length ? [{ key: 'mem', tone: 'sub', title: `확인할 기억 ${mem.length}개`, href: '/memory' }] : [];

  return [
    ...drafts,
    ...awaiting,
    ...taskItem(overdue, 'late', 'danger', '기한 지난 할 일', '기한 지남'),
    ...candItem,
    ...taskItem(today, 'today', 'warn', '오늘 할 일', '오늘'),
    ...memItem,
  ];
}

// ───────────── 아침 인사 ─────────────

/** 지금(마닐라)이 오늘 브리핑 시각(7.5 = 7시 30분)을 지났는지. 꺼져 있으면(null) false. */
export function morningDue(briefingHour: number | null | undefined, now = Date.now()): boolean {
  if (briefingHour == null || !Number.isFinite(briefingHour)) return false;
  const m = new Date(now + MANILA_MS);
  return m.getUTCHours() * 60 + m.getUTCMinutes() >= Math.round(briefingHour * 60);
}

/** 아침 인사에 넣을 항목: '🔑 오늘 먼저 할 일' 칸이 있으면 그것, 없으면 맨 앞 단계 항목. 최대 max개. */
export function pickMorningItems(items: BriefItem[] | undefined, max = 6): string[] {
  const all = list(items).filter((i) => typeof i.text === 'string' && i.text.trim());
  const top = all.filter((i) => i.top && i.indent === 0);
  return (top.length ? top : all.filter((i) => i.indent === 0)).slice(0, max).map((i) => i.text.trim());
}

/** '좋은 아침이에요, 사장님. 오늘 처리할 건 4개예요.' */
export function morningGreeting(n: number): string {
  return n > 0 ? `좋은 아침이에요, 사장님. 오늘 처리할 건 ${n}개예요.` : '좋은 아침이에요, 사장님. 오늘 아침 정리를 만들어 뒀어요.';
}

const RULES: [RegExp, string][] = [
  [/서류\s*마감|반입|출항|입항|항차|선적|부킹|ETD|ETA|스케줄/i, '/schedule'],
  [/미수|입금|받을\s*돈|수금|송금|대금|외상|₱|₩/, '/receivables'],
  [/손익|매출|자금|잔액|계좌/, '/finance'],
  [/화물|통관|배송|박스|컨테이너|CBM|B\/L|패킹/i, '/company'],
  [/회신|답장|카톡|문자|메일|연락|부재중|전화|재촉|할\s*일/, '/tasks'],
  [/기억/, '/memory'],
  [/지출|영수증/, '/expenses'],
];

/** 브리핑 한 줄을 누르면 열 화면(글에 나온 말로 고른다). 모르면 '오늘 한눈에'. */
export function briefItemHref(text: string): string {
  const s = String(text ?? '');
  for (const [re, href] of RULES) if (re.test(s)) return href;
  return '/today';
}

// ───────────── 서랍의 '지난 대화' ─────────────

export type Topic = { turnId: string; text: string; when: string };

const TAGS = /^(📷(×\d+)?\s)?(📎(×\d+)?\s)?/;

/** 오늘 이전 대화에서 날마다 사장님이 처음 꺼낸 말(짧은 말 '응'·'고마워'는 건너뜀), 최근 날부터 max개. */
export function recentTopics(chat: ChatTurn[] | undefined, now = Date.now(), max = 2): Topic[] {
  const today = manilaYmdOf(now);
  const yesterday = manilaYmdOf(now - DAY);
  const byDay = new Map<string, ChatTurn>();
  for (const t of list(chat)) {
    if (t.role !== 'user') continue;
    const at = ms(t.createdAt);
    if (!Number.isFinite(at)) continue;
    const day = manilaYmdOf(at);
    if (day >= today || byDay.has(day)) continue;
    const text = String(t.text ?? '').replace(TAGS, '').replace(/\s+/g, ' ').trim();
    if (text.length < 6) continue;
    byDay.set(day, t);
  }
  return [...byDay.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, max)
    .map(([day, t]) => {
      const text = String(t.text ?? '').replace(TAGS, '').replace(/\s+/g, ' ').trim();
      return { turnId: t.id, text: text.length > 30 ? `${text.slice(0, 29)}…` : text, when: day === yesterday ? '어제' : `${day.slice(5, 7)}/${day.slice(8, 10)}` };
    });
}

// ───────────── 서랍의 '회사' 줄 ─────────────

const WD = ['일', '월', '화', '수', '목', '금', '토'];
/** '2026-12-03' → '12/03(목)'. */
export function mdw(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(ymd)) return ymd;
  const wd = WD[new Date(`${ymd.slice(0, 10)}T00:00:00Z`).getUTCDay()] ?? '';
  return `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}${wd ? `(${wd})` : ''}`;
}

type CargoLike = {
  statuses: { label: string; value: number }[] | null;
  departing: { code: string; date: string }[] | null;
  arriving: { code: string; date: string }[] | null;
};

/** '출항 예정 2 · 도착 예정 1 · 통관 5 · 배송중 4' — 서버가 준 칸만. 아무것도 모르면 null. */
export function cargoLine(c: CargoLike | null | undefined): string | null {
  if (!c) return null;
  const parts: string[] = [];
  if (c.departing?.length) parts.push(`출항 예정 ${c.departing.length}`);
  if (c.arriving?.length) parts.push(`도착 예정 ${c.arriving.length}`);
  const live = (c.statuses ?? []).filter((s) => s && s.value > 0 && !/완료|취소/.test(s.label)).sort((a, b) => b.value - a.value);
  for (const s of live.slice(0, 2)) parts.push(`${s.label} ${s.value.toLocaleString('ko-KR')}`);
  if (parts.length) return parts.join(' · ');
  if (c.statuses || c.departing || c.arriving) return '진행 중 화물 없음';
  return null;
}

type SailingLike = { carrier?: string; voyageNo?: string; etd?: string; source?: string; booked?: boolean };

/** 다음 출항: 회사 서버의 이번 주 출항 + 직접 넣었거나 부킹한 배 중 오늘 이후 가장 이른 것. */
export function nextDeparture(departing: { code: string; date: string }[] | null | undefined, sailings: SailingLike[] | undefined, now = Date.now()): { ymd: string; name: string } | null {
  const today = manilaYmdOf(now);
  const all: { ymd: string; name: string }[] = [];
  for (const d of departing ?? []) {
    const ymd = String(d?.date ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymd) && ymd >= today) all.push({ ymd, name: d.code || '항차' });
  }
  for (const s of sailings ?? []) {
    if (!s || (s.source === 'auto' && !s.booked)) continue;
    const ymd = String(s.etd ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymd) && ymd >= today) all.push({ ymd, name: [s.carrier, s.voyageNo].filter(Boolean).join(' ') || '배' });
  }
  return all.sort((a, b) => a.ymd.localeCompare(b.ymd))[0] ?? null;
}
