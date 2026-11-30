// 배 일정(출항·입항일) 변경 알림. 회사 서버가 선사 추적(ShipsGo)으로 바뀐 날짜를 송장마다 한 줄씩 남기는 표
// kakao_sched_change(shipment_id, voyage_id, field dep|arr, old_date, new_date, applied, created_at)를 읽어,
// 항차·출입항·새 날짜별로 묶고 그 항차(voyages)의 날짜 출처(*_src)를 붙여 한 줄씩 만든다.
// 고객에게는 아무것도 보내지 않는다 — 안내는 KF 카톡 안내 화면에서 사람이 한다.
//
// 위쪽은 순수 함수(node 테스트), 아래 checkScheduleChanges만 AsyncStorage·회사 서버를 쓴다(백그라운드 작업에서 부름).
// 저장 칸(앱 store가 쓰지 않는 이 모듈만의 칸): 'dorothy.schedChange.seen' 본 줄 id, 'dorothy.schedChange.recent'
// 최근에 올린 줄(아침 브리핑의 '최근 24시간 일정 변경'), 'dorothy.schedChange.last' 마지막 확인 시각.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SEEN_KEY = 'dorothy.schedChange.seen';
export const RECENT_KEY = 'dorothy.schedChange.recent';
const LAST_KEY = 'dorothy.schedChange.last';
const MAX_SEEN = 2000;
const MAX_GROUPS = 6;
const DAY = 24 * 60 * 60 * 1000;

export type SchedRow = { id: string; shipmentId: string; voyageId: string; field: 'dep' | 'arr'; oldDate: string; newDate: string; applied: number; createdAt: string };
export type VoyageInfo = { id: string; code: string; dep: string; arr: string; depSrc: string | null; arrSrc: string | null; checkedAt: string };
export type SchedGroup = {
  key: string;
  voyageId: string;
  field: 'dep' | 'arr';
  newDate: string;
  oldDates: string[];
  /** 영향받는 화물(송장) 수 — 줄 하나가 송장 하나. */
  shipments: number;
  /** applied=0: 서버에 아직 안내(또는 빼기) 표시가 없는 줄. */
  pending: number;
  /** applied=1: 안내했거나 뺀 줄. */
  handled: number;
  rowIds: string[];
  latestAt: string;
};
export type RecentChange = { at: string; line: string };

const str = (v: unknown) => (v == null ? '' : String(v).trim());
const ymd = (v: unknown) => str(v).slice(0, 10);

/** 회사 서버 rows 응답(JSON 글)에서 행 배열만. 모양이 이상하면 빈 배열. */
export function parseRows(text: string): Record<string, unknown>[] {
  try {
    const j = JSON.parse(text) as unknown;
    const o = j as { rows?: unknown; data?: unknown };
    const rows = o?.rows ?? o?.data ?? (Array.isArray(j) ? j : []);
    return Array.isArray(rows) ? rows.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object') : [];
  } catch {
    return [];
  }
}

/** kakao_sched_change 한 행 → SchedRow(모르는 모양이면 null). */
export function toSchedRow(r: Record<string, unknown>): SchedRow | null {
  const field = str(r.field).toLowerCase();
  const id = str(r.id);
  const voyageId = str(r.voyage_id);
  const newDate = ymd(r.new_date);
  if (!id || !voyageId || (field !== 'dep' && field !== 'arr') || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return null;
  const applied = Number(r.applied);
  return { id, shipmentId: str(r.shipment_id), voyageId, field, oldDate: ymd(r.old_date), newDate, applied: Number.isFinite(applied) ? applied : 0, createdAt: str(r.created_at) };
}

/** voyages 한 행 → VoyageInfo. *_src 칸이 없는 서버면 src는 null(→ '출처 모름'). */
export function toVoyage(r: Record<string, unknown>): VoyageInfo | null {
  const id = str(r.id);
  if (!id) return null;
  const src = (k: string) => (k in r && r[k] != null && str(r[k]) ? str(r[k]).toLowerCase() : null);
  return { id, code: str(r.voyage_code), dep: ymd(r.departure_date), arr: ymd(r.arrival_date), depSrc: src('departure_date_src'), arrSrc: src('arrival_date_src'), checkedAt: str(r.shipsgo_checked_at) };
}

/**
 * 아직 안 본 줄이 있는 묶음만(항차+출입항+새 날짜). 서버가 접어 둔 줄(applied=2: 그 사이 날짜가 또 바뀌었거나
 * 되돌아가 더는 맞지 않음)은 세지 않는다. 최근 것 먼저.
 */
export function groupChanges(rows: SchedRow[], seen: Iterable<string>): SchedGroup[] {
  const done = new Set(seen);
  const map = new Map<string, SchedGroup & { ships: Set<string>; fresh: boolean }>();
  for (const r of rows) {
    if (r.applied === 2) continue;
    const key = `${r.voyageId}|${r.field}|${r.newDate}`;
    let g = map.get(key);
    if (!g) {
      g = { key, voyageId: r.voyageId, field: r.field, newDate: r.newDate, oldDates: [], shipments: 0, pending: 0, handled: 0, rowIds: [], latestAt: '', ships: new Set(), fresh: false };
      map.set(key, g);
    }
    if (r.oldDate && !g.oldDates.includes(r.oldDate)) g.oldDates.push(r.oldDate);
    g.ships.add(r.shipmentId || `row${r.id}`);
    if (r.applied === 1) g.handled++;
    else g.pending++;
    g.rowIds.push(r.id);
    if (r.createdAt > g.latestAt) g.latestAt = r.createdAt;
    if (!done.has(r.id)) g.fresh = true;
  }
  return [...map.values()]
    .filter((g) => g.fresh)
    .map(({ ships, fresh: _fresh, ...g }) => ({ ...g, oldDates: g.oldDates.sort(), shipments: ships.size }))
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt));
}

/** 날짜 출처 이름. 서버 값: act=선사 추적(실제), est=선사 추적(예정), manual=수동 입력. 칸이 없거나 모르는 값이면 '출처 모름'. */
export function srcLabel(src: string | null | undefined): string {
  const s = str(src).toLowerCase();
  if (s === 'act') return '선사 추적·실제';
  if (s === 'est') return '선사 추적·예정';
  if (s === 'manual') return '수동 입력';
  return '출처 모름';
}

/** 'YYYY-MM-DD' → 'M/D'. */
export function md(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? `${Number(m[2])}/${Number(m[3])}` : d || '?';
}

/** 서버 시각 글('2026-11-30 10:05:00') → '11/30 10:05'(서버가 적은 그대로, 시간대 바꾸지 않음). */
export function shortStamp(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
  return m ? `${Number(m[2])}/${Number(m[3])} ${m[4]}:${m[5]}` : '';
}

/** 묶음 한 줄: 'DRY35 출항 12/3 → 12/5 (선사 추적·예정, 11/30 10:00 확인) · 화물 7건 · KF 안내 대기 7건'. */
export function changeLine(g: SchedGroup, v: VoyageInfo | undefined): string {
  const name = v?.code || `항차 #${g.voyageId}`;
  const what = g.field === 'dep' ? '출항' : '입항';
  const from = g.oldDates.length ? g.oldDates.map(md).join('·') : '?';
  const src = srcLabel(g.field === 'dep' ? v?.depSrc : v?.arrSrc);
  const checked = v ? shortStamp(v.checkedAt) : '';
  const cur = v ? (g.field === 'dep' ? v.dep : v.arr) : '';
  const parts = [
    `${name} ${what} ${from} → ${md(g.newDate)} (${v ? src : '항차 정보 못 읽음'}${checked ? `, ${checked} 확인` : ''})`,
    cur && cur !== g.newDate ? `지금 항차 일정은 ${md(cur)}` : '',
    `화물 ${g.shipments}건`,
    g.pending ? `KF 안내 대기 ${g.pending}건` : '',
    g.handled ? `안내함(또는 뺌) ${g.handled}건` : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

/** 대화에 올릴 글. 무엇을 근거로 했는지와 확인 못 한 것을 함께 적는다. */
export function changeTurnText(lines: string[], more = 0): string {
  return [
    '🚢 배 일정이 바뀌었어요',
    ...lines.map((l) => `• ${l}`),
    more > 0 ? `• 그 밖에 ${more}건 더` : '',
    '',
    '회사 서버의 일정 변경 안내 표(kakao_sched_change) 기준이에요. 서버는 선사 추적으로 바뀐 날짜만 이 표에 적고(직원이 직접 고친 날짜는 안 적어요), 입고·출항 단계 화물이 있는 배만 봐요 — 선사 추적 변경이 전부 여기 들어오는지는 확인 못 했어요.',
    '고객 안내는 도로시가 보내지 않아요. KF 카톡 안내 화면에서 확인해 주세요.',
  ]
    .filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''))
    .join('\n');
}

/** 본 줄 id를 더한다(최근 MAX_SEEN개만). */
export function addSeen(seen: string[], ids: string[]): string[] {
  const out = [...seen.filter((x) => typeof x === 'string')];
  const have = new Set(out);
  for (const id of ids) if (!have.has(id)) { out.push(id); have.add(id); }
  return out.slice(-MAX_SEEN);
}

/** 최근 24시간 안에 올린 일정 변경 줄(아침 브리핑용). */
export function recentLines(recent: RecentChange[], now = Date.now()): string[] {
  return (Array.isArray(recent) ? recent : [])
    .filter((r) => r && typeof r.line === 'string' && now - Date.parse(r.at) <= DAY && now - Date.parse(r.at) >= 0)
    .map((r) => r.line);
}

/** 마닐라 시각 'YYYY-MM-DD HH:MM:SS'. */
function manilaStamp(ms: number): string {
  return new Date(ms).toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).replace('T', ' ');
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** 아침 브리핑에 붙일 '최근 24시간 일정 변경' 줄(없으면 빈 배열). 절대 throw하지 않는다. */
export async function recentChangeLines(now = Date.now()): Promise<string[]> {
  try {
    return recentLines(await readJson<RecentChange[]>(RECENT_KEY, []), now);
  } catch {
    return [];
  }
}

type CompanyApi = Pick<typeof import('./company'), 'fetchCompanyRows'>;

/**
 * 새 일정 변경을 읽어 묶음 줄을 만든다(30분에 한 번). 새로 본 것이 없으면 null. 본 줄은 여기서 적어 둔다.
 * 회사 서버가 연결돼 있어야 한다(부르는 쪽이 loadCompanyConfig). 서버 오류는 그대로 던진다.
 */
export async function checkScheduleChanges(company: CompanyApi, now = Date.now()): Promise<{ text: string; lines: string[] } | null> {
  const last = Number(await AsyncStorage.getItem(LAST_KEY).catch(() => null)) || 0;
  if (last && now - last < 30 * 60 * 1000) return null;
  const seenRaw = await readJson<unknown>(SEEN_KEY, null);
  const firstRun = !Array.isArray(seenRaw);
  const seen = Array.isArray(seenRaw) ? (seenRaw as string[]) : [];
  // 서버 시간대를 몰라서(마닐라/UTC) 넉넉히 12시간 앞에서부터 읽고, 본 줄은 id로 거른다. 처음엔 하루치만.
  const since = firstRun || !last ? now - DAY : Math.max(last - 12 * 60 * 60 * 1000, now - 3 * DAY);
  const rows = parseRows(await company.fetchCompanyRows({ table: 'kakao_sched_change', sinceCol: 'created_at', sinceVal: manilaStamp(since), order: 'id', dir: 'desc', limit: 200 }))
    .map(toSchedRow)
    .filter((r): r is SchedRow => !!r);
  await AsyncStorage.setItem(LAST_KEY, String(now)).catch(() => {});
  const groups = groupChanges(rows, seen);
  const nextSeen = addSeen(seen, rows.map((r) => r.id));
  if (!groups.length) {
    await AsyncStorage.setItem(SEEN_KEY, JSON.stringify(nextSeen)).catch(() => {});
    return null;
  }
  const shown = groups.slice(0, MAX_GROUPS);
  const voyages = new Map<string, VoyageInfo>();
  for (const vid of [...new Set(shown.map((g) => g.voyageId))]) {
    try {
      const v = parseRows(await company.fetchCompanyRows({ table: 'voyages', whereCol: 'id', whereVal: vid, limit: 1 })).map(toVoyage)[0];
      if (v) voyages.set(vid, v);
    } catch {
      // 항차를 못 읽어도 변경 줄은 올린다('항차 정보 못 읽음')
    }
  }
  const lines = shown.map((g) => changeLine(g, voyages.get(g.voyageId)));
  const recent = await readJson<RecentChange[]>(RECENT_KEY, []);
  const at = new Date(now).toISOString();
  const keep = [...(Array.isArray(recent) ? recent : []).filter((r) => r && now - Date.parse(r.at) <= 2 * DAY), ...lines.map((line) => ({ at, line }))].slice(-30);
  await Promise.all([AsyncStorage.setItem(SEEN_KEY, JSON.stringify(nextSeen)), AsyncStorage.setItem(RECENT_KEY, JSON.stringify(keep))]).catch(() => {});
  return { text: changeTurnText(lines, groups.length - shown.length), lines };
}
