/**
 * '이미 출항한 항차' 할 일 정리(순수 함수). 할 일 제목·메모에서 항차(DRY34, 냉동 17차, FROZEN17 …)를 찾고,
 * '바다마트 2차' 같은 별명은 기억 목록에서 그 별명과 항차가 같이 적힌 문장으로 풀어낸다.
 * 회사 서버(company_schedule)의 출항일이 오늘(필리핀)보다 앞이면, 출항 전 일이었던 할 일만 끝낸다.
 *
 * 조심하는 규칙(틀리게 끝내는 것보다 안 끝내는 게 낫다):
 *  - 도착·통관·배송·정산·B/L처럼 출항 '뒤'에 하는 일은 끝내지 않는다.
 *  - 할 일이 출항일 뒤에 만들어졌거나, 기한이 출항일 뒤면 끝내지 않는다.
 *  - 할 일에 항차가 여러 개면 전부 출항했을 때만 끝낸다. 별명이 애매하면(항차 둘 이상) 건너뛴다.
 */

export type ReconcileTask = { id: string; title: string; notes?: string; done: boolean; createdAt: string; dueAt?: string };
export type ReconcileMemory = { content: string };
export type Completion = { taskId: string; codes: string[]; departure: string };

const MODE: Record<string, string> = {
  DRY: 'DRY', 드라이: 'DRY',
  FROZEN: 'FROZEN', FRZ: 'FROZEN', REF: 'FROZEN', REEFER: 'FROZEN', 냉동: 'FROZEN',
  AIR: 'AIR', 항공: 'AIR',
};
// 영문 표기: DRY34, DRY 34, DRY-34차, FROZEN 17 … (뒤에 CBM·kg·박스 같은 단위가 붙으면 항차가 아니다)
const EN_RE = /(?:^|[^A-Za-z])(DRY|FROZEN|FRZ|REEFER|REF|AIR)\s*-?\s*0*(\d{1,3})(?!\d)(?!\s*(?:cbm|kg|박스|개|명|일|월|톤|ton|ft|피트|%))/gi;
// 한글 표기는 '차'가 붙어야 항차로 본다: 드라이 34차, 냉동 17차
const KO_RE = /(드라이|냉동|항공)\s*0*(\d{1,3})\s*(?:차|항차)/g;
// 별명: '바다마트 2차'처럼 [이름][숫자]차 (모드 단어가 아닌 것)
const ALIAS_RE = /([가-힣A-Za-z][가-힣A-Za-z0-9]{1,15})\s*(\d{1,3})\s*차/g;

const POST_DEPARTURE = /도착|입항|통관|배송|배달|인보이스|invoice|정산|미수|입금|수금|결제|송금|b\/?l\b|비엘|서렌더|surrender|텔렉스|telex|d\/o|하역|반출|관세|세관|클레임|파손|eta\b|출고|픽업|수령|회수|반품/i;

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** 글에서 항차 코드들(DRY34, FROZEN17 …)을 뽑는다. */
export function voyageCodes(text: string): string[] {
  const out = new Set<string>();
  if (!text) return [];
  let m: RegExpExecArray | null;
  EN_RE.lastIndex = 0;
  while ((m = EN_RE.exec(text))) out.add(`${MODE[m[1].toUpperCase()]}${Number(m[2])}`);
  KO_RE.lastIndex = 0;
  while ((m = KO_RE.exec(text))) out.add(`${MODE[m[1]]}${Number(m[2])}`);
  return [...out];
}

/** '바다마트 2차' 같은 별명들(공백 없앤 소문자: '바다마트2차'). 항차 모드 단어는 뺀다. */
export function aliasPhrases(text: string): string[] {
  const out = new Set<string>();
  if (!text) return [];
  let m: RegExpExecArray | null;
  ALIAS_RE.lastIndex = 0;
  while ((m = ALIAS_RE.exec(text))) {
    const word = m[1];
    if (MODE[word.toUpperCase()] || MODE[word]) continue;
    if (/^(?:dry|frozen|frz|reef|ref|air)/i.test(word)) continue; // DRY34차처럼 붙여 쓴 것
    out.add(norm(`${word}${Number(m[2])}차`));
  }
  return [...out];
}

/** 별명 하나를 기억 목록으로 풀어낸다: 그 별명이 있는 문장(쉼표·마침표 단위)에 항차가 딱 하나면 그 항차. */
export function resolveAlias(alias: string, memories: ReconcileMemory[]): string | null {
  const found = new Set<string>();
  for (const mem of memories ?? []) {
    const content = typeof mem?.content === 'string' ? mem.content : '';
    if (!content || !norm(content).includes(alias)) continue;
    for (const clause of content.split(/[,.;\n·/]|그리고/)) {
      if (!norm(clause).includes(alias)) continue;
      for (const c of voyageCodes(clause)) found.add(c);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

/** 할 일 하나가 가리키는 항차들. 직접 쓴 항차가 있으면 그것, 없으면 별명을 기억으로 푼 것. 못 풀면 []. */
export function taskVoyages(task: ReconcileTask, memories: ReconcileMemory[]): string[] {
  const text = `${task.title ?? ''} ${task.notes ?? ''}`;
  const direct = voyageCodes(text);
  if (direct.length) return direct;
  const aliases = aliasPhrases(text);
  if (!aliases.length) return [];
  const codes: string[] = [];
  for (const a of aliases) {
    const c = resolveAlias(a, memories);
    if (!c) return []; // 하나라도 못 풀면 건너뛴다
    codes.push(c);
  }
  return [...new Set(codes)];
}

/** 필리핀 날짜 YYYY-MM-DD(ISO 시각 문자열 → 그 순간의 마닐라 날짜). */
function manilaDateOf(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600_000).toISOString().slice(0, 10) : '';
}

/**
 * 끝내도 되는 할 일들을 고른다. departures: 항차코드 → 출항일(YYYY-MM-DD, 서버값). today: 필리핀 오늘.
 * 출항일이 오늘보다 앞(어제 이전)인 항차만 '출항함'으로 본다.
 */
export function decideCompletions(
  tasks: ReconcileTask[],
  memories: ReconcileMemory[],
  departures: Map<string, string>,
  today: string,
): Completion[] {
  const out: Completion[] = [];
  for (const t of tasks ?? []) {
    if (!t || t.done || !t.id) continue;
    const text = `${t.title ?? ''} ${t.notes ?? ''}`;
    if (POST_DEPARTURE.test(text)) continue;
    const codes = taskVoyages(t, memories);
    if (!codes.length) continue;
    const dates = codes.map((c) => departures.get(c) ?? '');
    if (dates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || d >= today)) continue; // 모르거나 아직 출항 전
    const departure = dates.sort().slice(-1)[0]; // 가장 늦은 출항일
    const created = manilaDateOf(t.createdAt);
    if (!created || created > departure) continue; // 출항 뒤에 만든 할 일은 출항 뒤의 일일 수 있다
    if (t.dueAt) {
      const due = manilaDateOf(t.dueAt);
      if (due && due > departure) continue;
    }
    out.push({ taskId: t.id, codes, departure });
  }
  return out;
}

/** 할 일들에서 서버에 물어볼 항차 코드 목록(중복 없이, 최대 n개). */
export function codesToLookup(tasks: ReconcileTask[], memories: ReconcileMemory[], n = 8): string[] {
  const out = new Set<string>();
  for (const t of tasks ?? []) {
    if (!t || t.done) continue;
    if (POST_DEPARTURE.test(`${t.title ?? ''} ${t.notes ?? ''}`)) continue;
    for (const c of taskVoyages(t, memories)) {
      out.add(c);
      if (out.size >= n) return [...out];
    }
  }
  return [...out];
}

/** 서버 voyage 조회 응답에서 출항일(YYYY-MM-DD)을 읽는다. 미등록·빈 값이면 ''. */
export function departureFromLookup(payload: unknown): string {
  const o = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!o || o.found !== true) return '';
  const v = o.voyage && typeof o.voyage === 'object' ? (o.voyage as Record<string, unknown>) : null;
  const d = v ? String(v.departure_date ?? '') : '';
  const m = d.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}
