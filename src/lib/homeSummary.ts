/**
 * Small, read-only summaries for the home screen: what arrived overnight (KakaoTalk, SMS, missed
 * calls) and a one-glance company status. Everything here is best effort — a missing permission,
 * an unconfigured company server or an unexpected JSON shape just yields zeros / null, never throws.
 */
import { getStoredCalls, isMissed } from './calls';
import * as company from './company';
import { collectMessages, getSms } from './inbox';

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
// report  : { totals, by_status:[{status,cnt}], recent_status_change:{today,last7days},
//             invoices:{this_month_total,last_month_total}, accounting_this_month:{income,expense,net} }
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
  const unpaid = int(a.delivered_unpaid_hint);
  if (unpaid && out.length < max) out.push({ title: '미수 가능(배송완료·입금 0)', sub: `${fmt(unpaid)}건`, status: '배송완료', filter: 'unpaid' });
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
export async function shipmentsPage(opts: { status?: string; code?: string; filter?: 'stuck' | 'unpaid'; page?: number }): Promise<ShipmentsPage> {
  const text = await company.fetchCompanyShipments({
    status: opts.status,
    code: opts.code,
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
  monthIncome: string | null; // 이번 달 수입 (회계 income)
  monthExpense: string | null; // 이번 달 지출 (회계 expense)
  monthNet: string | null; // 이번 달 수지 (수입-지출)
  invoiceThisMonth: string | null; // 이번 달 발행 인보이스 합계 (참고)
  invoiceLastMonth: string | null;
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
    const inv = (d.invoices as Row) ?? {};
    const acct = (d.accounting_this_month as Row) ?? {};
    const income = int(acct.income);
    const expense = int(acct.expense);
    const net = int(acct.net);
    const invThis = int(inv.this_month_total);
    const invLast = int(inv.last_month_total);
    const todayNew = int((d.recent_status_change as Row)?.today);
    const peso = (n: number | null) => (n !== null ? `₱${fmt(n)}` : null);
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
      monthIncome: peso(income),
      monthExpense: peso(expense),
      monthNet: peso(net),
      invoiceThisMonth: peso(invThis),
      invoiceLastMonth: peso(invLast),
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
export type MonthRow = { ym: string; revenue: Money[]; expense: Money[]; net: Money[] };
export type Finance = {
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
};

/** {PHP:x, KRW:y} → [{currency,amount}], PHP first, dropping missing currencies. */
function moneyList(o: unknown): Money[] {
  if (!o || typeof o !== 'object') return [];
  const rec = o as Row;
  const order = ['PHP', 'KRW', ...Object.keys(rec).filter((k) => k !== 'PHP' && k !== 'KRW')];
  const out: Money[] = [];
  for (const cur of order) {
    if (!(cur in rec)) continue;
    const n = int(rec[cur]);
    if (n !== null) out.push({ currency: cur, amount: n });
  }
  return out;
}

export async function companyFinance(): Promise<Finance | null> {
  if (!company.companyConfigured()) return null;
  try {
    const d = JSON.parse(await company.fetchCompanyFinance()) as Row;
    const cash = (d.cash_in_out as Row) ?? {};
    return {
      month: str(d.month),
      fx: int(d.fx_krw_per_php) ?? 24.7,
      funds: moneyList(d.funds),
      accounts: asArr(d.accounts)
        .map((r) => ({ id: int(r.id) ?? 0, name: str(r.name), currency: str(r.currency), balance: int(r.balance) ?? 0 }))
        .filter((a) => a.name !== ''),
      revenue: moneyList(d.revenue),
      expense: moneyList(d.expense),
      deposits: moneyList(cash.income),
      withdrawals: moneyList(cash.expense),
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
      })),
    };
  } catch {
    return null;
  }
}

/** Formats an amount with its currency symbol (₱ for PHP, ₩ for KRW, else the code). */
export function money(m: Money): string {
  const sym = m.currency === 'PHP' ? '₱' : m.currency === 'KRW' ? '₩' : m.currency + ' ';
  return `${sym}${fmt(Math.round(m.amount))}`;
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
