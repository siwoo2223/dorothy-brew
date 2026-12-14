/**
 * 월 고정지출 알림·대조(순수 계산 — 읽기만, 서버에 아무것도 쓰지 않는다).
 *
 * 회사 장부(acct_transactions)의 원화 통장 '나간 돈' 줄을 읽어:
 *  1) 매달 나가는 항목을 찾는다 — 적요에서 날짜(2611·11월…)와 카드 머리말을 떼고 같은 글자끼리 묶어,
 *     최근 6개월 중 3개월 넘게 나갔으면 고정지출. 급여(적요 '급여-이름')와 사장님이 만든 묶음은 한 번만 나가도 항목.
 *  2) 항목마다 나가는 날(범위), 예상 금액(고정이면 마지막 금액, 들쭉날쭉이면 중앙값+범위, 한 번 뛰면 새 금액으로),
 *     상태(나가는 중 / 끝남 — 두 달 연속 안 나감 / 사장님이 뺌·퇴사)를 낸다.
 *  3) 한 달을 맞춰 본다 — 나간 것, 빠진 것(나갈 날+3일이 지남), 금액 다른 것(±10% 넘게), 새로 생긴 후보.
 *     통장 내역이 아직 안 올라온 것 같으면 '빠짐'이 아니라 '확인 못 함'으로 돌린다.
 *
 * 서버의 정기지출(acct_recurring_expenses)은 쓰지 않는다(실제 장부 줄을 만들어 두 번 잡힌다).
 * 실행은 fixedCostTask.ts, 서버 읽기는 fixedCostData.ts. React Native 없이 돈다 → tests/fixedCost.test.ts.
 */

export type LedgerRow = {
  /** 'YYYY-MM-DD' */
  date: string;
  amount: number;
  memo: string;
  category?: string;
  /** expense | transfer | purchase | income … (비어 있으면 expense로 본다) */
  txnType?: string;
  accountId?: number;
};

/** 사장님이 만든 묶음: 여러 이름(받는 사람)으로 나뉘어 나가는 돈을 한 항목으로(예: 급여를 두 통장으로 나눠 보냄). */
export type FixedGroup = { id: string; label: string; names: string[]; amount?: number; day?: number };

export type FixedOverrides = {
  /** 항목 키 → 뺌(excluded) / 퇴사(left). */
  off: Record<string, 'excluded' | 'left'>;
  /** 항목 키 → 사장님이 정한 매달 금액. */
  amounts: Record<string, number>;
  groups: FixedGroup[];
};

export const EMPTY_OVERRIDES: FixedOverrides = { off: {}, amounts: {}, groups: [] };

export type AccountInfo = { id: number; name: string; /** 장부에 올라온 마지막 거래 날짜('' = 없음) */ lastDate: string };

export type FixedKind = 'salary' | 'insurance' | 'tax' | 'other';
export type FixedStatus = 'active' | 'ended' | 'left' | 'excluded';

export type FixedItem = {
  key: string;
  label: string;
  category: string;
  kind: FixedKind;
  status: FixedStatus;
  /** 사장님이 만든 묶음이면 true. */
  group: boolean;
  /** 금액이 달마다 다른 항목(전기료 등). */
  variable: boolean;
  /** 예상 금액. null = 금액 미정(정상 지급이 두 번 쌓이거나 사장님이 정할 때까지). */
  expected: number | null;
  low: number | null;
  high: number | null;
  source: 'owner' | 'last' | 'median' | 'none';
  dayFrom: number | null;
  dayTo: number | null;
  usualDay: number | null;
  lastPaid: string;
  lastAmount: number | null;
  /** 지난 6개월 중 나간 달 수(맞춰 보는 달은 빼고). */
  monthsPaid: number;
  /** 금액이 한 번 뛴 기록(가장 최근). */
  step?: { ym: string; from: number; to: number };
};

export type ReconLine = { item: FixedItem; amount: number; date: string; diff: number | null };
export type Candidate = { key: string; label: string; amount: number; date: string };
export type Recon = {
  ym: string;
  today: string;
  items: FixedItem[];
  paid: ReconLine[];
  /** 금액이 다른 것(paid 안에도 있다). */
  changed: ReconLine[];
  missing: FixedItem[];
  /** 안 보이지만 통장 내역이 덜 올라와 확인 못 한 것. */
  waiting: FixedItem[];
  upcoming: FixedItem[];
  /** 이번 달에 '끝남'으로 넘어간 것(두 달 연속 안 나감). */
  ended: FixedItem[];
  candidates: Candidate[];
  staleAccounts: AccountInfo[];
  /** 나가는 중인 항목의 예상 금액 합(금액 미정은 뺌). */
  totalExpected: number;
  activeCount: number;
  pendingCount: number;
  /** 아직 안 나간 것의 예상 금액 합. */
  remaining: number;
  /** 10일쯤(8~11일) 나가는 것. */
  around10: { count: number; amount: number };
};

export const GRACE_DAYS = 3;
export const LOOKBACK_MONTHS = 6;
const DORMANT_DAYS = 45;

// ── 날짜 ──
export const ymOf = (date: string) => date.slice(0, 7);
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
export function monthDiff(a: string, b: string): number {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return ay * 12 + am - (by * 12 + bm);
}
export function lastDayOf(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const dayOf = (date: string) => Number(date.slice(8, 10)) || 0;
const ymd = (ym: string, day: number) => `${ym}-${String(Math.min(Math.max(day, 1), lastDayOf(ym))).padStart(2, '0')}`;
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

// ── 적요 다듬기 ──
const CARD_PREFIX = /^\s*[[(]?\s*[가-힣a-z]{0,6}(?:카드|card)\s*(?:[\])]\s*|[\s\-:_/]+)/i;
const SEP = /[\s\-_.,/()[\]:*#·~+]+/g;

function stripCard(memo: string): string {
  const cut = memo.replace(CARD_PREFIX, '');
  return cut.trim() ? cut : memo;
}

/** 묶는 키: 날짜·숫자·기호·카드 머리말을 뗀 글자(소문자). '국민연금2611' → '국민연금', '11월전기료' → '전기료'. */
export function memoKey(memo: string): string {
  return stripCard(String(memo ?? '').normalize('NFC').toLowerCase())
    .replace(/\d{1,2}\s*월\s*분?/g, '')
    .replace(/\d+/g, '')
    .replace(SEP, '');
}

/** 화면에 보일 이름: 날짜(2611·2026-11·11월분)만 떼고 나머지는 그대로. */
export function memoLabel(memo: string): string {
  const s = stripCard(String(memo ?? '').normalize('NFC'))
    .replace(/\d{1,2}\s*월\s*분?/g, ' ')
    .replace(/(^|\D)(?:20)?\d{2}[.\-/]?(?:0[1-9]|1[0-2])(?!\d)/g, '$1 ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-_.,/:]+|[\s\-_.,/:]+$/g, '');
  return s || String(memo ?? '').trim();
}

const INSURANCE = /국민연금|국민건강|건강보험|고용보험|산재보험|장기요양/;
const TAX = /근로소득세|지방소득세|원천세/;
/** 물량에 따라 달라지는 운영비 — 고정지출이 아니다. */
const OPERATIONAL = /운송|운임|포워딩|매입|통관|관세|화물|물류비|택배|퀵/;
/** 1년에 한두 번 나가는 것. */
const ANNUAL = /법인세|주민세|재산세|자동차세|부가세|부가가치세/;

export function kindOf(memo: string, category = ''): FixedKind {
  if (/^\s*급여/.test(memo) || (/급여/.test(category) && /급여|월급/.test(memo))) return 'salary';
  if (INSURANCE.test(memo)) return 'insurance';
  if (TAX.test(memo)) return 'tax';
  return 'other';
}

/** 고정지출로 보지 않는 줄(운송비·매입 같은 운영비, 법인세 같은 연 단위). 4대보험·원천세는 적요로 먼저 살린다. */
export function isSkipped(memo: string, category = ''): boolean {
  if (INSURANCE.test(memo) || TAX.test(memo)) return false;
  const text = `${memo} ${category}`;
  return OPERATIONAL.test(text) || ANNUAL.test(text);
}

const groupKey = (g: FixedGroup) => `g:${g.id}`;

/** 줄이 어느 묶음(사장님이 정한 이름)에 드는지. 없으면 null. */
function groupOf(memo: string, groups: readonly FixedGroup[]): FixedGroup | null {
  const k = memoKey(memo);
  if (!k) return null;
  for (const g of groups) {
    for (const name of g.names) {
      const nk = memoKey(name);
      if (nk.length >= 2 && k.includes(nk)) return g;
    }
  }
  return null;
}

// ── 금액 ──
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * tol;
function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

type Expected = Pick<FixedItem, 'variable' | 'expected' | 'low' | 'high' | 'source' | 'step'>;

/**
 * 예상 금액. series = 지난 달들의 금액(오래된 것부터), months = 그 달들.
 * - 급여: 마지막 두 번이 비슷하면(5%) 마지막 금액, 아니면 금액 미정(첫 달 일부 지급·인상 중).
 * - 그 밖: 마지막 두 번이 같으면(2%) 고정 = 마지막 금액. 마지막 한 번만 뛰었으면(그 전은 같았음) 새 금액으로.
 *   그것도 아니면 들쭉날쭉 = 중앙값 + 범위.
 */
export function expectedOf(series: readonly number[], months: readonly string[], kind: FixedKind, owner?: number): Expected {
  if (owner && owner > 0) return { variable: false, expected: owner, low: owner, high: owner, source: 'owner' };
  const n = series.length;
  if (!n) return { variable: false, expected: null, low: null, high: null, source: 'none' };
  const last = series[n - 1];
  const tol = kind === 'salary' ? 0.05 : 0.02;
  const findStep = (): Expected['step'] => {
    for (let i = n - 2; i >= 0; i--) {
      if (!near(series[i], series[i + 1], tol)) return { ym: months[i + 1], from: series[i], to: series[i + 1] };
    }
    return undefined;
  };
  if (n >= 2 && near(last, series[n - 2], tol)) {
    const step = findStep();
    return { variable: false, expected: last, low: last, high: last, source: 'last', ...(step ? { step } : {}) };
  }
  if (kind === 'salary') return { variable: false, expected: null, low: null, high: null, source: 'none' };
  if (n === 1) return { variable: false, expected: last, low: last, high: last, source: 'last' };
  if (n >= 3 && near(series[n - 2], series[n - 3], tol)) {
    return { variable: false, expected: last, low: last, high: last, source: 'last', step: { ym: months[n - 1], from: series[n - 2], to: last } };
  }
  return { variable: true, expected: median(series), low: Math.min(...series), high: Math.max(...series), source: 'median' };
}

/** 금액이 다른가: 고정은 ±10% 넘게, 들쭉날쭉은 범위에서 10% 넘게 벗어나면. */
export function amountChanged(item: Pick<FixedItem, 'variable' | 'expected' | 'low' | 'high'>, paid: number): boolean {
  if (item.expected == null) return false;
  if (item.variable && item.low != null && item.high != null) return paid < item.low * 0.9 || paid > item.high * 1.1;
  return Math.abs(paid - item.expected) > item.expected * 0.1;
}

type MonthPay = { amount: number; date: string; top: number; count: number };
type Bucket = { key: string; memo: string; memoDate: string; category: string; kind: FixedKind; group?: FixedGroup; skipped: boolean; months: Map<string, MonthPay> };

function bucketRows(rows: readonly LedgerRow[], groups: readonly FixedGroup[]): Map<string, Bucket> {
  const out = new Map<string, Bucket>();
  for (const g of groups) {
    out.set(groupKey(g), { key: groupKey(g), memo: g.label, memoDate: '', category: '', kind: 'salary', group: g, skipped: false, months: new Map() });
  }
  for (const r of rows) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(r.date) || !(r.amount > 0)) continue;
    const g = groupOf(r.memo, groups);
    const type = String(r.txnType ?? '').toLowerCase();
    // 묶음에 든 줄은 유형을 가리지 않는다(사장님이 정한 이름). 그 밖은 지출만(자금이동·매입·수입 제외).
    if (!g && type && type !== 'expense') continue;
    const key = g ? groupKey(g) : memoKey(r.memo);
    if (!key) continue;
    let b = out.get(key);
    if (!b) {
      b = { key, memo: r.memo, memoDate: '', category: r.category ?? '', kind: kindOf(r.memo, r.category), skipped: isSkipped(r.memo, r.category), months: new Map() };
      out.set(key, b);
    }
    if (!g && r.date >= b.memoDate) {
      b.memo = r.memo;
      b.memoDate = r.date;
      if (r.category) b.category = r.category;
    }
    const ym = ymOf(r.date);
    const p = b.months.get(ym) ?? { amount: 0, date: r.date, top: 0, count: 0 };
    p.amount += r.amount;
    p.count += 1;
    if (r.amount > p.top) {
      p.top = r.amount;
      p.date = r.date.slice(0, 10);
    }
    b.months.set(ym, p);
  }
  return out;
}

/** 이 항목을 '빠짐'으로 볼 날(그 달의 며칠을 넘기면). 나가는 날을 모르면 말일 전날. */
function dueDay(item: Pick<FixedItem, 'dayTo'>, ym: string): number {
  const last = lastDayOf(ym);
  return Math.min((item.dayTo ?? last) + GRACE_DAYS, last - 1);
}

/**
 * 한 달 맞춰 보기. today = 기준 날짜('YYYY-MM-DD'), ym = 볼 달(없으면 today의 달).
 * rows에는 그 달과 앞 6개월의 원화 통장 '나간 돈' 줄을 넣는다. accounts를 주면 덜 올라온 통장을 가려 낸다.
 */
export function reconcile(input: {
  rows: readonly LedgerRow[];
  today: string;
  ym?: string;
  overrides?: FixedOverrides;
  accounts?: readonly AccountInfo[];
}): Recon {
  const today = input.today.slice(0, 10);
  const ym = input.ym ?? ymOf(today);
  const ov = input.overrides ?? EMPTY_OVERRIDES;
  const from = addMonths(ym, -LOOKBACK_MONTHS);
  const monthOver = ymOf(today) > ym;
  const asOfDay = monthOver ? 99 : ymOf(today) < ym ? 0 : dayOf(today);
  const buckets = bucketRows(input.rows.filter((r) => ymOf(r.date) >= from && ymOf(r.date) <= ym), ov.groups);

  const out: Recon = {
    ym, today, items: [], paid: [], changed: [], missing: [], waiting: [], upcoming: [], ended: [], candidates: [], staleAccounts: [],
    totalExpected: 0, activeCount: 0, pendingCount: 0, remaining: 0, around10: { count: 0, amount: 0 },
  };
  // 통장 내역이 어디까지 올라왔나(한동안 안 쓴 통장은 빼고 본다).
  const liveAccounts = (input.accounts ?? []).filter((a) => a.lastDate && daysBetween(today, a.lastDate) <= DORMANT_DAYS);
  const stale = new Map<number, AccountInfo>();

  for (const b of buckets.values()) {
    const hist = [...b.months.entries()].filter(([m]) => m < ym).sort((x, y) => x[0].localeCompare(y[0]));
    const cur = b.months.get(ym);
    const perMonth = hist.length ? hist.reduce((s, [, p]) => s + p.count, 0) / hist.length : (cur?.count ?? 0);
    const always = !!b.group || b.kind === 'salary';
    const recurring = always ? hist.length > 0 || !!cur || !!b.group : !b.skipped && hist.length >= 3 && perMonth <= 2;
    if (!recurring) {
      // 새 후보: 지난달과 이번 달에 잇달아 나갔는데 아직 3개월이 안 된 것.
      if (!b.skipped && cur && b.months.has(addMonths(ym, -1)) && perMonth <= 2) {
        out.candidates.push({ key: b.key, label: memoLabel(b.memo), amount: cur.amount, date: cur.date });
      }
      continue;
    }
    const series = hist.map(([, p]) => p.amount);
    const months = hist.map(([m]) => m);
    const days = hist.map(([, p]) => dayOf(p.date));
    const owner = ov.amounts[b.key] ?? b.group?.amount;
    const exp = expectedOf(series, months, b.kind, owner);
    const lastHist = hist[hist.length - 1];
    const lastPay = cur ?? lastHist?.[1];
    const item: FixedItem = {
      key: b.key,
      label: b.group ? b.group.label : memoLabel(b.memo),
      category: b.category,
      kind: b.kind,
      status: 'active',
      group: !!b.group,
      ...exp,
      dayFrom: days.length ? Math.min(...days) : (b.group?.day ?? null),
      dayTo: days.length ? Math.max(...days) : (b.group?.day ?? null),
      usualDay: days.length ? median(days) : (b.group?.day ?? null),
      lastPaid: lastPay?.date ?? '',
      lastAmount: lastPay?.amount ?? null,
      monthsPaid: hist.length,
    };
    out.items.push(item);

    const off = ov.off[b.key];
    if (off) {
      item.status = off;
      continue;
    }
    const pastDue = asOfDay > dueDay(item, ym);
    const gap = cur ? 0 : lastHist ? monthDiff(ym, lastHist[0]) : null;
    // 두 달 연속 안 나가면 끝난 것으로(사장님이 만든 묶음은 스스로 끝내지 않는다).
    if (!b.group && gap != null && (gap >= 3 || (gap === 2 && pastDue))) {
      item.status = 'ended';
      if (gap === 2) out.ended.push(item);
      continue;
    }
    out.activeCount += 1;
    if (item.expected == null) out.pendingCount += 1;
    else out.totalExpected += item.expected;
    const near10 = item.usualDay != null && ((item.usualDay >= 8 && item.usualDay <= 11) || ((item.dayFrom ?? 99) <= 10 && (item.dayTo ?? 0) >= 10));

    if (cur) {
      const line: ReconLine = { item, amount: cur.amount, date: cur.date, diff: item.expected == null ? null : cur.amount - item.expected };
      out.paid.push(line);
      if (amountChanged(item, cur.amount)) out.changed.push(line);
      // 급여가 처음 보이면 새 항목으로도 알린다.
      if (!hist.length && !b.group) out.candidates.push({ key: b.key, label: item.label, amount: cur.amount, date: cur.date });
      continue;
    }
    out.remaining += item.expected ?? 0;
    if (near10) {
      out.around10.count += 1;
      out.around10.amount += item.expected ?? 0;
    }
    if (!pastDue) {
      out.upcoming.push(item);
      continue;
    }
    // 안 보인다 — 그런데 통장 내역이 나갈 날까지 안 올라왔으면 '확인 못 함'.
    const need = monthOver ? ymd(ym, lastDayOf(ym)) : [ymd(ym, dueDay(item, ym)), today].sort()[0];
    const behind = liveAccounts.filter((a) => a.lastDate < need);
    if (behind.length) {
      for (const a of behind) stale.set(a.id, a);
      out.waiting.push(item);
    } else {
      out.missing.push(item);
    }
  }

  const byDay = (a: FixedItem, b: FixedItem) => (a.usualDay ?? 99) - (b.usualDay ?? 99) || a.label.localeCompare(b.label);
  const rank: Record<FixedStatus, number> = { active: 0, ended: 1, left: 2, excluded: 3 };
  out.items.sort((a, b) => rank[a.status] - rank[b.status] || byDay(a, b));
  for (const list of [out.missing, out.waiting, out.upcoming, out.ended]) list.sort(byDay);
  out.paid.sort((a, b) => a.date.localeCompare(b.date));
  out.staleAccounts = [...stale.values()].sort((a, b) => a.lastDate.localeCompare(b.lastDate));
  return out;
}

// ── 글 ──
/** 만 원 단위: 3,300,000 → '330만 원', 165,000 → '16.5만 원', 9,000 → '9,000원'. */
export function man(amount: number): string {
  const a = Math.abs(amount);
  const sign = amount < 0 ? '−' : '';
  if (a < 10_000) return `${sign}${Math.round(a).toLocaleString('en-US')}원`;
  const v = a >= 1_000_000 ? Math.round(a / 10_000) : Math.round(a / 1_000) / 10;
  return `${sign}${v.toLocaleString('en-US')}만 원`;
}
const won = (n: number) => `₩${Math.round(n).toLocaleString('en-US')}`;
const md = (date: string) => (date.length >= 10 ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '');
const monthNo = (ym: string) => Number(ym.slice(5, 7));

export function amountText(item: FixedItem): string {
  if (item.expected == null) return '금액 미정';
  if (item.variable && item.low != null && item.high != null) return `${man(item.low)}~${man(item.high)}`;
  return man(item.expected);
}
export function dayText(item: FixedItem): string {
  if (item.dayFrom == null || item.dayTo == null) return '날짜 모름';
  return item.dayFrom === item.dayTo ? `${item.dayFrom}일` : `${item.dayFrom}~${item.dayTo}일`;
}
export function statusText(item: FixedItem): string {
  return item.status === 'active' ? '나가는 중' : item.status === 'ended' ? '끝남(두 달 안 나감)' : item.status === 'left' ? '퇴사' : '뺌';
}
/** 급여는 전달 일한 몫이라 '11월분'을 붙인다. */
const nameOf = (item: FixedItem, ym: string) => (item.kind === 'salary' ? `${item.label} (${monthNo(addMonths(ym, -1))}월분)` : item.label);
const lineOf = (item: FixedItem, ym: string) => `- ${nameOf(item, ym)} · 보통 ${dayText(item)} · ${amountText(item)}`;

/** 9일 알림: 이번 달 고정지출과 10일쯤 나갈 것. balance = 한국 통장 잔액 합(못 읽었으면 null). */
export function preNoticeText(r: Recon, balance: number | null): string {
  const L = [`이번 달 고정지출 약 ${man(r.totalExpected)}(${r.activeCount}건), 10일쯤 ${r.around10.count}건 · 약 ${man(r.around10.amount)} 나가요.`];
  if (balance != null) {
    L.push(`한국 통장 잔액 합 ${won(balance)}${balance < r.remaining ? ` — 남은 고정지출(약 ${man(r.remaining)})보다 적어요 ⚠️` : ''}`);
  }
  if (r.pendingCount) L.push(`금액 미정 ${r.pendingCount}건은 빼고 셌어요.`);
  return L.join('\n');
}

/** 12일·월말 대조 글(대화에 올림). */
export function reconText(r: Recon): string {
  const L = [`🧾 ${monthNo(r.ym)}월 고정지출 대조 (${md(r.today)} 기준)`, `나간 것 ${r.paid.length}건 · 아직 ${r.missing.length + r.waiting.length + r.upcoming.length}건`];
  if (r.missing.length) {
    L.push('', '❌ 장부에 안 보여요');
    for (const i of r.missing) L.push(lineOf(i, r.ym));
  }
  if (r.waiting.length) {
    L.push('', '⏳ 통장 내역이 덜 올라와 확인 못 했어요');
    for (const a of r.staleAccounts) L.push(`${a.name} 내역이 아직 안 올라왔어요 (마지막 ${md(a.lastDate)}) — 올리면 다시 맞춰볼게요.`);
    for (const i of r.waiting) L.push(lineOf(i, r.ym));
  }
  if (r.changed.length) {
    L.push('', '⚠️ 금액이 달라요');
    for (const c of r.changed) {
      const diff = c.diff ?? 0;
      L.push(`- ${nameOf(c.item, r.ym)}: ${man(c.amount)} (보통 ${amountText(c.item)}, ${diff >= 0 ? '+' : ''}${man(diff)})`);
    }
  }
  if (r.candidates.length) {
    L.push('', '🆕 새로 생긴 정기 지출 후보');
    for (const c of r.candidates) L.push(`- ${c.label} · ${md(c.date)} · ${man(c.amount)}`);
  }
  if (r.ended.length) {
    L.push('', '🚪 두 달째 안 나가서 끝난 것으로 봤어요');
    for (const i of r.ended) L.push(`- ${i.label}`);
  }
  if (!r.missing.length && !r.waiting.length && !r.changed.length && !r.candidates.length && !r.ended.length) {
    L.push('빠진 것·금액 다른 것 없어요.');
  }
  if (r.upcoming.length) L.push('', `아직 나갈 날 전: ${r.upcoming.map((i) => i.label).join(', ')}`);
  return L.join('\n');
}

/** 알림 한 줄(대조). */
export function reconBrief(r: Recon): string {
  const parts = [
    r.missing.length ? `안 보임 ${r.missing.length}건` : '',
    r.waiting.length ? `확인 못 함 ${r.waiting.length}건(내역 안 올라옴)` : '',
    r.changed.length ? `금액 다름 ${r.changed.length}건` : '',
    r.candidates.length ? `새 후보 ${r.candidates.length}건` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : `나간 것 ${r.paid.length}건 — 빠진 것·금액 다른 것 없어요`;
}

/** 도로시 도구·화면용 전체 글(목록 + 대조). */
export function fullText(r: Recon, balance: number | null): string {
  const L = [reconText(r), '', `이번 달 고정지출 예상 합 약 ${man(r.totalExpected)} (${r.activeCount}건${r.pendingCount ? `, 금액 미정 ${r.pendingCount}건 제외` : ''}) · 아직 안 나간 몫 약 ${man(r.remaining)}`];
  if (balance != null) L.push(`한국 통장 잔액 합 ${won(balance)}`);
  L.push('', '항목 (이름 · 나가는 날 · 매달 금액 · 상태)');
  for (const i of r.items) {
    const paid = r.paid.find((p) => p.item.key === i.key);
    L.push(`- ${i.label} · ${dayText(i)} · ${amountText(i)} · ${statusText(i)}${paid ? ` · 이번 달 ${md(paid.date)} ${man(paid.amount)} 나감` : ''}${i.step ? ` · ${monthNo(i.step.ym)}월부터 ${man(i.step.from)}→${man(i.step.to)}` : ''}`);
  }
  return L.join('\n');
}

// ── 언제 알릴까 ──
export type NoticeKind = 'pre' | 'mid' | 'end';
export type Notice = { kind: NoticeKind; ym: string; /** 지난번에 통장 내역이 덜 올라와 다시 맞춰 보는 것. */ retry?: boolean };

/**
 * 오늘 보낼 알림. sent = '2026-12:mid' → 'done' | 'waiting'(통장 내역을 기다리는 중).
 * 9~10일 → 미리 알림, 12~14일 → 중간 대조, 말일(놓치면 다음 달 1~3일) → 월말 대조. 낮(9~20시)에만.
 * 'waiting'이면 그 뒤 날마다 다시 맞춰 본다(같은 달 안, 월말 것은 다음 달 10일까지).
 */
export function dueNotices(today: string, hour: number, sent: Readonly<Record<string, string>>): Notice[] {
  if (hour < 9 || hour >= 20) return [];
  const ym = ymOf(today);
  const day = dayOf(today);
  const prev = addMonths(ym, -1);
  const out: Notice[] = [];
  const add = (kind: NoticeKind, m: string, inWindow: boolean, retryOk: boolean) => {
    const s = sent[`${m}:${kind}`];
    if (!s && inWindow) out.push({ kind, ym: m });
    else if (s === 'waiting' && retryOk) out.push({ kind, ym: m, retry: true });
  };
  add('pre', ym, day === 9 || day === 10, false);
  add('mid', ym, day >= 12 && day <= 14, day > 12 && day < lastDayOf(ym));
  add('end', ym, day === lastDayOf(ym), false);
  add('end', prev, day <= 3, day <= 10);
  return out;
}

/** 저장된 사장님 설정을 안전하게 읽는다. */
export function parseOverrides(v: unknown): FixedOverrides {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const off: FixedOverrides['off'] = {};
  for (const [k, s] of Object.entries((o.off && typeof o.off === 'object' ? o.off : {}) as Record<string, unknown>)) {
    if (s === 'excluded' || s === 'left') off[k] = s;
  }
  const amounts: Record<string, number> = {};
  for (const [k, n] of Object.entries((o.amounts && typeof o.amounts === 'object' ? o.amounts : {}) as Record<string, unknown>)) {
    if (Number(n) > 0) amounts[k] = Number(n);
  }
  const groups: FixedGroup[] = [];
  for (const g of Array.isArray(o.groups) ? (o.groups as Record<string, unknown>[]) : []) {
    if (!g || typeof g !== 'object') continue;
    const id = String(g.id ?? '').trim();
    const label = String(g.label ?? '').trim();
    const names = (Array.isArray(g.names) ? g.names : []).map((x) => String(x ?? '').trim()).filter((x) => memoKey(x).length >= 2);
    if (!id || !label || !names.length) continue;
    const day = Number(g.day);
    groups.push({ id, label, names, ...(Number(g.amount) > 0 ? { amount: Number(g.amount) } : {}), ...(day >= 1 && day <= 31 ? { day: Math.floor(day) } : {}) });
  }
  return { off, amounts, groups };
}
