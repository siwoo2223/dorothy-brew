/**
 * '오늘 피드'(B 화면)가 읽는 데이터 도우미. 숫자는 모두 회사 서버·이 폰 저장소·휴대폰 기록에서만 오고,
 * 못 읽으면 지어내지 않고 'error'/'off'로 돌려준다(화면이 '못 불러왔어요'를 보여 준다).
 * 회사 서버는 기존 요청(company.fetchCompanyAttention)을 그대로 쓰고, 일정은 위젯 캐시를 먼저 읽는다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Href } from 'expo-router';

import * as company from './company';
import * as google from './google';
import { overnightCounts } from './homeSummary';
import { inboxStatus } from './inbox';
import { manilaDayKey, MANILA_TZ } from './manilaTime';
import type { Followup, Sailing } from './types';
import { rememberCalendarEvents } from '../widgets/refresh';
import { CALENDAR_CACHE_KEY, type CalendarCache } from '../widgets/lines';

export type Loaded<T> = { kind: 'ok'; data: T } | { kind: 'off' } | { kind: 'error' };

const DAY = 86_400_000;
const WD = ['일', '월', '화', '수', '목', '금', '토'];
type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const asArr = (v: unknown): Row[] | null => (Array.isArray(v) ? (v as Row[]) : null);
const ymdOf = (v: unknown): string => {
  const s = str(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
};
/** 'YYYY-MM-DD' 두 날짜 사이 일수(b − a). */
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** '12/01 화' */
export function mdWeek(ymd: string): string {
  if (!ymd) return '';
  const wd = WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()] ?? '';
  return `${ymd.slice(5, 7)}/${ymd.slice(8, 10)} ${wd}`;
}
/** '11월 30일 월요일' (마닐라 날짜). */
export function manilaDateLabel(now = new Date()): string {
  const ymd = manilaDayKey(now);
  const wd = WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()] ?? '';
  return `${Number(ymd.slice(5, 7))}월 ${Number(ymd.slice(8, 10))}일 ${wd}요일`;
}

// ── 이번 주 출항·도착 ──
export type WeekItem = {
  key: string;
  ymd: string;
  kind: 'depart' | 'arrive';
  title: string;
  sub: string;
  /** 항차 코드(회사 화물) — 같은 배의 저장된 스케줄을 겹쳐 보이지 않게 비교할 때 쓴다. */
  code?: string;
  href: Href;
};
export type CompanyWeek = { items: WeekItem[]; partial: boolean };

const normCode = (s?: string) => (s ?? '').replace(/\s+/g, '').toUpperCase();

/** 회사 서버의 '이번 주 챙길 것'(attention)에서 이번 주 출항·도착 항차만 읽는다. */
export async function companyWeek(): Promise<Loaded<CompanyWeek>> {
  if (!company.companyConfigured()) return { kind: 'off' };
  try {
    const a = JSON.parse(await company.fetchCompanyAttention()) as Row;
    if (!a || typeof a !== 'object' || a.ok === false) return { kind: 'error' };
    // 칸마다 서버가 {error}를 줄 수 있어, 배열일 때만 '있다/없다'를 말한다.
    const dep = asArr(a.departing_this_week);
    const arr = asArr(a.arriving_this_week);
    if (!dep && !arr) return { kind: 'error' };
    const items: WeekItem[] = [];
    const push = (r: Row, kind: 'depart' | 'arrive', dateKey: string) => {
      const code = str(r.voyage_code).trim();
      const ymd = ymdOf(r[dateKey]);
      if (!code && !ymd) return;
      items.push({
        key: `${kind}-${code}-${ymd}`,
        ymd,
        kind,
        title: `${code || '항차'} ${kind === 'depart' ? '출항' : '도착'}`,
        sub: str(r.route).trim(),
        code: code || undefined,
        href: code
          ? { pathname: '/shipments', params: { code, status: '', filter: '', title: `${code} 화물` } }
          : { pathname: '/company' },
      });
    };
    (dep ?? []).forEach((r) => push(r, 'depart', 'departure_date'));
    (arr ?? []).forEach((r) => push(r, 'arrive', 'arrival_date'));
    return { kind: 'ok', data: { items, partial: !dep || !arr } };
  } catch {
    return { kind: 'error' };
  }
}

/** 마감·출항 알림을 거는 배와 같은 기준: 직접 등록했거나 '부킹함'으로 표시한 배만. */
const mine = (s: Sailing) => s.source !== 'auto' || !!s.booked;
const sailingName = (s: Sailing) => [s.carrier, s.voyageNo].filter(Boolean).join(' ') || '배';

/** 저장된 출항 스케줄 중 앞으로 7일 안에 출항·도착하는 배(회사 항차와 같은 번호면 뺀다). */
export function sailingWeek(sailings: Sailing[] | undefined, companyCodes: string[], now = new Date()): WeekItem[] {
  const today = manilaDayKey(now);
  const last = addDays(today, 6);
  const codes = new Set(companyCodes.map(normCode).filter(Boolean));
  const out: WeekItem[] = [];
  for (const s of Array.isArray(sailings) ? sailings : []) {
    if (!s || !mine(s) || (s.voyageNo && codes.has(normCode(s.voyageNo)))) continue;
    const route = [s.from, s.to].filter(Boolean).join(' → ');
    const add = (ymd: string | undefined, kind: 'depart' | 'arrive') => {
      const d = ymdOf(ymd);
      if (!d || d < today || d > last) return;
      out.push({
        key: `s-${s.id}-${kind}`,
        ymd: d,
        kind,
        title: `${sailingName(s)} ${kind === 'depart' ? '출항' : '도착'}`,
        sub: [route, s.booked ? '부킹함' : ''].filter(Boolean).join(' · '),
        href: '/schedule',
      });
    };
    add(s.etd, 'depart');
    add(s.eta, 'arrive');
  }
  return out;
}

// ── 다가오는 마감(지금 할 일) ──
export type Deadline = { key: string; ymd: string; days: number; title: string; sub: string };

/** 직접 등록·부킹한 배의 서류·반입 마감 중 오늘~모레인 것. */
export function sailingDeadlines(sailings: Sailing[] | undefined, now = new Date()): Deadline[] {
  const today = manilaDayKey(now);
  const out: Deadline[] = [];
  for (const s of Array.isArray(sailings) ? sailings : []) {
    if (!s || !mine(s)) continue;
    const add = (ymd: string | undefined, label: string) => {
      const d = ymdOf(ymd);
      if (!d) return;
      const days = dayDiff(today, d);
      if (days < 0 || days > 2) return;
      out.push({
        key: `${s.id}-${label}`,
        ymd: d,
        days,
        title: `${label} ${days === 0 ? '오늘' : `D-${days}`} · ${sailingName(s)}`,
        sub: [mdWeek(d), s.etd ? `출항 ${mdWeek(ymdOf(s.etd))}` : ''].filter(Boolean).join(' · '),
      });
    };
    add(s.docCutoff, '서류마감');
    add(s.cyCutoff, '반입마감');
  }
  return out.sort((a, b) => a.ymd.localeCompare(b.ymd));
}

// ── 밤사이 한 줄 ──
/** "밤사이 카톡 9 · 문자 2 · 부재중 1" — 권한이 켜져 있어 실제로 셀 수 있는 것만. 셀 게 없으면 ''. */
export async function overnightLine(): Promise<{ line: string; kakao: number | null; sms: number | null; missed: number | null }> {
  const none = { line: '', kakao: null, sms: null, missed: null };
  try {
    const st = await inboxStatus();
    if (!st.messages && !st.sms && !st.calls) return none;
    const o = await overnightCounts();
    const kakao = st.messages ? o.kakao : null;
    const sms = st.sms ? o.sms : null;
    const missed = st.calls ? o.missed : null;
    const parts = [kakao !== null ? `카톡 ${kakao}` : '', sms !== null ? `문자 ${sms}` : '', missed !== null ? `부재중 ${missed}` : ''].filter(Boolean);
    return { line: parts.length ? `밤사이 ${parts.join(' · ')}` : '', kakao, sms, missed };
  } catch {
    return none;
  }
}

// ── 오늘 일정(구글 캘린더) ──
export type DayEvent = { id: string; title: string; time: string; location?: string; startMs: number };
export type DayEvents = { events: DayEvent[]; savedAt: number; partial?: boolean };

function hm(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('ko-KR', { timeZone: MANILA_TZ, hour: 'numeric', minute: '2-digit' });
  } catch {
    return new Date(ms + 8 * 3600_000).toISOString().slice(11, 16);
  }
}

function todayRange(now = new Date()) {
  const start = Date.parse(`${manilaDayKey(now)}T00:00:00+08:00`);
  return { start, end: start + DAY };
}

/** 받은 일정 목록에서 오늘(마닐라) 걸친 것만, 시작 순. */
function pickToday(list: unknown[], now = new Date()): DayEvent[] {
  const { start, end } = todayRange(now);
  const out: DayEvent[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Row;
    const allDay = e.allDay === true;
    const s0 = str(e.start);
    if (!s0) continue;
    const s = allDay || /^\d{4}-\d{2}-\d{2}$/.test(s0) ? Date.parse(`${s0.slice(0, 10)}T00:00:00+08:00`) : Date.parse(s0);
    const e0 = str(e.end);
    let en = e0 ? (allDay || /^\d{4}-\d{2}-\d{2}$/.test(e0) ? Date.parse(`${e0.slice(0, 10)}T00:00:00+08:00`) : Date.parse(e0)) : NaN;
    if (!Number.isFinite(en)) en = allDay ? s + DAY : s + 1;
    if (!Number.isFinite(s) || s >= end || en <= start) continue;
    out.push({
      id: str(e.id) || `${s0}|${str(e.title)}`,
      title: str(e.title) || '(제목 없음)',
      time: allDay ? '종일' : s < start ? '이어서' : hm(s),
      location: str(e.location) || undefined,
      startMs: s,
    });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** 위젯이 쓰는 일정 캐시(dorothy.widgetCalendar)에서 오늘 일정. 캐시가 없거나 연결 안 됨이면 null. */
export async function cachedTodayEvents(now = new Date()): Promise<DayEvents | null> {
  try {
    const raw = await AsyncStorage.getItem(CALENDAR_CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as CalendarCache;
    if (!c || typeof c !== 'object' || !c.connected) return null;
    // 캐시는 받은 구간만 믿을 수 있다: 하루 넘게 묵었으면 '오늘 일정 없음'으로 보이지 않게 버린다.
    if (!Number.isFinite(c.savedAt) || now.getTime() - c.savedAt > DAY) return null;
    return { events: pickToday(c.events as unknown[], now), savedAt: c.savedAt };
  } catch {
    return null;
  }
}

/** 구글에서 오늘 일정을 새로 받는다(모든 계정이 실패하면 error). 다 받았으면 위젯 캐시도 갱신. */
export async function freshTodayEvents(now = new Date()): Promise<Loaded<DayEvents>> {
  const emails = await google.connectedEmails().catch(() => [] as string[]);
  if (!emails.length) return { kind: 'off' };
  const { start, end } = todayRange(now);
  try {
    const r = await google.listEventsDetailed(new Date(start), new Date(end));
    if (!r.failed.length) rememberCalendarEvents(new Date(start), new Date(end), r.events);
    return { kind: 'ok', data: { events: pickToday(r.events, now), savedAt: Date.now(), partial: r.failed.length > 0 } };
  } catch {
    return { kind: 'error' };
  }
}

/** 몇 시간째 / 며칠째 */
export function waitedLabel(iso: string | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const h = Math.floor((now - t) / 3600_000);
  if (h < 1) return '방금';
  if (h < 24) return `${h}시간째`;
  return `${Math.floor(h / 24)}일째`;
}

// ── 회신 대기: 해 줄 것 / 받을 것 ──
/** 상대가 사장님께 줄 것(패킹리스트·인보이스·CBM·입금 등)인지. 예전 항목(방향 없음)은 '해 줄 것'. */
export const isAwaiting = (f: Followup | undefined) => f?.direction === 'awaiting';

/** 받을 것의 기한 한 줄과 급한 정도: '기한 지남 · 12/02 10:00' / '오늘 15:00까지' / '12/03 수 10:00까지'. */
export function awaitingDueLabel(f: Followup, now = Date.now()): { text: string; late: boolean; soon: boolean } {
  const t = f.dueAt ? Date.parse(f.dueAt) : NaN;
  if (!Number.isFinite(t)) return { text: '', late: false, soon: false };
  const ymd = manilaDayKey(new Date(t));
  const time = hm(t);
  const late = t <= now;
  const day = ymd === manilaDayKey(new Date(now)) ? '오늘' : mdWeek(ymd);
  return { text: late ? `기한 지남 · ${mdWeek(ymd)} ${time}` : `${day} ${time}까지`, late, soon: !late && t - now < 24 * 3600_000 };
}

/** 받을 것을 '지금 할 일'에 올릴지: 기한이 지났거나 이틀 안이면(기한 없으면 하루 지난 것). */
export function awaitingIsNow(f: Followup, now = Date.now()): boolean {
  const t = f.dueAt ? Date.parse(f.dueAt) : NaN;
  if (Number.isFinite(t)) return t - now < 2 * DAY;
  const c = Date.parse(f.createdAt);
  return Number.isFinite(c) && now - c > DAY;
}

/** 회신 대기 줄의 '초안' 버튼이 입력칸에 넣을 글(보내지 않음). 받을 것이면 정중한 재촉 문구. */
export function followupDraftPrompt(f: Followup): string {
  if (isAwaiting(f)) {
    const thing = f.what.replace(/\s*받기$/, '');
    return `${f.who}님께 "${thing}" 보내 달라고 정중하게 한 번 재촉하는 문구를 내 말투로 하나 써줘. 바로 복사해서 보낼 수 있게.`;
  }
  return `${f.who}님에게 "${f.what}" 관련 답장 문구를 한국어로 깔끔하게 하나 써줘. 바로 복사해서 보낼 수 있게.`;
}
