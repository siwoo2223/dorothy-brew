/**
 * Small, read-only summaries for the home screen: what arrived overnight (KakaoTalk, SMS, missed
 * calls) and a one-glance company status. Everything here is best effort — a missing permission,
 * an unconfigured company server or an unexpected JSON shape just yields zeros / null, never throws.
 */
import { getStoredCalls, isMissed } from './calls';
import * as company from './company';
import { collectMessages, getSms } from './inbox';
import { manilaDayKey } from './manilaTime';

export type Overnight = { kakao: number; sms: number; missed: number };

/** "밤사이" = since 9 PM yesterday (or the last 12 hours, whichever is longer). */
export function overnightSince(now = new Date()): number {
  const ninePmYesterday = new Date(now);
  ninePmYesterday.setDate(now.getDate() - 1);
  ninePmYesterday.setHours(21, 0, 0, 0);
  return Math.min(ninePmYesterday.getTime(), now.getTime() - 12 * 3600_000);
}

export async function overnightCounts(): Promise<Overnight> {
  const since = overnightSince();
  const [msgs, sms, calls] = await Promise.all([
    collectMessages({ sinceMs: since, limit: 1000 }).catch(() => []),
    getSms(since, 500).catch(() => []),
    getStoredCalls().catch(() => []),
  ]);
  return {
    kakao: msgs.filter((m) => m.app === '카카오톡' || m.app === 'com.kakao.talk').length,
    sms: sms.filter((s) => s.type === 'received').length,
    missed: calls.filter((c) => c.time >= since && isMissed(c)).length,
  };
}

export type CompanySummary = {
  line: string;
  badge: string | null;
  next: string | null;
  /** 다음 출항 항차 코드(예: DRY35) — 누르면 그 항차 화물 목록으로. 없으면 null. */
  nextCode: string | null;
};

// ── Exact readers for the dorothy_report.php payload (backend/api/dorothy_report.php) ──
// report  : { totals, by_status:[{status,cnt}], recent_status_change:{today,last7days} }
//             (its money blocks are dropped by company.fetchCompanyReport: ₱+₩ mixed / US$ customs value)
// attention: { departing_this_week:[{voyage_code,route,departure_date}],
//              arriving_this_week:[{voyage_code,route,arrival_date}],
//              stuck_7days_plus:[{status,cnt,oldest}], delivered_unpaid_hint:<int> }
type Row = Record<string, unknown>;
const asArr = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const int = (v: unknown): number | null =>
  typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : null;
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const fmt = (n: number) => n.toLocaleString('ko-KR');
/** "2026-11-15" → "11/15". */
const md = (v: unknown): string => { const s = str(v); return s.length >= 10 ? s.slice(5, 10).replace('-', '/') : s; };

/** Status breakdown straight from report.by_status, newest-first by count. */
function statusList(report: Row): { label: string; value: number }[] {
  return asArr(report.by_status)
    .map((r) => ({ label: str(r.status), value: int(r.cnt) ?? 0 }))
    .filter((s) => s.label !== '' && s.value > 0);
}

/** The first voyage leaving this week, as "DRY35 · 마닐라 · 11/18", plus its code for drilling in. */
function firstDeparture(attention: Row | null): { text: string | null; code: string | null } {
  const it = asArr(attention?.departing_this_week)[0];
  if (!it) return { text: null, code: null };
  return {
    text: [str(it.voyage_code), str(it.route), md(it.departure_date)].filter(Boolean).join(' · ') || null,
    code: str(it.voyage_code) || null,
  };
}

export async function companySummary(): Promise<CompanySummary | null> {
  if (!company.companyConfigured()) return null;
  try {
    const [reportText, attentionText] = await Promise.all([
      company.fetchCompanyReport('report'),
      company.fetchCompanyAttention().catch(() => ''),
    ]);
    const d = JSON.parse(reportText) as Row;
    const counts = statusList(d);
    const map = Object.fromEntries(counts.map((c) => [c.label, c.value]));
    const picked = ['통관', '배송중'].filter((k) => map[k] !== undefined);
    const line = picked.length
      ? picked.map((k) => `${k} ${fmt(map[k])}`).join(' · ')
      : counts.slice(0, 2).map((c) => `${c.label} ${fmt(c.value)}`).join(' · ') || '진행 중 화물 없음';
    // No money badge on the home card: a single number can't show ₱/₩ correctly — real money
    // lives on the 자금·손익 page (dorothy_finance.php). Show how many shipments changed status today
    // (report.recent_status_change.today = 오늘 상태가 바뀐 화물 수 — 새로 들어온 수가 아님).
    const todayNew = int((d.recent_status_change as Row)?.today);
    const badge = todayNew ? `오늘 상태 변경 ${fmt(todayNew)}건` : null;
    let next: string | null = null;
    let nextCode: string | null = null;
    try {
      if (attentionText) ({ text: next, code: nextCode } = firstDeparture(JSON.parse(attentionText) as Row));
    } catch {
      next = null;
      nextCode = null;
    }
    return { line, badge, next, nextCode };
  } catch {
    return null;
  }
}

/** An "오늘 챙길 화물" row, with where its 조회 button should drill into (status/filter/code). */
export type AttentionItem = { title: string; sub: string; status?: string; filter?: 'stuck' | 'unpaid'; code?: string };

/** Builds the "오늘 챙길 화물" list exactly from the attention payload's known shapes. */
function attentionItems(a: Row, max = 8): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const r of asArr(a.stuck_7days_plus)) {
    const cnt = int(r.cnt);
    const status = str(r.status);
    if (out.length < max && status && cnt) out.push({ title: `오래 멈춤 · ${status}`, sub: `${fmt(cnt)}건 (7일+)`, status, filter: 'stuck' });
  }
  // Fallback only: a count of delivered shipments with no payment recorded — a fact, not an amount.
  // The company screen drops this row once exact receivables (dorothy_finance.php) are available.
  const unpaid = int(a.delivered_unpaid_hint);
  if (unpaid && out.length < max) out.push({ title: '배송완료 · 입금 기록 0원', sub: `${fmt(unpaid)}건`, status: '배송완료', filter: 'unpaid' });
  for (const r of asArr(a.departing_this_week)) {
    if (out.length < max) out.push({ title: `출항 예정 · ${str(r.voyage_code)}`, sub: [str(r.route), md(r.departure_date)].filter(Boolean).join(' · '), code: str(r.voyage_code) });
  }
  for (const r of asArr(a.arriving_this_week)) {
    if (out.length < max) out.push({ title: `입항 예정 · ${str(r.voyage_code)}`, sub: [str(r.route), md(r.arrival_date)].filter(Boolean).join(' · '), code: str(r.voyage_code) });
  }
  return out;
}

// ── Shipment list (for the 조회 detail page), read exactly from company_shipments ──
export type Shipment = {
  trackingNo: string;
  customer: string;
  voyageCode: string;
  status: string;
  daysInStatus: number | null; // how long it has sat in its current status
  items: string;
  boxes: number; // 박스 수 = 품목 줄 수량(qty) 합계(새 서버). 예전 서버는 줄 수를 줬다.
  lines: number | null; // 품목 줄 수(새 서버만). null이면 모름.
  cbm: number;
  weightKg: number;
  unpaid: boolean; // 배송완료인데 입금액 0/빈 값
  departureDate: string;
};
export type ShipmentsPage = {
  total: number | null;
  hasMore: boolean;
  shipments: Shipment[];
  /** 서버가 stuck/unpaid 조건을 직접 걸러 줬으면 true(total도 그 기준). false면 이 페이지 안에서만 거른 것. */
  serverFiltered: boolean;
};

/** "박스 126 (품목 61줄)" — 줄 수를 알고 박스 수와 다를 때만 괄호를 붙인다. */
export function boxLabel(boxes: number, lines: number | null): string {
  return `박스 ${fmt(boxes)}${lines !== null && lines !== boxes ? ` (품목 ${fmt(lines)}줄)` : ''}`;
}

const daysSince = (v: unknown): number | null => {
  const s = str(v);
  if (!s) return null;
  const ms = Date.parse(s.replace(' ', 'T'));
  if (isNaN(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86400_000));
};

/** Days a shipment must sit in one status to count as "오래 멈춤" (matches attention.stuck_7days_plus). */
export const STUCK_DAYS = 7;

/**
 * One page of shipments for a status, optionally only stuck-7day+ or unpaid. The server filters these
 * (so paging and total are right); an older server ignores the params, and then this page is refined here.
 */
export async function shipmentsPage(opts: { status?: string; code?: string; q?: string; filter?: 'stuck' | 'unpaid'; page?: number }): Promise<ShipmentsPage> {
  const text = await company.fetchCompanyShipments({
    status: opts.status,
    code: opts.code,
    q: opts.q, // 고객 이름 등으로 찾기(거래처 한 장)
    page: opts.page,
    unpaid: opts.filter === 'unpaid',
    stuckDays: opts.filter === 'stuck' ? STUCK_DAYS : undefined,
  });
  const d = JSON.parse(text) as Row;
  const f = (d.filters && typeof d.filters === 'object' ? d.filters : {}) as Row;
  const serverFiltered = opts.filter === 'stuck' ? int(f.stuck_days) !== null : opts.filter === 'unpaid' ? f.unpaid === true : true;
  let list: Shipment[] = asArr(d.shipments).map((r) => {
    const paid = int(r.paid_amount);
    return {
      trackingNo: str(r.tracking_no),
      customer: str(r.customer),
      voyageCode: str(r.voyage_code),
      status: str(r.status),
      daysInStatus: daysSince(r.status_changed_at),
      items: str(r.items),
      boxes: int(r.boxes) ?? 0,
      lines: int(r.lines),
      cbm: int(r.cbm) ?? 0,
      weightKg: int(r.weight_kg) ?? 0,
      unpaid: str(r.status) === '배송완료' && (paid === null || paid === 0),
      departureDate: str(r.departure_date),
    };
  });
  if (!serverFiltered) {
    // 예전 서버: 이 페이지 50건 안에서만 거른다(그래서 total 은 조건 전 전체 수).
    if (opts.filter === 'stuck') list = list.filter((s) => s.daysInStatus !== null && s.daysInStatus >= STUCK_DAYS);
    else if (opts.filter === 'unpaid') list = list.filter((s) => s.unpaid);
  }
  return { total: int(d.total), hasMore: d.has_more === true, shipments: list, serverFiltered };
}

export type Dashboard = {
  statuses: { label: string; value: number }[];
  todayNew: number | null; // 오늘 상태 바뀐 화물 수
  attention: AttentionItem[];
  next: string | null;
  nextCode: string | null; // 다음 출항 항차 코드 → /shipments?code=
};

/** Full read-only snapshot for the 회사 dashboard tab — all fields read exactly from the server. */
export async function companyDashboard(): Promise<Dashboard | null> {
  if (!company.companyConfigured()) return null;
  try {
    const [reportText, attentionText] = await Promise.all([
      company.fetchCompanyReport('report'),
      company.fetchCompanyAttention().catch(() => ''),
    ]);
    const d = JSON.parse(reportText) as Row;
    const statuses = statusList(d).slice(0, 8);
    const todayNew = int((d.recent_status_change as Row)?.today);
    let attention: AttentionItem[] = [];
    let next: string | null = null;
    let nextCode: string | null = null;
    if (attentionText) {
      try {
        const a = JSON.parse(attentionText) as Row;
        attention = attentionItems(a);
        ({ text: next, code: nextCode } = firstDeparture(a));
      } catch {
        /* ignore malformed attention payload */
      }
    }
    return {
      statuses,
      todayNew,
      attention,
      next,
      nextCode,
    };
  } catch {
    return null;
  }
}

// ── Funds & monthly P&L (dorothy_finance.php), per currency to match the admin accounting page ──
export type Money = { currency: string; amount: number };
export type ExpenseCat = { currency: string; items: { category: string; amount: number }[] };
/** One month of the 6-month table; a *Missing flag = the server's calculation failed for that cell. */
export type MonthRow = { ym: string; revenue: Money[]; expense: Money[]; net: Money[]; revenueMissing?: boolean; expenseMissing?: boolean; netMissing?: boolean };
export type Finance = {
  asOf: string;
  month: string;
  fx: number; // 환율 (₩ per ₱1)
  funds: Money[]; // 총 자금
  accounts: { id: number; name: string; currency: string; balance: number }[]; // 계좌별 잔액
  revenue: Money[]; // 이번 달 매출 (발생주의)
  expense: Money[]; // 이번 달 지출 (발생주의)
  deposits: Money[]; // 이번 달 입금 (통장)
  withdrawals: Money[]; // 이번 달 출금 (통장)
  net: Money[]; // 이번 달 손익
  expenseByCategory: ExpenseCat[]; // 이번 달 지출(통장) 분류별, 통화별
  months: MonthRow[]; // 최근 6개월 결산
  /** true when the server's calculation for that section failed (no object, an {error} object, or only
   *  nulls) — show '못 불러왔어요', not '없음'. '없음' is only for a real empty result. */
  revenueMissing?: boolean;
  expenseMissing?: boolean;
  fundsMissing?: boolean;
  netMissing?: boolean;
  depositsMissing?: boolean;
  withdrawalsMissing?: boolean;
  categoriesMissing?: boolean;
  monthsMissing?: boolean;
};

/**
 * Whether a dorothy_finance.php section failed: section() sends {error: …} when it throws, a missing
 * calculation comes as null, and the net block is {PHP: null, KRW: null} when its source failed. An
 * empty PHP array arrives as [] or {} and is a real empty result, not a failure.
 */
export function sectionFailed(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0 && v.every((x) => x === null);
  if (!v || typeof v !== 'object') return true;
  const rec = v as Row;
  if ('error' in rec) return true;
  const vals = Object.values(rec);
  return vals.length > 0 && vals.every((x) => x === null);
}

/**
 * {PHP:x, KRW:y} → [{currency,amount}], PHP first, dropping missing currencies. Only 3-letter currency
 * codes with a numeric value count: the server puts counts next to the money (other.storage.contracts,
 * other.fcl.bills) and those must never show up as an amount. dropZero leaves out 0 amounts.
 */
function moneyList(o: unknown, opts: { dropZero?: boolean } = {}): Money[] {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return [];
  const rec = o as Row;
  const codes = Object.keys(rec).filter((k) => /^[A-Z]{3}$/.test(k));
  const order = [...codes.filter((k) => k === 'PHP'), ...codes.filter((k) => k === 'KRW'), ...codes.filter((k) => k !== 'PHP' && k !== 'KRW')];
  const out: Money[] = [];
  for (const cur of order) {
    const n = int(rec[cur]);
    if (n === null || !Number.isFinite(n)) continue;
    if (opts.dropZero && Math.abs(n) < 0.005) continue;
    out.push({ currency: cur, amount: n });
  }
  return out;
}

export async function companyFinance(ym?: string): Promise<Finance | null> {
  if (!company.companyConfigured()) return null;
  try {
    return parseFinance(await company.fetchCompanyFinance(undefined, ym));
  } catch {
    return null;
  }
}

/** Parses a dorothy_finance.php payload (pure; throws on a payload that is not a JSON object). */
export function parseFinance(text: string): Finance {
  const d = JSON.parse(text) as Row;
  const cash = (d.cash_in_out && typeof d.cash_in_out === 'object' ? d.cash_in_out : null) as Row | null;
  return {
    asOf: str(d.as_of),
    month: str(d.month),
    fx: int(d.fx_krw_per_php) ?? 24.7,
    funds: moneyList(d.funds),
    accounts: asArr(d.accounts)
      .map((r) => ({ id: int(r.id) ?? 0, name: str(r.name), currency: str(r.currency), balance: int(r.balance) ?? 0 }))
      .filter((a) => a.name !== ''),
    revenue: moneyList(d.revenue),
    expense: moneyList(d.expense),
    revenueMissing: sectionFailed(d.revenue),
    expenseMissing: sectionFailed(d.expense),
    fundsMissing: sectionFailed(d.funds),
    netMissing: sectionFailed(d.net),
    depositsMissing: sectionFailed(cash) || sectionFailed(cash?.income),
    withdrawalsMissing: sectionFailed(cash) || sectionFailed(cash?.expense),
    categoriesMissing: sectionFailed(d.expense_by_category),
    monthsMissing: !Array.isArray(d.months),
    deposits: moneyList(cash?.income),
    withdrawals: moneyList(cash?.expense),
    net: moneyList(d.net),
    expenseByCategory: ['PHP', 'KRW']
      .map((cur) => ({
        currency: cur,
        items: asArr((d.expense_by_category as Row)?.[cur])
          .map((r) => ({ category: str(r.category), amount: int(r.amount) ?? 0 }))
          .filter((x) => x.category !== '' && x.amount !== 0),
      }))
      .filter((c) => c.items.length > 0),
    months: asArr(d.months).map((m) => ({
      ym: str(m.ym),
      revenue: moneyList(m.revenue),
      expense: moneyList(m.expense),
      net: moneyList(m.net),
      revenueMissing: sectionFailed(m.revenue),
      expenseMissing: sectionFailed(m.expense),
      netMissing: sectionFailed(m.net),
    })),
  };
}

/**
 * Formats an amount with its currency symbol (₱ for PHP, ₩ for KRW, else the code), the way the
 * admin accounting pages do (acct_fmt): pesos with 2 decimals, won without. A minus goes in front.
 */
export function money(m: Money): string {
  const sym = m.currency === 'PHP' ? '₱' : m.currency === 'KRW' ? '₩' : m.currency + ' ';
  const n = Number.isFinite(m.amount) ? m.amount : 0;
  const [whole, dec] = Math.abs(n).toFixed(m.currency === 'KRW' ? 0 : 2).split('.');
  const body = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec ? `.${dec}` : '');
  const negative = m.currency === 'KRW' ? Math.round(n) < 0 : Math.round(n * 100) < 0;
  return `${negative ? '-' : ''}${sym}${body}`;
}

// ── One account's this-month transactions (dorothy_finance.php?account=id) ──
export type AccountTxn = { date: string; time: string; direction: 'in' | 'out'; amount: number; category: string; memo: string; counterparty: string };
export type AccountDetail = { id: number; name: string; currency: string; balance: number; month: string; transactions: AccountTxn[] };

export async function companyAccount(id: number): Promise<AccountDetail | null> {
  if (!company.companyConfigured()) return null;
  try {
    const d = JSON.parse(await company.fetchCompanyFinance(id)) as Row;
    const a = (d.account as Row) ?? {};
    return {
      id: int(a.id) ?? id,
      name: str(a.name),
      currency: str(a.currency),
      balance: int(a.balance) ?? 0,
      month: str(d.month),
      transactions: asArr(d.transactions).map((r) => ({
        date: str(r.txn_date),
        time: str(r.txn_time),
        direction: str(r.direction) === 'in' ? 'in' : 'out',
        amount: int(r.amount) ?? 0,
        category: str(r.category),
        memo: str(r.memo),
        counterparty: str(r.counterparty),
      })),
    };
  } catch {
    return null;
  }
}

// ── Receivables (dorothy_finance.php?mode=receivables): exact money owed, per customer and currency ──
export type Aging = { b0: number; b30: number; b60: number; b90: number; total: number; notArrived: number; count: number; oldestDays: number };
export type CurrencyAging = { currency: string; aging: Aging };
export type CustomerReceivable = { customerId: number; name: string; nameEn: string; byCurrency: CurrencyAging[]; oldestDays: number };
export type ReceivableItem = {
  shipmentId: number;
  trackingNo: string;
  voyageCode: string;
  status: string;
  arrivalDate: string; // '' = not at the warehouse yet
  arrived: boolean;
  ageDays: number;
  currency: string;
  total: number;
  paid: number;
  outstanding: number;
};
export type Receivables = {
  asOf: string;
  totals: CurrencyAging[];
  customers: CustomerReceivable[];
  unpriced: number; // shipments left out because no rate is set (not counted in any total)
  customer: { customerId: number; name: string; nameEn: string } | null; // set when one customer was asked for
  items: ReceivableItem[]; // that customer's unpaid shipments
  /** Full calls only (newer server): storage and FCL dues, and the per-currency total that equals the
   *  balance-sheet receivable (shipments + storage + FCL). null when the server did not send them. */
  extra: {
    storage: Money[];
    fcl: Money[];
    grandTotal: Money[];
    /** The server could not compute that part (it sent {error} or null) — say so, never '없음'. */
    storageMissing: boolean;
    fclMissing: boolean;
    grandTotalMissing: boolean;
  } | null;
};
/** ok = exact data; old_server = the server does not know mode=receivables yet; error = could not load. */
export type ReceivablesResult = { kind: 'ok'; data: Receivables } | { kind: 'old_server' } | { kind: 'error' };

/** The aging buckets' labels, in display order. */
export const AGING_LABELS: { key: 'b0' | 'b30' | 'b60' | 'b90'; label: string }[] = [
  { key: 'b0', label: '0~30일' },
  { key: 'b30', label: '31~60일' },
  { key: 'b60', label: '61~90일' },
  { key: 'b90', label: '90일+' },
];

function aging(o: unknown): Aging | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Row;
  const a: Aging = {
    b0: int(r.b0) ?? 0,
    b30: int(r.b30) ?? 0,
    b60: int(r.b60) ?? 0,
    b90: int(r.b90) ?? 0,
    total: int(r.total) ?? 0,
    notArrived: int(r.not_arrived) ?? 0,
    count: int(r.count) ?? 0,
    oldestDays: int(r.oldest_days) ?? 0,
  };
  return a.total > 0.005 ? a : null;
}

/** {PHP:{...}, KRW:{...}} → PHP first, only currencies that actually have money owed. */
function agingList(o: unknown): CurrencyAging[] {
  if (!o || typeof o !== 'object') return [];
  const rec = o as Row;
  const out: CurrencyAging[] = [];
  for (const cur of ['PHP', 'KRW']) {
    const a = aging(rec[cur]);
    if (a) out.push({ currency: cur, aging: a });
  }
  return out;
}

/** Parses a receivables payload. Returns null for a payload without the receivables section (old server). */
export function parseReceivables(text: string): Receivables | null {
  const d = JSON.parse(text) as Row;
  const r = d.receivables;
  if (!r || typeof r !== 'object') return null;
  const rv = r as Row;
  const c = rv.customer as Row | null | undefined;
  return {
    asOf: str(d.as_of),
    totals: agingList(rv.totals),
    customers: asArr(rv.customers)
      .map((x) => ({
        customerId: int(x.customer_id) ?? 0,
        name: str(x.name),
        nameEn: str(x.name_en),
        byCurrency: agingList({ PHP: x.PHP, KRW: x.KRW }),
        oldestDays: int(x.oldest_days) ?? 0,
      }))
      .filter((x) => x.customerId > 0 && x.byCurrency.length > 0),
    unpriced: int((rv.counts as Row)?.unpriced) ?? 0,
    // A newer server sends other + grand_total on a full call (grand_total is null when storage or FCL
    // failed); an older one sends neither. Zero dues are left out so storage's fixed KRW:0 never shows.
    extra:
      (rv.other && typeof rv.other === 'object') || (rv.grand_total && typeof rv.grand_total === 'object')
        ? {
            storage: moneyList((rv.other as Row | undefined)?.storage, { dropZero: true }),
            fcl: moneyList((rv.other as Row | undefined)?.fcl, { dropZero: true }),
            grandTotal: moneyList(rv.grand_total),
            storageMissing: sectionFailed((rv.other as Row | undefined)?.storage),
            fclMissing: sectionFailed((rv.other as Row | undefined)?.fcl),
            grandTotalMissing: sectionFailed(rv.grand_total),
          }
        : null,
    customer: c && typeof c === 'object' ? { customerId: int(c.customer_id) ?? 0, name: str(c.name), nameEn: str(c.name_en) } : null,
    items: asArr(rv.items).map((x) => ({
      shipmentId: int(x.shipment_id) ?? 0,
      trackingNo: str(x.tracking_no),
      voyageCode: str(x.voyage_code),
      status: str(x.status),
      arrivalDate: str(x.arrival_date),
      arrived: x.arrived === true,
      ageDays: int(x.age_days) ?? 0,
      currency: str(x.currency) === 'KRW' ? 'KRW' : 'PHP',
      total: int(x.total) ?? 0,
      paid: int(x.paid) ?? 0,
      outstanding: int(x.outstanding) ?? 0,
    })),
  };
}

// The full list runs the receipt calculator over every shipment on the server, so the company screen
// reuses a recent answer instead of asking again on every visit. The receivables page always refreshes.
let receivablesMemo: { at: number; data: Receivables } | null = null;
const RECEIVABLES_MEMO_MS = 10 * 60_000;

/** All customers' receivables (or one customer's, with their unpaid shipments). */
export async function companyReceivables(opts: { customerId?: number; fresh?: boolean } = {}): Promise<ReceivablesResult> {
  if (!company.companyConfigured()) return { kind: 'error' };
  const one = !!opts.customerId;
  if (!one && !opts.fresh && receivablesMemo && Date.now() - receivablesMemo.at < RECEIVABLES_MEMO_MS) {
    return { kind: 'ok', data: receivablesMemo.data };
  }
  try {
    const text = await company.fetchCompanyReceivables(opts.customerId, { fresh: !!opts.fresh });
    const data = parseReceivables(text);
    if (!data) {
      const d = JSON.parse(text) as Row;
      // An old server ignores mode=receivables and sends the plain finance payload.
      return d.mode === 'receivables' ? { kind: 'error' } : { kind: 'old_server' };
    }
    if (!one) receivablesMemo = { at: Date.now(), data };
    return { kind: 'ok', data };
  } catch {
    return { kind: 'error' };
  }
}

const moneyJoin = (list: Money[]) => (list.length ? list.map(money).join(' · ') : '없음');
/** What Dorothy reads for a section the server failed to compute: never a number, never '없음'. */
export const FAILED_SECTION = '못 불러왔어요(서버 계산 실패 — 숫자를 말하지 말 것)';
const moneyOrFail = (list: Money[], failed: boolean | undefined) => (failed ? FAILED_SECTION : moneyJoin(list));

/**
 * The finance payload as short Korean lines for Dorothy (chat tool, briefing, weekly report). Every
 * amount keeps its own currency; ₱ and ₩ are never added together.
 */
export function financeBrief(f: Finance, opts: { accounts?: boolean; months?: boolean; now?: Date } = {}): string {
  const L: string[] = [];
  // Revenue/expense/net and the bank in/out follow the asked month (ym); funds is always the balance now.
  const thisYm = manilaDayKey(opts.now ?? new Date()).slice(0, 7);
  const span = /^\d{4}-\d{2}$/.test(f.month) && f.month !== thisYm ? f.month : '이번 달';
  L.push(`[자금·손익] ${f.month} 기준 (회사 회계 화면과 같은 숫자, 서버 시각 ${f.asOf || '알 수 없음'}). ₱와 ₩는 따로 말하고 절대 더하지 않음.`);
  L.push(`- 지금 자금: ${moneyOrFail(f.funds, f.fundsMissing)}`);
  L.push(`- ${span} 매출: ${moneyOrFail(f.revenue, f.revenueMissing)}`);
  L.push(`- ${span} 지출: ${moneyOrFail(f.expense, f.expenseMissing)}`);
  L.push(`- ${span} 손익(매출−지출): ${moneyOrFail(f.net, f.netMissing)}`);
  L.push(
    `- ${span} 통장 입금: ${moneyOrFail(f.deposits, f.depositsMissing)} / 출금: ${moneyOrFail(f.withdrawals, f.withdrawalsMissing)} (현금 기준이라 매출·지출과 다를 수 있음)`,
  );
  if (f.categoriesMissing) L.push(`- ${span} 지출 분류: ${FAILED_SECTION}`);
  for (const c of f.expenseByCategory) {
    L.push(`- ${span} ${c.currency === 'PHP' ? '₱' : '₩'} 지출 분류(통장 기준) 상위: ${c.items.slice(0, 6).map((i) => `${i.category} ${money({ currency: c.currency, amount: i.amount })}`).join(', ')}`);
  }
  if (opts.accounts) {
    for (const a of f.accounts) L.push(`- 계좌 ${a.name}: ${money({ currency: a.currency, amount: a.balance })}`);
  }
  if (opts.months !== false) {
    if (f.monthsMissing) L.push(`- 월별 손익: ${FAILED_SECTION}`);
    else if (f.months.length) {
      L.push(`- 월별 손익: ${f.months.map((m) => `${m.ym} ${m.netMissing ? '못 불러옴' : moneyJoin(m.net)}`).join(' / ')}`);
    }
  }
  return L.join('\n');
}

/** One currency's aging as "₱57,000 (0~30일 ₱7,000 · 90일+ ₱50,000 · 도착 전 ₱0)". */
function agingText(c: CurrencyAging): string {
  const m = (n: number) => money({ currency: c.currency, amount: n });
  const parts = AGING_LABELS.filter((b) => c.aging[b.key] > 0.005).map((b) => `${b.label} ${m(c.aging[b.key])}`);
  if (c.aging.notArrived > 0.005) parts.push(`그중 창고 도착 전 ${m(c.aging.notArrived)}`);
  return `${m(c.aging.total)}${parts.length ? ` (${parts.join(' · ')})` : ''}`;
}

/** The receivables payload as short Korean lines for Dorothy. maxCustomers caps the customer list. */
export function receivablesBrief(r: Receivables, maxCustomers = 15): string {
  const L: string[] = [];
  L.push(`[미수금] 받을 돈, 서버가 실제 영수증 계산으로 냄(서버 시각 ${r.asOf || '알 수 없음'}). 경과일은 창고 도착일부터. ₱와 ₩는 따로.`);
  L.push(`- 화물 미수 합계: ${r.totals.length ? r.totals.map(agingText).join(' / ') : '없음'}`);
  if (r.extra) {
    L.push(`- 그 밖에 보관료 미수 ${moneyOrFail(r.extra.storage, r.extra.storageMissing)} · FCL 미수 ${moneyOrFail(r.extra.fcl, r.extra.fclMissing)}`);
    L.push(`- 전체 미수(화물+보관료+FCL, 재무상태표 미수금과 같은 기준): ${moneyOrFail(r.extra.grandTotal, r.extra.grandTotalMissing)}`);
  }
  const list = r.customers.slice(0, Math.max(0, maxCustomers));
  if (list.length) {
    L.push(`- 고객별(큰 순${r.customers.length > list.length ? `, ${r.customers.length}곳 중 ${list.length}곳` : ''}):`);
    for (const c of list) {
      L.push(`  · ${c.name}${c.nameEn ? ` [${c.nameEn}]` : ''} (고객번호 ${c.customerId}): ${c.byCurrency.map(agingText).join(' / ')} · 가장 오래된 것 ${c.oldestDays}일`);
    }
  }
  if (r.customer) {
    L.push(`- ${r.customer.name} 미수 화물 ${r.items.length}건:`);
    for (const it of r.items) {
      L.push(
        `  · ${it.trackingNo} (${it.voyageCode}, ${it.status}${it.arrived ? `, 도착 ${it.arrivalDate}, ${it.ageDays}일 지남` : ', 창고 도착 전'}): 남은 돈 ${money({ currency: it.currency, amount: it.outstanding })} (청구 ${money({ currency: it.currency, amount: it.total })}, 입금 ${money({ currency: it.currency, amount: it.paid })})`,
      );
    }
  }
  if (r.unpriced > 0) L.push(`- 단가가 안 정해진 화물 ${r.unpriced}건은 금액을 못 내서 위 합계에 없음.`);
  return L.join('\n');
}
