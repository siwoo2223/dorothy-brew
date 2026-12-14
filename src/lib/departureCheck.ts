/**
 * "출항했어?" 확인(GitHub #237/#238) — 회사 기록(voyages)과 ShipsGo 추적값을 나란히 놓고 차이를 표시한다. 읽기만 한다.
 *
 * 지키는 것:
 *  - '실제 출항'은 ShipsGo 이동 기록에 DEPA + ACT가 있을 때만 말한다. EST(예정)·경로 날짜·화물 상태만으로는 말하지 않는다.
 *  - 날짜는 받은 값만 쓴다. 없으면 '없음'이라고 적는다(채워 넣지 않는다).
 *  - 날짜 비교는 그 항구의 달력 날짜끼리 한다(ShipsGo 시각 글에 붙은 오프셋 그대로). 폰 시간대(마닐라)로 바꾸지 않는다.
 *    시간대를 알 수 없는 시각이 하루만 다르면 '다르다'고 하지 않고 '판단 못 함'이라고 적는다.
 *  - ShipsGo에는 조회(GET)만 보낸다. 토큰이 없으면 회사 기록만으로 답하고 연결 방법을 알려 준다.
 *
 * 전부 주입식이라(회사 서버 읽기·ShipsGo 읽기·지금 시각) tests/departureCheck.test.ts에서 네트워크 없이 돈다.
 */
import { md, parseRows, shortStamp, srcLabel, toSchedRow, toVoyage, type SchedRow, type VoyageInfo } from './scheduleChanges';
import { matchesFind, scrub, ShipsGoError, type SgFind, type SgMovement, type SgShipment } from './shipsgo';

const HOUR = 60 * 60 * 1000;
const str = (v: unknown) => (v == null ? '' : String(v).trim());

/* ───────────── 항차 코드 · 추적 번호 고르기 ───────────── */

/** '냉동 24' 같은 말이 아니라 코드('FROZEN24')만 받는다. 모양이 다르면 ''. */
export function normalizeVoyageCode(v: unknown): string {
  const s = str(v).toUpperCase().replace(/[\s-]+/g, '');
  return /^[A-Z]{2,10}\d{1,4}$/.test(s) ? s : '';
}

const CONTAINER_RE = /(?<![A-Z0-9])[A-Z]{3}[UJZ]\d{7}(?![A-Z0-9])/g;

/** ISO 6346 검사 숫자(끝자리)가 맞는 컨테이너 번호인지. */
export function containerCheckDigitOk(no: string): boolean {
  if (!/^[A-Z]{4}\d{7}$/.test(no)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = no[i];
    let val: number;
    if (ch >= '0' && ch <= '9') val = ch.charCodeAt(0) - 48;
    else {
      // A=10, B=12 … (11의 배수는 건너뛴다)
      val = ch.charCodeAt(0) - 55;
      val += Math.floor((val - 1) / 10);
    }
    sum += val * 2 ** i;
  }
  return (sum % 11) % 10 === Number(no[10]);
}

export type Ident = SgFind & { /** 어디서 온 번호인지(회사 기록의 칸 이름 또는 '사장님이 알려 준 번호'). */ from: string };

const CONTAINER_KEY = /container|cntr|con_?no|컨테이너/i;
const BOOKING_KEY = /(^|_)(m?bl|booking|bkg)(_|$)|b_?l_?(no|num)|비엘|부킹/i;
const NOT_NUMBER_KEY = /(^|_)(hbl|house)|(_|^)(date|at|by|id|status|memo|note|src|count|qty|size|type)$/i;
const cleanBooking = (v: unknown) => str(v).toUpperCase().replace(/[\s-]+/g, '');
const bookingShape = (s: string) => /^[A-Z0-9]{6,25}$/.test(s) && /\d/.test(s);

/**
 * ShipsGo에서 찾을 번호를 고른다. 사장님이 직접 준 번호가 먼저, 그다음 회사 기록(voyages 한 줄)에서:
 *  - 칸 이름이 컨테이너 칸이면 컨테이너 번호 모양(영문 4 + 숫자 7)인 값,
 *  - 그 밖의 칸은 검사 숫자까지 맞는 컨테이너 번호만(엉뚱한 글을 번호로 잘못 읽지 않게),
 *  - 칸 이름이 B/L·부킹 칸이면 그 값(하우스 B/L·날짜 칸은 뺀다).
 * 회사 서버의 칸 이름을 앱이 확정으로 알지 못해 이렇게 고른다 — 못 찾으면 빈 배열(지어내지 않는다). 컨테이너 최대 2개 + 부킹 1개.
 */
export function pickIdentifiers(row: Record<string, unknown> | null, given: { container?: string | null; booking?: string | null } = {}): Ident[] {
  const containers: Ident[] = [];
  const bookings: Ident[] = [];
  const addContainer = (value: string, from: string) => {
    if (!containers.some((c) => c.value === value)) containers.push({ by: 'container_number', value, from });
  };
  const addBooking = (value: string, from: string) => {
    if (!bookings.some((b) => b.value === value)) bookings.push({ by: 'booking_number', value, from });
  };
  const OWNER = '사장님이 알려 준 번호';
  const gc = cleanBooking(given.container);
  if (/^[A-Z]{4}\d{7}$/.test(gc)) addContainer(gc, OWNER);
  const gb = cleanBooking(given.booking);
  if (gb && /^[A-Z]{4}\d{7}$/.test(gb)) addContainer(gb, OWNER);
  else if (bookingShape(gb)) addBooking(gb, OWNER);
  for (const [key, val] of Object.entries(row ?? {})) {
    if (typeof val !== 'string' && typeof val !== 'number') continue;
    const text = String(val).toUpperCase();
    const named = CONTAINER_KEY.test(key);
    for (const m of text.match(CONTAINER_RE) ?? []) if (named || containerCheckDigitOk(m)) addContainer(m, `회사 기록 ${key} 칸`);
    if (BOOKING_KEY.test(key) && !NOT_NUMBER_KEY.test(key)) {
      const b = cleanBooking(val);
      if (bookingShape(b) && !/^[A-Z]{4}\d{7}$/.test(b)) addBooking(b, `회사 기록 ${key} 칸`);
    }
  }
  return [...containers.slice(0, 2), ...bookings.slice(0, 1)];
}

/* ───────────── 시각 ───────────── */

export type LocalStamp = {
  /** 그 항구 달력 날짜 'YYYY-MM-DD'. */
  date: string;
  /** 'HH:MM' */
  time: string;
  /** 시간대 표시('+09:00', 'Asia/Seoul', 'UTC', '시간대 표시 없음'). */
  zone: string;
  /** 항구 시간대를 확정하지 못함 — 하루 차이는 판단하지 않는다. */
  uncertain: boolean;
};

const validDate = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/**
 * ShipsGo 시각 글 → 그 항구의 달력 날짜·시각. 폰 시간대와 상관없이 같은 답이 나온다.
 *  - '+09:00' 같은 오프셋이 붙어 있으면 적힌 날짜·시각 그대로(그 항구 현지 시각).
 *  - 'Z'·'+00:00'(UTC)이면 항구 시간대(tz)로 바꾸고, tz를 모르면 UTC 날짜 그대로 두되 uncertain.
 *  - 오프셋이 없으면 적힌 그대로 두되 uncertain.
 *  - 읽을 수 없으면 null(날짜를 만들지 않는다).
 */
export function portLocal(timestamp: string, tz = ''): LocalStamp | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(str(timestamp));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [hh, mi] = [m[4] ? Number(m[4]) : -1, m[5] ? Number(m[5]) : 0];
  if (!validDate(y, mo, d) || hh > 23 || mi > 59) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  const time = hh >= 0 ? `${m[4]}:${m[5]}` : '';
  const off = m[7] ?? '';
  const isUtc = off === 'Z' || /^[+-]00:?00$/.test(off);
  if (off && !isUtc) return { date, time, zone: off.includes(':') ? off : `${off.slice(0, 3)}:${off.slice(3)}`, uncertain: false };
  if (isUtc && time) {
    if (tz) {
      try {
        const local = new Date(Date.UTC(y, mo - 1, d, hh, mi)).toLocaleString('sv-SE', { timeZone: tz, hour12: false });
        const lm = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/.exec(local);
        if (lm) return { date: lm[1], time: lm[2], zone: tz, uncertain: false };
      } catch {
        // 모르는 시간대 이름 → 아래 UTC 그대로
      }
    }
    return { date, time, zone: 'UTC', uncertain: true };
  }
  return { date, time, zone: isUtc ? 'UTC' : '시간대 표시 없음', uncertain: true };
}

/** 'YYYY-MM-DD' 둘의 날짜 차이(b - a, 일). 모양이 다르면 null. */
export function dayDiff(a: string, b: string): number | null {
  const pa = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a);
  const pb = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b);
  if (!pa || !pb) return null;
  return Math.round((Date.UTC(+pb[1], +pb[2] - 1, +pb[3]) - Date.UTC(+pa[1], +pa[2] - 1, +pa[3])) / (24 * HOUR));
}

/**
 * ShipsGo의 checked_at·updated_at('YYYY-MM-DD HH:MM:SS', 문서상 UTC) → '12/10 22:05 마닐라 시간(3시간 전)'.
 * 지금보다 앞선 시각으로 읽히면(UTC라는 가정이 틀렸을 수 있음) 바꾸지 않고 적힌 그대로 보여 준다.
 */
export function utcStampText(stamp: string, now: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(str(stamp));
  if (!m) return '';
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
  const ago = now - ms;
  if (!Number.isFinite(ms) || ago < -5 * 60 * 1000) return `${shortStamp(stamp)} (ShipsGo가 적은 그대로, 시간대 확인 못 함)`;
  const manila = new Date(ms + 8 * HOUR).toISOString();
  const text = `${Number(manila.slice(5, 7))}/${Number(manila.slice(8, 10))} ${manila.slice(11, 16)} 마닐라 시간`;
  const mins = Math.max(0, Math.round(ago / 60000));
  const rel = mins < 60 ? `${mins}분 전` : mins < 48 * 60 ? `${Math.round(mins / 60)}시간 전` : `${Math.round(mins / (24 * 60))}일 전`;
  return `${text}(${rel})`;
}

/* ───────────── 추적값: 출항·입항 ───────────── */

export type LegPoint = {
  status: 'ACT' | 'EST';
  /** 시각을 못 읽었으면 null(기록은 있는데 날짜는 모름). */
  local: LocalStamp | null;
  place: string;
  vessel: string;
  voyage: string;
  containers: string[];
};
export type Leg = {
  /** actual=본 컨테이너 전부 실제 기록, partial=일부만, estimated=예정만, none=기록 없음. */
  verdict: 'actual' | 'partial' | 'estimated' | 'none';
  points: LegPoint[];
  containersTotal: number;
  containersActual: number;
  /** 출발항(도착항) 정보가 없어 첫(마지막) 기록을 골랐다. */
  guessedPort: boolean;
  /** ACT/EST 표시가 없어 세지 않은 기록 수. */
  unmarked: number;
};

function pickMovement(moves: SgMovement[], event: 'DEPA' | 'ARRV', portCode: string): { act?: SgMovement; est?: SgMovement; unmarked: number } {
  const all = moves.filter((m) => m.event === event);
  // 출발항(도착항)을 알면 그 항구의 기록만: 환적항 출항을 '출항'으로 잘못 고르지 않게.
  const at = portCode ? all.filter((m) => m.location?.code === portCode) : all;
  const ordered = event === 'DEPA' ? at : [...at].reverse();
  return { act: ordered.find((m) => m.status === 'ACT'), est: ordered.find((m) => m.status === 'EST'), unmarked: at.filter((m) => m.status === null).length };
}

/**
 * 화물의 출항(DEPA) 또는 입항(ARRV) 기록을 컨테이너별로 고른다. focus(찾은 컨테이너 번호)가 화물 안에 있으면 그 컨테이너만 본다.
 * 실제(ACT) 기록이 하나도 없으면 verdict는 절대 'actual'이 아니다.
 */
export function legOf(s: SgShipment, event: 'DEPA' | 'ARRV', focus = ''): Leg {
  const port = event === 'DEPA' ? s.pol : s.pod;
  const portCode = port?.code ?? '';
  const mine = focus ? s.containers.filter((c) => c.number === focus) : [];
  const list = mine.length ? mine : s.containers;
  const points: LegPoint[] = [];
  let actual = 0;
  let unmarked = 0;
  for (const c of list) {
    const picked = pickMovement(c.movements, event, portCode);
    unmarked += picked.unmarked;
    const mv = picked.act ?? picked.est;
    if (!mv || !mv.status) continue;
    if (mv.status === 'ACT') actual++;
    const local = portLocal(mv.timestamp, mv.location?.timezone ?? '');
    const place = [mv.location?.name, mv.location?.code].filter(Boolean).join(' ');
    const same = points.find((p) => p.status === mv.status && p.local?.date === local?.date && p.local?.time === local?.time && p.place === place);
    if (same) same.containers.push(c.number);
    else points.push({ status: mv.status, local, place, vessel: mv.vessel, voyage: mv.voyage, containers: [c.number] });
  }
  const verdict = !points.length ? 'none' : actual === 0 ? 'estimated' : actual === list.length ? 'actual' : 'partial';
  return { verdict, points, containersTotal: list.length, containersActual: actual, guessedPort: !portCode && points.length > 0, unmarked };
}

const STATUS_KO: Record<string, string> = {
  NEW: '아직 ShipsGo가 확인 전',
  INPROGRESS: '선사가 아직 정보를 안 줌',
  BOOKED: '부킹됨(선적 전)',
  LOADED: '선적됨(출항 전)',
  SAILING: '운항 중',
  ARRIVED: '도착항 도착(하역 전)',
  DISCHARGED: '하역됨',
  UNTRACKED: '추적 정보 없음',
  UNKNOWN: '모르는 상태',
};

function pointText(p: LegPoint): string {
  const when = p.local ? `${p.local.date}${p.local.time ? ` ${p.local.time}` : ''} (${p.place || '항구 이름 없음'} 현지, ${p.local.zone})` : `시각을 못 읽음 (${p.place || '항구 이름 없음'})`;
  const ship = [p.vessel && `선박 ${p.vessel}`, p.voyage && `선사 항차 ${p.voyage}`].filter(Boolean).join(' · ');
  return `${when}${ship ? ` · ${ship}` : ''}`;
}

/** 출항 한 줄 요약(도구 결과 맨 위). '실제'와 '예정'을 섞지 않는다. */
export function departureVerdict(leg: Leg): string {
  const acts = leg.points.filter((p) => p.status === 'ACT');
  const ests = leg.points.filter((p) => p.status === 'EST');
  if (leg.verdict === 'actual') return `실제 출항 확인됨(ShipsGo 추적·실제): ${acts.map(pointText).join(' / ')}`;
  if (leg.verdict === 'partial') {
    return `컨테이너 ${leg.containersTotal}개 중 ${leg.containersActual}개만 실제 출항 기록이 있어요: ${acts.map(pointText).join(' / ')}${ests.length ? ` · 나머지는 예정: ${ests.map(pointText).join(' / ')}` : ' · 나머지는 출항 기록 없음'}`;
  }
  if (leg.verdict === 'estimated') return `아직 출항 기록 없음 — ShipsGo에는 예정 출항만 있어요(실제 아님): ${ests.map(pointText).join(' / ')}`;
  return '아직 출항 기록 없음 — ShipsGo에 실제·예정 출항 기록이 모두 없어요';
}

function legLines(label: '출항' | '입항', leg: Leg): string[] {
  const out: string[] = [];
  for (const p of leg.points) {
    const who = leg.containersTotal > 1 ? ` [컨테이너 ${p.containers.join(', ')}]` : '';
    out.push(`- ${label} ${p.status === 'ACT' ? '실제' : '예정(실제 아님)'}: ${pointText(p)}${who}`);
  }
  if (!leg.points.length) out.push(`- ${label}: 기록 없음`);
  if (label === '출항' && leg.verdict !== 'actual' && leg.verdict !== 'partial') out.push('- 실제 출항: 아직 출항 기록 없음');
  if (leg.guessedPort) out.push(`- (${label === '출항' ? '출발항' : '도착항'} 정보가 없어 ${label === '출항' ? '첫' : '마지막'} ${label} 기록을 골랐어요)`);
  if (leg.unmarked) out.push(`- (실제/예정 표시가 없는 ${label} 기록 ${leg.unmarked}건은 세지 않았어요)`);
  return out;
}

/* ───────────── 비교 ───────────── */

export type CompareKind = 'same' | 'diff' | 'unsure' | 'na';

/**
 * 회사 기록 날짜 ↔ 추적 날짜. 실제 기록이 있으면 실제와, 없으면 예정과 견준다(어느 쪽인지 적는다).
 * 시간대가 불확실한 시각이 하루만 다르면 'unsure'(다르다고 하지 않음).
 */
export function compareLeg(label: '출항' | '입항', companyDate: string, companySrc: string | null | undefined, leg: Leg): { kind: CompareKind; lines: string[] } {
  const mine = `회사 ${companyDate ? md(companyDate) : '없음'}(${srcLabel(companySrc)})`;
  const pool = leg.points.filter((p) => p.status === (leg.containersActual > 0 ? 'ACT' : 'EST') && p.local);
  const kindKo = leg.containersActual > 0 ? '추적·실제' : '추적·예정';
  const lines: string[] = [];
  let kind: CompareKind = 'na';
  const dates = [...new Set(pool.map((p) => p.local!.date))].sort();
  if (!companyDate) lines.push(`- ${label}일: 회사 기록에 날짜가 없어 비교 못 함${dates.length ? ` (${kindKo} ${dates.map(md).join('·')})` : ''}`);
  else if (!dates.length) lines.push(`- ${label}일: ${mine} ↔ 추적 날짜 없음 → 비교 못 함`);
  else if (dates.length > 1) {
    kind = 'diff';
    lines.push(`- ${label}일: ${mine} ↔ ${kindKo} ${dates.map(md).join('·')} → ⚠️ 컨테이너마다 추적 날짜가 달라요`);
  } else {
    const diff = dayDiff(companyDate, dates[0]);
    const unsure = pool.some((p) => p.local!.uncertain);
    if (diff === 0) {
      kind = 'same';
      lines.push(`- ${label}일: ${mine} ↔ ${kindKo} ${md(dates[0])} → 같음`);
    } else if (diff !== null && unsure && Math.abs(diff) === 1) {
      kind = 'unsure';
      lines.push(`- ${label}일: ${mine} ↔ ${kindKo} ${md(dates[0])} → 하루 차이인데 추적 시각의 시간대를 확인 못 해 같은지 다른지 판단 못 함`);
    } else if (diff !== null) {
      kind = 'diff';
      lines.push(`- ${label}일: ${mine} ↔ ${kindKo} ${md(dates[0])} → ⚠️ 다름 (추적이 ${Math.abs(diff)}일 ${diff > 0 ? '늦음' : '빠름'})`);
    }
  }
  const src = str(companySrc).toLowerCase();
  if (src === 'act' && leg.containersActual === 0) {
    kind = 'diff';
    lines.push(`- ⚠️ 회사 기록은 ${label}일을 '선사 추적·실제'라고 하는데, 지금 ShipsGo에는 실제 ${label} 기록이 없어요`);
  }
  return { kind, lines };
}

/* ───────────── 일정 변경 기록(kakao_sched_change) ───────────── */

export type HistoryStep = { oldDate: string; newDate: string; at: string };

/** 그 항차·그 칸(dep|arr)의 변경을 시간 순서로. 같은 변경(화물마다 한 줄씩)은 하나로 합친다. */
export function historySteps(rows: SchedRow[], field: 'dep' | 'arr'): HistoryStep[] {
  const sorted = rows
    .filter((r) => r.field === field)
    .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0) || a.createdAt.localeCompare(b.createdAt));
  const steps: HistoryStep[] = [];
  for (const r of sorted) {
    const last = steps[steps.length - 1];
    if (last && last.oldDate === r.oldDate && last.newDate === r.newDate) continue;
    steps.push({ oldDate: r.oldDate, newDate: r.newDate, at: r.createdAt });
  }
  return steps;
}

/**
 * 변경 기록 줄 + '되돌아갔는지'. current = 지금 회사 기록 날짜.
 * 되돌아감: 지금 날짜가 예전에 '바뀌기 전' 날짜였던 적이 있을 때만 말한다(기록에 있는 날짜끼리만 견줌).
 */
export function historyLines(label: '출항' | '입항', steps: HistoryStep[], current: string): { lines: string[]; reverted: boolean } {
  if (!steps.length) return { lines: [], reverted: false };
  const lines = steps.slice(-6).map((s) => {
    const diff = s.oldDate ? dayDiff(s.oldDate, s.newDate) : null;
    const dir = diff ? ` · ${Math.abs(diff)}일 ${diff > 0 ? '뒤로 밀림' : '앞당겨짐'}` : '';
    const at = shortStamp(s.at);
    return `- ${label} ${s.oldDate ? md(s.oldDate) : '?'} → ${md(s.newDate)}${at ? ` (서버 기록 ${at})` : ''}${dir}`;
  });
  if (steps.length > 6) lines.unshift(`- (${label} 변경 ${steps.length}번 중 최근 6번만)`);
  const last = steps[steps.length - 1];
  const now = current || last.newDate;
  const reverted = steps.some((s) => s.oldDate === now);
  if (current && current !== last.newDate) {
    lines.push(`- 지금 회사 기록 ${label}일(${md(current)})은 마지막 변경 기록(${md(last.newDate)})과 달라요 — 이 표에 안 남는 변경(직원이 직접 고침 등)이 있었던 것으로 보여요`);
  }
  if (reverted) lines.push(`- ⚠️ 지금 ${label}일 ${md(now)}은(는) 예전에 바뀌기 전 날짜와 같아요 — ${md(now)}(으)로 되돌아간 것으로 보여요`);
  else lines.push(`- 되돌아간 흔적 없음: 지금 ${label}일 ${md(now)}은(는) 변경 기록의 '바뀌기 전' 날짜들과 달라요`);
  return { lines, reverted };
}

/* ───────────── 전체 흐름 ───────────── */

export type FetchRows = (opts: { table: string; limit?: number; q?: string; whereCol?: string; whereVal?: string; order?: string; dir?: 'asc' | 'desc' }) => Promise<string>;

export type CheckDeps = {
  now: number;
  /** 회사 서버 표 읽기(company.fetchCompanyRows). */
  fetchRows: FetchRows;
  /** 저장된 ShipsGo 토큰('' = 연결 안 됨). 결과 글에서 지우는 데만 쓴다 — 요청은 find/get이 한다. */
  token: string;
  find: (f: SgFind) => Promise<{ shipments: SgShipment[]; more: boolean }>;
  get: (id: number) => Promise<SgShipment>;
};

export const CONNECT_HELP =
  'ShipsGo 연결 방법: ShipsGo 사이트(shipsgo.com) 로그인 → 대시보드의 "ShipsGo API"(API Tokens)에서 토큰을 만들어 복사 → 도로시 설정 → 회사·구글 → "선사 추적 (ShipsGo)"에 붙여 넣고 [저장]. 조회만 하니 볼 수만 있는 계정(Co-Worker Plus)의 토큰이면 충분해요.';

const errText = (e: unknown) => (e instanceof ShipsGoError ? e.message : 'ShipsGo 조회 중 알 수 없는 오류가 났어요.');

function companyLines(v: VoyageInfo): string[] {
  const checked = shortStamp(v.checkedAt);
  return [
    '■ 회사 기록 (회사 서버 voyages)',
    `- 출항일: ${v.dep || '없음'} (${srcLabel(v.depSrc)})`,
    `- 입항일: ${v.arr || '없음'} (${srcLabel(v.arrSrc)})`,
    `- 회사 서버가 ShipsGo를 마지막으로 확인한 시각: ${checked ? `${checked} (서버가 적은 그대로, 시간대 모름)` : '기록 없음'}`,
  ];
}

function companyOnlyVerdict(v: VoyageInfo): string {
  const src = str(v.depSrc).toLowerCase();
  if (src === 'act' && v.dep) return `회사 서버 기록으로는 ${v.dep} 출항(선사 추적·실제)이에요. 도로시가 ShipsGo에서 직접 다시 확인한 것은 아니에요.`;
  return `실제 출항 여부 확인 못 함 — 회사 기록 출항일 ${v.dep || '없음'}은(는) '${srcLabel(v.depSrc)}'이라 실제 출항의 근거가 못 돼요.`;
}

/** 한국 달력으로 오늘('YYYY-MM-DD'). 출항지는 한국이라 '날짜가 지났다'는 한국 날짜로 본다. */
const kstToday = (now: number) => new Date(now + 9 * HOUR).toISOString().slice(0, 10);

function shipmentLines(s: SgShipment, id: Ident, v: VoyageInfo, now: number): { verdict: string; lines: string[]; compare: string[] } {
  const focus = id.by === 'container_number' ? id.value : '';
  const dep = legOf(s, 'DEPA', focus);
  const arr = legOf(s, 'ARRV', focus);
  const checked = utcStampText(s.checkedAt, now);
  const updated = utcStampText(s.updatedAt, now);
  const lines = [
    `■ ShipsGo 추적 (${id.by === 'container_number' ? '컨테이너' : '부킹·B/L'} ${id.value} — ${id.from})`,
    `- 선사: ${s.carrier || '이름 없음'} · ShipsGo 상태: ${s.status}(${STATUS_KO[s.status] ?? STATUS_KO.UNKNOWN})${s.containers.length > 1 ? ` · 컨테이너 ${s.containers.length}개` : ''}`,
    ...legLines('출항', dep),
    ...legLines('입항', arr),
    `- ShipsGo가 선사를 마지막으로 확인: ${checked || '기록 없음'}${updated ? ` · 마지막으로 값이 바뀐 때: ${updated}` : ''}`,
  ];
  if (!s.containers.length) lines.push('- 이동 기록이 아직 없어요(컨테이너 목록이 비어 있음)');
  if ((s.status === 'SAILING' || s.status === 'ARRIVED' || s.status === 'DISCHARGED') && dep.containersActual === 0) {
    lines.push(`- (ShipsGo 상태는 '${STATUS_KO[s.status]}'인데 실제 출항 시각 기록은 없어요 — 실제 출항일은 말할 수 없어요)`);
  }
  const cd = compareLeg('출항', v.dep, v.depSrc, dep);
  const ca = compareLeg('입항', v.arr, v.arrSrc, arr);
  const compare = [...cd.lines, ...ca.lines];
  if (v.dep && v.dep < kstToday(now) && dep.containersActual === 0) {
    compare.push(`- ⚠️ 회사 기록 출항일 ${md(v.dep)}은(는) 지났는데(한국 날짜 기준) ShipsGo에는 실제 출항 기록이 없어요`);
  }
  return { verdict: departureVerdict(dep), lines, compare };
}

/**
 * 회사 서버 voyages에서 그 코드의 한 줄. 먼저 voyage_code 조건으로, 없거나 서버가 그 조건을 못 받으면 글자 찾기(q)로 한 번 더.
 * 어느 쪽이든 코드가 정확히 같은 줄만 쓴다(서버가 조건을 무시하고 다른 항차를 줘도 그 날짜를 쓰지 않는다).
 */
async function readVoyageRow(code: string, fetchRows: FetchRows): Promise<Record<string, unknown> | null> {
  let failed: unknown = null;
  for (const how of [{ whereCol: 'voyage_code', whereVal: code, limit: 5 }, { q: code, limit: 50 }]) {
    try {
      const hit = parseRows(await fetchRows({ table: 'voyages', ...how })).find((r) => str(r.voyage_code).toUpperCase() === code);
      if (hit) return hit;
    } catch (e) {
      failed ??= e;
    }
  }
  if (failed) throw failed;
  return null;
}

/**
 * company_departure_check 도구의 결과 글. 절대 throw하지 않는다(오류는 글로).
 * ShipsGo 요청은 최대 5번(번호로 찾기 ≤3 + 상세 ≤2), 전부 조회.
 */
export async function departureCheck(input: { voyageCode: unknown; container?: string | null; booking?: string | null }, deps: CheckDeps): Promise<string> {
  const code = normalizeVoyageCode(input.voyageCode);
  if (!code) return '항차 코드가 없거나 모양이 달라 확인하지 않았음(예: FROZEN24, DRY35). company_schedule이나 company_lookup으로 코드를 먼저 확인할 것.';
  let row: Record<string, unknown> | null = null;
  try {
    row = await readVoyageRow(code, deps.fetchRows);
  } catch (e) {
    return `[${code} 출항 확인] 회사 서버에서 항차를 읽지 못해 확인하지 못했음: ${e instanceof Error ? e.message.slice(0, 160) : '알 수 없는 오류'}`;
  }
  const v = row ? toVoyage(row) : null;
  if (!row || !v) return `[${code} 출항 확인] 회사 기록(voyages)에 ${code} 항차가 없어요. 코드를 company_schedule로 다시 확인할 것. 날짜를 짐작해서 말하지 않는다.`;

  // 일정 변경 기록(있으면). 못 읽어도 나머지는 답한다.
  let history: string[];
  try {
    const sched = parseRows(await deps.fetchRows({ table: 'kakao_sched_change', whereCol: 'voyage_id', whereVal: v.id, order: 'id', dir: 'desc', limit: 200 }))
      .map(toSchedRow)
      .filter((r): r is SchedRow => !!r && r.voyageId === v.id);
    const d = historyLines('출항', historySteps(sched, 'dep'), v.dep);
    const a = historyLines('입항', historySteps(sched, 'arr'), v.arr);
    history = d.lines.length || a.lines.length ? [...d.lines, ...a.lines] : ['- 이 항차의 변경 기록이 없어요 → 날짜가 되돌아갔는지는 이 표로 확인 못 함'];
  } catch {
    history = ['- 변경 기록을 읽지 못했어요 → 날짜가 되돌아갔는지 확인 못 함'];
  }
  const historyBlock = ['■ 일정 변경 기록 (회사 서버 kakao_sched_change — 선사 추적으로 바뀐 날짜만 적히고, 직원이 직접 고친 날짜는 안 적혀요)', ...history];

  const ids = pickIdentifiers(row, { container: input.container, booking: input.booking });
  const head = `[${code} 출항 확인] 조회만 했어요(ShipsGo에 새로 등록·수정한 것 없음).`;
  const out = (verdict: string, tracking: string[], compare: string[], notes: string[]) =>
    scrub(
      [head, `▶ ${verdict}`, '', ...companyLines(v), '', ...tracking, ...(compare.length ? ['', '■ 비교 (날짜는 각 항구 현지 달력 날짜끼리)', ...compare] : []), '', ...historyBlock, ...(notes.length ? ['', '■ 확인 못 한 것', ...notes] : [])].join('\n'),
      deps.token,
    );

  if (!deps.token) {
    return out(companyOnlyVerdict(v), ['■ ShipsGo 추적', '- ShipsGo가 연결돼 있지 않아 선사 추적은 보지 못했어요. 위 회사 기록만으로 답해요.', `- ${CONNECT_HELP}`], [], ['- 실제 출항·입항 시각(ShipsGo 미연결)']);
  }
  if (!ids.length) {
    return out(
      companyOnlyVerdict(v),
      ['■ ShipsGo 추적', '- 회사 기록에서 이 항차의 컨테이너 번호나 B/L·부킹 번호를 찾지 못해 ShipsGo를 조회하지 못했어요.', '- 사장님이 컨테이너 번호(영문 4자+숫자 7자)나 B/L 번호를 알려 주면 그 번호로 다시 확인할 수 있어요.'],
      [],
      ['- 실제 출항·입항 시각(추적할 번호 없음)'],
    );
  }

  const tracking: string[] = [];
  const misses: string[] = [];
  const compare: string[] = [];
  const notes: string[] = [];
  let verdict = '';
  try {
    for (const id of ids) {
      const found = await deps.find(id);
      const live = found.shipments.filter((s) => !s.discarded);
      if (!live.length) {
        misses.push(`- ${id.value}(${id.from}): ShipsGo 계정에 등록된 화물이 없어요${found.shipments.length ? '(보관 처리된 것만 있음)' : ''}`);
        continue;
      }
      const shown: SgShipment[] = [];
      for (const brief of live.slice(0, 2)) {
        const full = await deps.get(brief.id);
        // 요청한 번호의 화물이 맞을 때만 쓴다(다른 화물 날짜를 보여 주지 않으려고).
        if (matchesFind(full, id) && !full.discarded) shown.push(full);
        else misses.push(`- ${id.value}(${id.from}): ShipsGo가 돌려준 화물의 번호가 요청한 번호와 달라 쓰지 않았어요`);
      }
      if (!shown.length) continue;
      if (live.length > 2 || found.more) notes.push(`- ${id.value}로 등록된 화물이 더 있어요(먼저 나온 2건만 봄)`);
      for (const s of shown) {
        const r = shipmentLines(s, id, v, deps.now);
        if (!verdict) verdict = r.verdict;
        else if (verdict !== r.verdict) verdict = `같은 번호의 화물이 ${shown.length}건이고 출항 기록이 서로 달라요 — 아래를 화물별로 볼 것`;
        tracking.push(...r.lines);
        compare.push(...r.compare);
      }
      break;
    }
  } catch (e) {
    return out(companyOnlyVerdict(v), ['■ ShipsGo 추적', ...misses, `- ShipsGo 조회 실패: ${errText(e)}`], [], ['- 실제 출항·입항 시각(ShipsGo 조회 실패)']);
  }
  if (!verdict) {
    return out(
      `ShipsGo에서 이 항차 화물을 찾지 못함 → ${companyOnlyVerdict(v)}`,
      ['■ ShipsGo 추적', ...misses, '- ShipsGo는 그 계정에 등록된 화물만 보여 줘요. 도로시는 새로 등록하지 않아요(등록은 크레딧이 들어 사장님이 ShipsGo에서 직접).'],
      [],
      ['- 실제 출항·입항 시각(ShipsGo에서 화물을 찾지 못함)'],
    );
  }
  if (misses.length) tracking.push('- (먼저 찾아본 번호)', ...misses);
  notes.push('- ShipsGo 값은 ShipsGo가 선사에서 읽어 온 것이에요(선사 사이트를 도로시가 직접 본 것은 아님)', '- 회사 기록 날짜는 시간대 표시가 없어 달력 날짜로만 견줬어요');
  return out(verdict, tracking, compare, notes);
}
