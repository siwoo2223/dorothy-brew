/**
 * 선적 역산 플래너: 출항일(ETD) 또는 마감일에서 거꾸로, 주말·공휴일을 빼고 "언제까지 작업·반입·
 * 서류를 해야 하는지" 영업일로 계산해 안내한다. 마감일이나 작업 시작일만 알려 주면, 저장된 선사 스케줄
 * (Sailing)과 KF 자체 항차 중에서 그 작업을 마치고 실을 수 있는 '제일 빠른 배'를 골라 준다.
 * 냉동(리퍼)/드라이도 구분해 알려 준다(KF 항차는 FROZEN=냉동, DRY=드라이).
 *
 * ⚠ 공휴일은 아래 KR_HOLIDAYS(정부 월력요항 보도 기준, 2026~2028)로 거르되, 결과에 '건너뛴 날'을 항상
 * 보여줘서 사장이 틀린 공휴일을 바로잡을 수 있게 한다(extraHolidays로 추가·보정 가능). 2029년 이후 날짜는
 * 공휴일 정보가 없다고 결과에 밝힌다(주말만 뺀다).
 *
 * 이 파일의 계산 함수는 순수 함수다(네트워크·저장소 없음). 데이터를 모으는 planContext()만 비동기다.
 */
import type { Sailing } from './types';

// 한국 공휴일(관공서 공휴일 + 대체공휴일). 2026년부터 노동절(5/1)·제헌절(7/17)이 공휴일이 되어 넣었고,
// 현충일은 대체공휴일 대상이 아니다. 출처: 우주항공청 2027 월력요항 보도, 한국천문연구원 음력 자료(2028).
// 틀리면 사장 확인 후 보정(extra_holidays).
const KR_HOLIDAYS = new Set<string>([
  // 2026
  '2026-01-01',
  '2026-02-16', '2026-02-17', '2026-02-18', // 설 연휴
  '2026-03-01', '2026-03-02', // 삼일절(+대체)
  '2026-05-01', '2026-05-05', // 노동절·어린이날
  '2026-05-24', '2026-05-25', // 부처님오신날(+대체)
  '2026-06-03', '2026-06-06', // 지방선거·현충일
  '2026-07-17', // 제헌절
  '2026-08-15', '2026-08-17', // 광복절(+대체)
  '2026-09-24', '2026-09-25', '2026-09-26', // 추석 연휴
  '2026-10-03', '2026-10-05', '2026-10-09', // 개천절(+대체)·한글날
  '2026-12-25',
  // 2027
  '2027-01-01',
  '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', // 설 연휴(+대체)
  '2027-03-01',
  '2027-05-01', '2027-05-03', '2027-05-05', '2027-05-13', // 노동절(+대체)·어린이날·부처님오신날
  '2027-06-06', // 현충일(일요일, 대체 없음)
  '2027-07-17', '2027-07-19', // 제헌절(+대체)
  '2027-08-15', '2027-08-16', // 광복절(+대체)
  '2027-09-14', '2027-09-15', '2027-09-16', // 추석 연휴
  '2027-10-03', '2027-10-04', '2027-10-09', '2027-10-11', // 개천절(+대체)·한글날(+대체)
  '2027-12-25', '2027-12-27', // 성탄절(+대체)
  // 2028
  '2028-01-01',
  '2028-01-26', '2028-01-27', '2028-01-28', // 설 연휴
  '2028-03-01',
  '2028-04-12', // 국회의원 선거
  '2028-05-01', '2028-05-02', '2028-05-05', // 노동절·부처님오신날·어린이날
  '2028-06-06',
  '2028-07-17', // 제헌절
  '2028-08-15',
  '2028-10-02', '2028-10-03', '2028-10-04', '2028-10-05', // 추석 연휴(개천절과 겹쳐 10/5 대체)
  '2028-10-09',
  '2028-12-25',
]);
/** 위 표가 다루는 마지막 해. 이후 날짜는 공휴일을 모른다고 알린다. */
export const HOLIDAY_TABLE_LAST_YEAR = 2028;

const pad = (n: number) => String(n).padStart(2, '0');
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const label = (iso: string) => {
  const d = new Date(iso + 'T00:00:00');
  return `${iso.slice(5).replace('-', '/')}(${WD[d.getDay()]})`;
};

/** 필리핀(마닐라, UTC+8, 서머타임 없음) 기준 오늘 날짜 YYYY-MM-DD. 폰 시간대와 상관없이 맞다. */
export function manilaToday(now = Date.now()): string {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
}

function holidaySet(extra?: string[]): Set<string> {
  if (!extra?.length) return KR_HOLIDAYS;
  const s = new Set(KR_HOLIDAYS);
  for (const e of extra) if (ISO_RE.test(e)) s.add(e);
  return s;
}

const isOff = (d: Date, hol: Set<string>) => d.getDay() === 0 || d.getDay() === 6 || hol.has(toIso(d));

/** anchor(YYYY-MM-DD)에서 n 영업일 이동한 날(음수면 과거). 주말·공휴일은 세지 않는다. */
export function addWorkdays(anchorIso: string, n: number, extra?: string[]): string {
  const hol = holidaySet(extra);
  const d = new Date(anchorIso + 'T00:00:00');
  if (n === 0) return toIso(d);
  const step = n > 0 ? 1 : -1;
  let left = Math.abs(n);
  while (left > 0) {
    d.setDate(d.getDate() + step);
    if (!isOff(d, hol)) left--;
  }
  return toIso(d);
}

/** 그날이 쉬는 날이면 다음 영업일, 아니면 그날. */
export function onOrNextWorkday(iso: string, extra?: string[]): string {
  const hol = holidaySet(extra);
  const d = new Date(iso + 'T00:00:00');
  for (let guard = 0; guard < 30 && isOff(d, hol); guard++) d.setDate(d.getDate() + 1);
  return toIso(d);
}

const dayBefore = (iso: string) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() - 1);
  return toIso(d);
};

/** a..b 사이에 낀 '건너뛴 날'(주말·공휴일)을 사람이 읽기 좋게 나열(최대 10개). */
function skippedBetween(aIso: string, bIso: string, extra?: string[]): string[] {
  const hol = holidaySet(extra);
  const out: string[] = [];
  const [lo, hi] = aIso <= bIso ? [aIso, bIso] : [bIso, aIso];
  const d = new Date(lo + 'T00:00:00');
  const end = new Date(hi + 'T00:00:00');
  while (d <= end && out.length < 10) {
    if (isOff(d, hol)) {
      const wknd = d.getDay() === 0 || d.getDay() === 6;
      out.push(`${label(toIso(d))}${wknd ? '' : ' 공휴일'}`);
    }
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export type PlanInput = {
  etd?: string;        // 출항일 YYYY-MM-DD
  cutoff?: string;     // 마감일 YYYY-MM-DD (반입/작업 마감)
  start?: string;      // 작업 시작 가능일 YYYY-MM-DD (마감·출항 모두 모를 때 '제일 빠른 배' 계산용)
  workDays?: number;   // 작업 소요 영업일(기본 1)
  container?: 'reefer' | 'dry' | null;
  port?: string;       // 출발항(부산/인천) 거르기. 없으면 전부.
  extraHolidays?: string[];
};

/** KF 자체 항차(company_schedule): 코드·모드(DRY/FROZEN/AIR)·출항일. */
export type KfVoyage = { code: string; mode: string; route?: string; departure: string; arrival?: string };

/** 플래너가 참고하는 데이터. 없으면 비워 둔다(그럼 날짜 계산만 한다). */
export type PlanContext = { sailings?: Sailing[]; voyages?: KfVoyage[]; today?: string };

const s = (v: unknown): string => (v == null ? '' : String(v)).trim();
const ymd = (v: unknown): string => {
  const m = s(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
};

/** company_schedule(voyages)나 company_attention(departing_this_week) 응답에서 항차 목록을 뽑는다. 모양이 달라도 죽지 않는다. */
export function parseKfVoyages(payload: unknown): KfVoyage[] {
  const out: KfVoyage[] = [];
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  for (const key of ['voyages', 'departing_this_week']) {
    const arr = obj[key];
    if (!Array.isArray(arr)) continue;
    for (const r of arr as Record<string, unknown>[]) {
      if (!r || typeof r !== 'object') continue;
      const code = s(r.voyage_code).toUpperCase();
      const departure = ymd(r.departure_date);
      if (!code || !departure) continue;
      const mode = (s(r.mode) || (code.match(/^[A-Z]+/)?.[0] ?? '')).toUpperCase();
      out.push({ code, mode, route: s(r.route) || undefined, departure, arrival: ymd(r.arrival_date) || undefined });
    }
  }
  // 같은 항차가 두 응답에 다 있으면 하나만.
  const seen = new Set<string>();
  return out.filter((v) => (seen.has(v.code) ? false : (seen.add(v.code), true)));
}

const containerOfMode = (mode: string): 'reefer' | 'dry' | null => (/FROZEN|REEFER|REF/.test(mode) ? 'reefer' : /DRY/.test(mode) ? 'dry' : null);

/** KF 항차 종류: FROZEN=냉동, DRY=드라이, AIR=항공. 모르면 null. */
export function kfVoyageKind(mode: string): 'frozen' | 'dry' | 'air' | null {
  const m = String(mode ?? '').toUpperCase();
  return /FROZEN|REEFER|REF/.test(m) ? 'frozen' : /DRY/.test(m) ? 'dry' : /AIR/.test(m) ? 'air' : null;
}

/**
 * KF 항차에 실으려면 김포 입고가 끝나야 하는 날(마감). 해상(냉동·드라이)은 출항 2영업일 전(반입마감 기준, 위 역산과 같은 규칙),
 * 항공은 출항 당일(수 14시 마감·출항 — wiki/운송/항공-주간-스케줄). 서버 항차에 마감일 칸이 오면 그것이 먼저.
 */
export function kfVoyageCutoff(v: Pick<KfVoyage, 'mode' | 'departure'> & { cutoff?: string }, extra?: string[]): string {
  if (v.cutoff && ISO_RE.test(v.cutoff)) return v.cutoff;
  return kfVoyageKind(v.mode) === 'air' ? v.departure : addWorkdays(v.departure, -2, extra);
}
const containerName = (c: 'reefer' | 'dry' | null) => (c === 'reefer' ? '냉동(리퍼)' : c === 'dry' ? '드라이' : '');

export type SailingPick = { sailing: Sailing; cut: string; cutKnown: boolean; tight: boolean };

/**
 * 작업이 workDone(YYYY-MM-DD)에 끝날 때 실을 수 있는 선편을 출항 빠른 순으로 고른다.
 * 기준: 반입마감(CY, 없으면 서류마감, 둘 다 없으면 '출항 2영업일 전' 추정)이 workDone 이후(같은 날 포함)이고
 * 출항일이 오늘 이후인 것. port가 있으면 출발항이 그 이름을 포함하는 것만.
 */
export function pickSailings(workDone: string, sailings: Sailing[], today: string, opts: { port?: string; extra?: string[]; max?: number } = {}): SailingPick[] {
  const port = s(opts.port);
  const out: SailingPick[] = [];
  for (const sl of sailings ?? []) {
    if (!sl || !ISO_RE.test(sl.etd ?? '')) continue;
    const etd = sl.etd as string;
    if (etd < today || etd <= workDone) continue;
    if (port && !(sl.from ?? '').includes(port)) continue;
    const known = ISO_RE.test(sl.cyCutoff ?? '') ? (sl.cyCutoff as string) : ISO_RE.test(sl.docCutoff ?? '') ? (sl.docCutoff as string) : '';
    const cut = known || addWorkdays(etd, -2, opts.extra);
    if (cut < workDone) continue;
    out.push({ sailing: sl, cut, cutKnown: !!known, tight: cut === workDone });
  }
  out.sort((a, b) => (a.sailing.etd as string).localeCompare(b.sailing.etd as string) || a.cut.localeCompare(b.cut));
  // 같은 선사·항차가 겹쳐 있으면 하나만.
  const seen = new Set<string>();
  return out
    .filter((p) => {
      const k = `${p.sailing.carrier}|${p.sailing.voyageNo || p.sailing.vessel || ''}|${p.sailing.etd}`.toLowerCase();
      return seen.has(k) ? false : (seen.add(k), true);
    })
    .slice(0, opts.max ?? 3);
}

/** KF 항차 중 workDone에 작업을 마치고 실을 수 있는 제일 빠른 것(냉동/드라이별 하나씩, 컨테이너를 알면 그것만). */
export function pickKfVoyages(workDone: string, voyages: KfVoyage[], today: string, container: 'reefer' | 'dry' | null, extra?: string[]): KfVoyage[] {
  const want: ('reefer' | 'dry')[] = container ? [container] : ['dry', 'reefer'];
  const out: KfVoyage[] = [];
  for (const c of want) {
    const best = (voyages ?? [])
      .filter((v) => containerOfMode(v.mode) === c && ISO_RE.test(v.departure) && v.departure >= today && v.departure > workDone)
      .filter((v) => kfVoyageCutoff(v, extra) >= workDone)
      .sort((a, b) => a.departure.localeCompare(b.departure))[0];
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.departure.localeCompare(b.departure));
}

function sailingLine(p: SailingPick, i: number): string {
  const sl = p.sailing;
  const name = [sl.carrier, sl.vessel, sl.voyageNo].filter(Boolean).join(' ');
  const route = [sl.from, sl.to].filter(Boolean).join('→');
  const route2 = sl.transship === true ? '환적(T/S)' : sl.transship === false ? '직항' : '';
  const transit = sl.transitDays ? `${sl.transitDays}일` : '';
  const tail = [route2, transit].filter(Boolean).join(' ');
  return (
    `${i + 1}) ${name}${route ? ` · ${route}` : ''}\n` +
    `   반입마감 ${label(p.cut)}${p.cutKnown ? '' : '(추정: 출항 2영업일 전)'} · 출항 ${label(sl.etd as string)}` +
    (tail ? ` · ${tail}` : '') +
    (sl.eta && ISO_RE.test(sl.eta) ? ` · 도착 ${label(sl.eta)}` : '') +
    (p.tight ? '\n   ⚠ 작업 끝나는 날이 마감일이라 빠듯해요.' : '')
  );
}

const kfLine = (v: KfVoyage) =>
  `• ${v.code} ${label(v.departure)} 출항${v.route ? ` · ${v.route}` : ''} → ${containerName(containerOfMode(v.mode)) || v.mode} 컨테이너`;

/** 역산 플랜을 사람이 읽는 한국어 안내로 만든다. ctx가 있으면 실제 스케줄에서 배를 골라 준다. */
export function planShipment(input: PlanInput, ctx: PlanContext = {}): string {
  const workDays = Math.max(1, Math.round(Number.isFinite(input.workDays) ? (input.workDays as number) : 1));
  const extra = input.extraHolidays;
  const today = ctx.today && ISO_RE.test(ctx.today) ? ctx.today : manilaToday();
  const sailings = ctx.sailings ?? [];
  const voyages = ctx.voyages ?? [];
  const lines: string[] = [];
  let container = input.container ?? null;
  let containerFrom = '';
  const touched: string[] = []; // 계산에 쓴 날짜들(공휴일 표 범위 확인용)

  if (input.etd && ISO_RE.test(input.etd)) {
    const etd = input.etd;
    // 그날 출항하는 저장된 선편이 딱 하나면, 그 배의 실제 마감을 쓴다.
    const same = sailings.filter((x) => x?.etd === etd && (!input.port || (x.from ?? '').includes(input.port)));
    const one = same.length === 1 ? same[0] : null;
    const realCy = one && ISO_RE.test(one.cyCutoff ?? '') ? (one.cyCutoff as string) : '';
    const realDoc = one && ISO_RE.test(one.docCutoff ?? '') ? (one.docCutoff as string) : '';
    const doc = realDoc || addWorkdays(etd, -3, extra); // 서류마감: 출항 3영업일 전
    const cy = realCy || addWorkdays(etd, -2, extra); // 반입마감: 출항 2영업일 전
    const workDone = cy; // 작업은 반입마감까지 끝나야 한다
    const workDoneSafe = addWorkdays(cy, -1, extra); // 여유: 하루 더 일찍
    const workStart = addWorkdays(workDone, -(workDays - 1), extra);
    touched.push(etd, doc, workStart);
    // KF 항차가 그날 출항하면 컨테이너 종류를 거기서 읽는다(하나일 때만).
    if (!container) {
      const kf = voyages.filter((v) => v.departure === etd && containerOfMode(v.mode));
      if (kf.length === 1) {
        container = containerOfMode(kf[0].mode);
        containerFrom = ` (KF ${kf[0].code} 기준)`;
      }
    }
    lines.push(`🚢 출항(ETD): ${label(etd)}`);
    if (one) {
      const name = [one.carrier, one.vessel, one.voyageNo].filter(Boolean).join(' ');
      const route2 = one.transship === true ? '환적(T/S)' : one.transship === false ? '직항' : '';
      lines.push(`• 배: ${name}${route2 ? ` · ${route2}` : ''}${one.transitDays ? ` ${one.transitDays}일` : ''}`);
    } else if (same.length > 1) {
      lines.push(`• 그날 출항하는 배가 ${same.length}척이에요: ${same.map((x) => [x.carrier, x.vessel].filter(Boolean).join(' ')).join(', ')} — 마감은 일반 기준으로 계산했어요.`);
    }
    lines.push(`• 서류마감: ${label(doc)}${realDoc ? ' (선사 스케줄 기준)' : ' (출항 3영업일 전)'}`);
    lines.push(`• 반입마감(CY): ${label(cy)}${realCy ? ' (선사 스케줄 기준)' : ' (출항 2영업일 전)'}`);
    lines.push(workDays > 1
      ? `• 작업: ${label(workStart)} 시작 → ${label(workDone)} 완료 (약 ${workDays}영업일, 늦어도 반입마감일 / 여유 있게는 ${label(workDoneSafe)})`
      : `• 작업: ${label(workDone)}까지 완료 (늦어도 반입마감일 / 여유 있게는 ${label(workDoneSafe)})`);
    lines.push(`\n(주말·공휴일 제외 역산) 건너뛴 날: ${skippedBetween(workStart, dayBefore(etd), extra).join(', ') || '없음'}`);
  } else {
    // 마감일(=작업이 끝나야 하는 날)을 알거나, 작업 시작일(없으면 오늘)부터 계산해 제일 빠른 배를 고른다.
    let workDone: string;
    let workStart: string;
    if (input.cutoff && ISO_RE.test(input.cutoff)) {
      workDone = input.cutoff;
      workStart = addWorkdays(workDone, -(workDays - 1), extra);
      lines.push(`⏰ 작업 마감: ${label(workDone)}`);
      lines.push(workDays > 1
        ? `• 작업: ${label(workStart)} 시작 → ${label(workDone)}까지 완료 (약 ${workDays}영업일)`
        : `• 작업: ${label(workDone)}까지 완료`);
      if (workStart < today) lines.push(`• ⚠ 시작일(${label(workStart)})이 이미 지났어요. 오늘 시작하면 ${label(addWorkdays(onOrNextWorkday(today, extra), workDays - 1, extra))}에 끝나요.`);
    } else {
      const startRaw = input.start && ISO_RE.test(input.start) ? input.start : today;
      workStart = onOrNextWorkday(startRaw, extra);
      workDone = addWorkdays(workStart, workDays - 1, extra);
      lines.push(`🛠 작업: ${label(workStart)} 시작 → ${label(workDone)} 완료 (약 ${workDays}영업일${input.start ? '' : ', 오늘 시작 기준'})`);
    }
    touched.push(workStart, workDone);

    const picks = pickSailings(workDone, sailings, today, { port: input.port, extra });
    if (picks.length) {
      lines.push(`\n🚢 실을 수 있는 제일 빠른 배 (반입마감이 ${label(workDone)} 이후):`);
      picks.forEach((p, i) => {
        lines.push(sailingLine(p, i));
        touched.push(p.sailing.etd as string);
      });
      const best = picks[0];
      lines.push(`→ 추천: ${[best.sailing.carrier, best.sailing.vessel].filter(Boolean).join(' ')} ${label(best.sailing.etd as string)} 출항. 서류는 ${label(addWorkdays(best.sailing.etd as string, -3, extra))}(출항 3영업일 전)까지 준비하세요.`);
    } else if (sailings.length) {
      lines.push(`\n🚢 저장된 선사 스케줄 중에는 ${label(workDone)} 이후에 반입마감이 남은 배가 없어요. 스케줄을 갱신하면 다시 찾아볼게요.`);
    } else {
      lines.push('\n🚢 저장된 선사 스케줄이 없어서 배는 고르지 못했어요(출항 스케줄 화면이 비어 있어요).');
    }

    const kf = pickKfVoyages(workDone, voyages, today, container, extra);
    if (kf.length) {
      lines.push(`\n📦 KF 다음 항차 (작업 끝나고 실을 수 있는 것):`);
      for (const v of kf) {
        lines.push(kfLine(v));
        touched.push(v.departure);
      }
      if (!container && kf.length === 1) {
        container = containerOfMode(kf[0].mode);
        containerFrom = ` (KF ${kf[0].code} 기준)`;
      }
    }
    lines.push(`\n(주말·공휴일 제외 계산) 건너뛴 날: ${skippedBetween(workStart, workDone, extra).join(', ') || '없음'}`);
  }

  if (container) {
    lines.push(
      container === 'reefer'
        ? `\n❄️ 컨테이너: 냉동(리퍼)${containerFrom} — 전원(플러그인)·사전 예냉이 필요해, 반입·세팅을 드라이보다 하루쯤 더 일찍 잡는 게 안전해요.`
        : `\n📦 컨테이너: 드라이${containerFrom} — 일반 상온 화물.`,
    );
  }
  const beyond = touched.some((d) => ISO_RE.test(d) && Number(d.slice(0, 4)) > HOLIDAY_TABLE_LAST_YEAR);
  if (beyond) lines.push(`\n⚠ ${HOLIDAY_TABLE_LAST_YEAR + 1}년 이후 한국 공휴일은 앱에 아직 없어요. 주말만 빼고 계산했어요.`);
  lines.push('\n※ 공휴일은 앱에 넣어 둔 한국 공휴일 기준이에요. 틀리면 알려주시면 바로잡아 다시 계산할게요.');
  return lines.join('\n');
}

/**
 * 플래너에 넘길 실제 데이터: 폰에 저장된 선사 스케줄 + (회사 서버가 연결돼 있으면) KF 항차.
 * 하나가 실패해도 나머지로 계속한다. 무거운 모듈은 여기서만 불러와 계산 함수는 순수하게 둔다.
 */
export async function planContext(): Promise<PlanContext> {
  const ctx: PlanContext = { today: manilaToday() };
  try {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const raw = await AsyncStorage.getItem('dorothy.sailings');
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    ctx.sailings = Array.isArray(arr) ? (arr as Sailing[]) : [];
  } catch {
    ctx.sailings = [];
  }
  try {
    const company = await import('./company');
    if (company.companyConfigured()) {
      const [all, soon] = await Promise.all([
        company.fetchCompanyVoyages().catch(() => ''),
        company.fetchCompanyAttention().catch(() => ''),
      ]);
      const parse = (t: string) => {
        try {
          return t ? parseKfVoyages(JSON.parse(t)) : [];
        } catch {
          return [];
        }
      };
      // 이번 주 출항(attention)을 먼저: 항차 목록(voyages)은 서버가 60개까지만 줘서 빠질 수 있다.
      const seen = new Set<string>();
      ctx.voyages = [...parse(soon), ...parse(all)].filter((v) => (seen.has(v.code) ? false : (seen.add(v.code), true)));
    }
  } catch {
    // 회사 서버가 없어도 선사 스케줄만으로 계산한다.
  }
  return ctx;
}
