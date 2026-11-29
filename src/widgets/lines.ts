/**
 * 홈 위젯에 보여 줄 '줄'들을 만드는 순수 함수들(네트워크·저장소 없음). 위젯 핸들러(백그라운드)와
 * 앱 안의 즉시 갱신(WidgetSync)이 같은 함수를 쓴다. 모르는 값은 지어내지 않고 '못 불러왔어요'로 둔다.
 */

// ── 오늘(할 일·회신) ──
export type TodayData = {
  tasks?: { done?: boolean; dueAt?: string; title: string }[];
  followups?: { done?: boolean }[];
  todoCandidates?: unknown[];
};

export function todayLinesFrom(d: TodayData, now = new Date()): string[] {
  const tasks = Array.isArray(d.tasks) ? d.tasks : [];
  const follows = Array.isArray(d.followups) ? d.followups : [];
  const cands = Array.isArray(d.todoCandidates) ? d.todoCandidates : [];
  const endToday = new Date(now);
  endToday.setHours(23, 59, 59, 999);
  const open = tasks.filter((t) => t && !t.done);
  const due = open.filter((t) => t.dueAt && new Date(t.dueAt).getTime() <= endToday.getTime());
  const openFollow = follows.filter((f) => f && !f.done);
  const lines: string[] = [];
  lines.push(`✅ 오늘 ${due.length}개 · 진행 중 ${open.length}개`);
  if (due[0]) lines.push(`• ${due[0].title}`);
  if (openFollow.length) lines.push(`📮 회신 대기 ${openFollow.length}명`);
  if (cands.length) lines.push(`📥 등록 대기 ${cands.length}건`);
  return lines.length ? lines : ['오늘 챙길 거 없어요 👍'];
}

// ── 회사(장부 + 화물) ──
type Row = Record<string, unknown>;
export type WidgetMoney = { currency: string; amount: number };
export type WidgetFinance = { month: string; revenue: WidgetMoney[]; expense: WidgetMoney[] };

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : null;
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
/** "2026-11-15" → "11/15". */
const md = (v: unknown): string => {
  const s = str(v);
  return s.length >= 10 ? s.slice(5, 10).replace('-', '/') : s;
};
const sym = (cur: string) => (cur === 'PHP' ? '₱' : cur === 'KRW' ? '₩' : `${cur} `);
const moneyText = (list: WidgetMoney[]) =>
  list.length ? list.map((m) => `${sym(m.currency)}${Math.round(m.amount).toLocaleString('ko-KR')}`).join(' · ') : '없음';
const monthLabel = (ym: string) => (/^\d{4}-\d{2}/.test(ym) ? `${Number(ym.slice(5, 7))}월` : '이번 달');

/** 첫 항차 + 나머지 수: "DRY35 12/03 외 1". */
function voyagesText(list: Row[], dateKey: string): string {
  const first = list[0];
  const head = [str(first.voyage_code), md(first[dateKey])].filter(Boolean).join(' ');
  return list.length > 1 ? `${head} 외 ${list.length - 1}` : head;
}

/**
 * attention: dorothy_report.php?mode=attention 응답(JSON 파싱한 것, 실패면 null).
 * finance: dorothy_finance.php에서 읽은 이번 달 매출·지출(통화별, 실패면 null).
 */
export function companyLinesFrom(attention: unknown, finance: WidgetFinance | null): string[] {
  const a = attention && typeof attention === 'object' && (attention as Row).ok !== false ? (attention as Row) : null;
  if (!a && !finance) return ['회사 현황을 못 불러왔어요', '잠시 후 다시 갱신돼요'];
  const lines: string[] = [];
  if (finance) {
    const m = monthLabel(finance.month);
    lines.push(`💰 ${m} 매출 ${moneyText(finance.revenue)}`);
    lines.push(`🧾 ${m} 지출 ${moneyText(finance.expense)}`);
  } else {
    lines.push('💰 장부 숫자는 못 불러왔어요');
  }
  if (a) {
    // 칸마다 서버가 {error}를 줄 수 있어, 배열일 때만 '있다/없다'를 말한다.
    const dep = Array.isArray(a.departing_this_week) ? (a.departing_this_week as Row[]) : null;
    const arr = Array.isArray(a.arriving_this_week) ? (a.arriving_this_week as Row[]) : null;
    if (dep && dep.length) lines.push(`🚢 출항 ${voyagesText(dep, 'departure_date')}`);
    if (arr && arr.length) lines.push(`🛬 입항 ${voyagesText(arr, 'arrival_date')}`);
    if (!dep?.length && !arr?.length) lines.push(dep && arr ? '🚢 이번 주 출항·입항 없음' : '🚢 출항·입항은 못 불러왔어요');
    const stuck = Array.isArray(a.stuck_7days_plus)
      ? (a.stuck_7days_plus as Row[]).reduce((s, r) => s + (num(r?.cnt) ?? 0), 0)
      : 0;
    const unpaid = num(a.delivered_unpaid_hint) ?? 0;
    const tail = [stuck ? `⏳ 7일+ 멈춤 ${stuck}건` : '', unpaid ? `💸 배송완료·입금0 ${unpaid}건` : ''].filter(Boolean).join(' · ');
    if (tail) lines.push(tail);
  } else {
    lines.push('🚢 화물 현황은 못 불러왔어요');
  }
  return lines;
}

// ── 일정(구글 캘린더 캐시) ──
export const CALENDAR_CACHE_KEY = 'dorothy.widgetCalendar';
export type CalEvent = { id: string; title: string; start: string; end: string; allDay: boolean; location?: string };
/** connected=false면 구글 계정이 연결 안 됨. savedAt=마지막으로 일정을 받은 시각(ms). */
export type CalendarCache = { savedAt: number; connected: boolean; events: CalEvent[] };

const DAY = 86_400_000;
const MANILA = 8 * 3600_000; // 필리핀은 UTC+8, 서머타임 없음

/** 필리핀 날짜 YYYY-MM-DD. */
export function manilaYmd(ms: number): string {
  return new Date(ms + MANILA).toISOString().slice(0, 10);
}
const manilaHm = (ms: number) => new Date(ms + MANILA).toISOString().slice(11, 16);
/** 종일 일정의 날짜(YYYY-MM-DD)는 필리핀 자정으로, 시간 일정은 그대로 ms로. */
function evMs(v: string, allDay: boolean): number {
  if (!v) return NaN;
  if (allDay || /^\d{4}-\d{2}-\d{2}$/.test(v)) return Date.parse(`${v.slice(0, 10)}T00:00:00+08:00`);
  return Date.parse(v);
}

function lite(e: unknown): CalEvent | null {
  if (!e || typeof e !== 'object') return null;
  const r = e as Row;
  const start = str(r.start);
  if (!start) return null;
  const allDay = r.allDay === true;
  return {
    id: str(r.id) || `${start}|${str(r.title)}`,
    title: str(r.title) || '(제목 없음)',
    start,
    end: str(r.end) || start,
    allDay,
    location: str(r.location) || undefined,
  };
}

/**
 * [timeMin, timeMax) 구간을 새로 받은 일정으로 갈아 끼운다(그 밖의 캐시는 유지). 결과가 꽉 차서(max개)
 * 잘렸을 수 있으면 마지막 일정 시작까지만 새 값으로 믿는다. 지난 일정·한 달 넘게 남은 일정은 버린다.
 */
export function mergeCalendarCache(
  cache: CalendarCache | null,
  timeMin: number,
  timeMax: number,
  events: unknown[],
  now: number,
  max = 50,
): CalendarCache {
  const fresh = (Array.isArray(events) ? events : []).map(lite).filter((e): e is CalEvent => !!e);
  let authEnd = timeMax;
  if (fresh.length >= max) {
    const last = Math.max(...fresh.map((e) => evMs(e.start, e.allDay)).filter(Number.isFinite));
    if (Number.isFinite(last)) authEnd = Math.min(timeMax, last);
  }
  const old = (cache && Array.isArray(cache.events) ? cache.events : []).filter((e) => {
    const s = evMs(e?.start, !!e?.allDay);
    return Number.isFinite(s) && (s < timeMin || s >= authEnd);
  });
  const byId = new Map<string, CalEvent>();
  for (const e of old) byId.set(e.id, e);
  for (const e of fresh) byId.set(e.id, e);
  const kept = [...byId.values()]
    .filter((e) => {
      const s = evMs(e.start, e.allDay);
      const en = evMs(e.end, e.allDay);
      return Number.isFinite(s) && (Number.isFinite(en) ? en : s) >= now - DAY && s <= now + 31 * DAY;
    })
    .sort((x, y) => evMs(x.start, x.allDay) - evMs(y.start, y.allDay))
    .slice(0, 80);
  return { savedAt: now, connected: true, events: kept };
}

const WD = ['일', '월', '화', '수', '목', '금', '토'];
function dayLabel(dayYmd: string, todayYmd: string): string {
  const diff = Math.round((Date.parse(`${dayYmd}T00:00:00Z`) - Date.parse(`${todayYmd}T00:00:00Z`)) / DAY);
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  const wd = WD[new Date(`${dayYmd}T00:00:00Z`).getUTCDay()];
  return `${dayYmd.slice(5).replace('-', '/')}(${wd})`;
}

/** 캘린더 위젯 줄들(앞으로 7일, 최대 max개) + '언제 기준' 표시. */
export function calendarLinesFrom(cache: CalendarCache | null, now: number, max = 4): { lines: string[]; asOf: string } {
  if (!cache || typeof cache !== 'object') return { lines: ['도로시를 한 번 열어 주세요', '그러면 일정이 여기 보여요'], asOf: '' };
  if (!cache.connected) return { lines: ['구글 캘린더 연결이 필요해요', '설정 → 구글 연결'], asOf: '' };
  const savedAt = num(cache.savedAt) ?? 0;
  const asOf = savedAt ? `${manilaYmd(savedAt).slice(5).replace('-', '/')} ${manilaHm(savedAt)} 기준` : '';
  const today = manilaYmd(now);
  const upcoming = (Array.isArray(cache.events) ? cache.events : [])
    .map((e) => ({ e, s: evMs(e?.start, !!e?.allDay), en: evMs(e?.end, !!e?.allDay) }))
    .filter((x) => Number.isFinite(x.s) && (Number.isFinite(x.en) ? x.en : x.s + 1) > now && x.s < now + 7 * DAY)
    .sort((a, b) => a.s - b.s)
    .slice(0, max);
  if (!upcoming.length) {
    if (now - savedAt > DAY) return { lines: ['일정 정보가 오래됐어요', '도로시를 열면 새로 받아와요'], asOf };
    return { lines: ['앞으로 7일 일정이 없어요 👍'], asOf };
  }
  const lines = upcoming.map(({ e, s }) => {
    const startDay = e.allDay ? e.start.slice(0, 10) : manilaYmd(s);
    const day = startDay < today ? today : startDay; // 이미 시작한(여러 날) 일정은 '오늘'로
    const time = e.allDay ? '종일' : s < now ? '진행 중' : manilaHm(s);
    return `${dayLabel(day, today)} ${time} ${e.title}`;
  });
  return { lines, asOf };
}
