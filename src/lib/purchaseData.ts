/**
 * 구매팀 자료 모으기: 회사 서버(dorothy_data.php rows 모드, 읽기만)의 무역 표를 purchaseInsight.ts가 쓰는 모양으로 바꾼다.
 *
 * 서버 표(kf-project, 2026-12-15 기준 — 모두 Dorothy 읽기 허용 목록에 있음):
 *  - trade_purchases: 한 줄 = 한 품목 = 한 재고 로트. purchase_date·supplier·item_name·spec·qty·unit·unit_cost·total_cost·
 *    currency(PHP|KRW)·fx_krw_per_php(구매 때 환율, 표시용)·qty_remaining·location(korea|manila|sold)·voyage_id·source_txn_id·batch_id.
 *    나눠 싣기를 하면 같은 매입이 같은 구매일의 여러 줄로 쪼개진다(수량을 더하면 원래 수량).
 *  - voyages: id·voyage_code·mode(AIR|FROZEN|DRY)·departure_date·arrival_date. 마감일·남은 CBM 칸은 없다.
 *  - trade_sales(id·sale_date) + trade_sale_items(sale_id·purchase_id·qty): 판매 속도용.
 * 품목 마스터·공급사 표는 없다(이름은 자유 입력) → 품목은 item_name + spec 글자로 묶는다.
 *
 * fetchRows는 주입식(company.fetchCompanyRows) → tests/purchaseInsight.test.ts에서 네트워크 없이 돈다.
 */
import { normItem, type PurchaseLine, type SaleLine, type StockInfo, type VoyageSlot } from './purchaseInsight';

export type FetchRows = (opts: {
  table: string;
  limit?: number;
  offset?: number;
  q?: string;
  order?: string;
  dir?: 'asc' | 'desc';
  sinceCol?: string;
  sinceVal?: string;
}) => Promise<string>;

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v).trim());
const ymd = (v: unknown) => s(v).match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
const n = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const x = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(x) ? x : null;
};

function parse(text: string): { rows: Row[]; hasMore: boolean } {
  try {
    const j = JSON.parse(text) as { rows?: unknown; has_more?: unknown };
    const rows = Array.isArray(j?.rows) ? (j.rows as unknown[]).filter((r): r is Row => !!r && typeof r === 'object') : [];
    return { rows, hasMore: j?.has_more === true };
  } catch {
    return { rows: [], hasMore: false };
  }
}

const PAGE = 500; // 서버 rows 모드 한도
const MAX_PAGES = 4;

/** 여러 쪽 읽기(has_more가 끝날 때까지, 최대 MAX_PAGES). */
async function readAll(fetchRows: FetchRows, opts: Parameters<FetchRows>[0], maxPages = MAX_PAGES): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows: Row[] = [];
  for (let page = 0; page < maxPages; page++) {
    const r = parse(await fetchRows({ ...opts, limit: PAGE, offset: page * PAGE }));
    rows.push(...r.rows);
    if (!r.hasMore) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/** 품목 이름(item_name + spec). */
export const itemName = (r: Row) => [s(r.item_name), s(r.spec)].filter(Boolean).join(' ');

/** voyages 행 → 항차(코드·종류·출항·도착). id로 찾을 수 있게 지도도. */
export function toVoyages(rows: readonly Row[]): { slots: VoyageSlot[]; byId: Map<string, VoyageSlot> } {
  const slots: VoyageSlot[] = [];
  const byId = new Map<string, VoyageSlot>();
  for (const r of rows) {
    const code = s(r.voyage_code).toUpperCase();
    if (!code) continue;
    const arrival = ymd(r.arrival_date) || ymd(r.mict_arrival_date);
    const v: VoyageSlot = { code, mode: s(r.mode).toUpperCase() || code.replace(/\d+$/, ''), departure: ymd(r.departure_date), ...(arrival ? { arrival } : {}) };
    if (s(r.id)) byId.set(s(r.id), v);
    if (v.departure) slots.push(v);
  }
  return { slots, byId };
}

/** trade_purchases 행 → 매입 줄 + 품목별 지금 재고(한국·마닐라 남은 수량). */
export function toPurchases(rows: readonly Row[], voyageById: ReadonlyMap<string, VoyageSlot> = new Map()): {
  lines: PurchaseLine[];
  stock: Record<string, StockInfo>;
  itemByPurchaseId: Map<string, string>;
} {
  const lines: PurchaseLine[] = [];
  const stock: Record<string, StockInfo> = {};
  const itemByPurchaseId = new Map<string, string>();
  for (const r of rows) {
    const item = itemName(r);
    const date = ymd(r.purchase_date);
    if (!item || !date) continue;
    const key = normItem(item);
    if (s(r.id)) itemByPurchaseId.set(s(r.id), key);
    const voyage = voyageById.get(s(r.voyage_id));
    lines.push({
      date,
      item,
      supplier: s(r.supplier) || undefined,
      qty: n(r.qty),
      unit: s(r.unit) || undefined,
      unitPrice: n(r.unit_cost),
      amount: n(r.total_cost),
      currency: s(r.currency).toUpperCase(),
      fxKrwPerPhp: n(r.fx_krw_per_php),
      ...(voyage ? { voyages: [voyage.code] } : {}),
    });
    const left = n(r.qty_remaining);
    const loc = s(r.location).toLowerCase();
    if (left != null && left > 0 && (loc === 'korea' || loc === 'manila')) {
      const st = (stock[key] ??= { kr: 0, ph: 0 });
      if (loc === 'korea') st.kr = (st.kr ?? 0) + left;
      else st.ph = (st.ph ?? 0) + left;
    }
  }
  return { lines, stock, itemByPurchaseId };
}

/** trade_sales + trade_sale_items → 판매 줄(품목은 판 로트의 매입 품목). 모르는 로트·날짜는 뺀다. */
export function toSales(sales: readonly Row[], items: readonly Row[], itemByPurchaseId: ReadonlyMap<string, string>): SaleLine[] {
  const dateOf = new Map<string, string>();
  for (const r of sales) if (s(r.id) && ymd(r.sale_date)) dateOf.set(s(r.id), ymd(r.sale_date));
  const out: SaleLine[] = [];
  for (const r of items) {
    const date = dateOf.get(s(r.sale_id));
    const item = itemByPurchaseId.get(s(r.purchase_id));
    if (date && item) out.push({ date, item, qty: n(r.qty) });
  }
  return out;
}

export type PurchaseData = {
  purchases: PurchaseLine[];
  sales: SaleLine[];
  stock: Record<string, StockInfo>;
  voyages: VoyageSlot[];
  /** 읽다가 못 한 것·잘린 것(보고서에 그대로 적음). */
  notes: string[];
};

const minusDays = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - d * 86_400_000).toISOString().slice(0, 10);

/**
 * 서버에서 읽기: 최근 2년 매입, 항차 목록, 최근 판매(salesWindowDays). 매입만 꼭 필요하고 나머지는 실패해도 계속한다.
 * query가 있으면 매입은 그 낱말이 든 줄만(서버 q 검색: 품목·규격·공급사·메모).
 */
export async function loadPurchaseData(fetchRows: FetchRows, o: { today: string; query?: string; years?: number; salesWindowDays?: number }): Promise<PurchaseData> {
  const notes: string[] = [];
  const since = minusDays(o.today, Math.round((o.years ?? 2) * 365));
  const salesSince = minusDays(o.today, o.salesWindowDays ?? 90);

  const voyageRows = await readAll(fetchRows, { table: 'voyages', order: 'id', dir: 'desc' }, 1).catch((e) => {
    notes.push(`항차 목록을 못 읽음(${e instanceof Error ? e.message : String(e)}) — 항차 추천 없이 계산`);
    return { rows: [] as Row[], truncated: false };
  });
  const { slots, byId } = toVoyages(voyageRows.rows);

  const purchaseRows = await readAll(fetchRows, {
    table: 'trade_purchases',
    order: 'purchase_date',
    dir: 'asc',
    sinceCol: 'purchase_date',
    sinceVal: since,
    ...(o.query?.trim() ? { q: o.query.trim() } : {}),
  });
  if (purchaseRows.truncated) notes.push(`매입이 많아 ${PAGE * MAX_PAGES}줄까지만 읽음(오래된 것부터) — 품목을 좁혀 다시 보세요`);
  const { lines, stock, itemByPurchaseId } = toPurchases(purchaseRows.rows, byId);

  let sales: SaleLine[] = [];
  try {
    const [saleRows, itemRows] = await Promise.all([
      readAll(fetchRows, { table: 'trade_sales', order: 'sale_date', dir: 'asc', sinceCol: 'sale_date', sinceVal: salesSince }, 2),
      readAll(fetchRows, { table: 'trade_sale_items', order: 'id', dir: 'desc' }, 2),
    ]);
    sales = toSales(saleRows.rows, itemRows.rows, itemByPurchaseId);
  } catch (e) {
    notes.push(`판매 기록을 못 읽음(${e instanceof Error ? e.message : String(e)}) — 재고 기준 예측 없이 주기로만`);
  }
  return { purchases: lines, sales, stock: sales.length ? stock : {}, voyages: slots, notes };
}
