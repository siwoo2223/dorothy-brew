/**
 * 고정지출 자료 모으기: 회사 서버(dorothy_data.php rows 모드, 읽기만)의 장부(acct_transactions)를 fixedCost.ts가 쓰는 모양으로.
 * 원화 통장마다 따로 읽는다(account_id로 거르고 txn_date 최신순) → 통장별 '마지막으로 올라온 날'도 같이 안다.
 * fetchRows는 주입식(company.fetchCompanyRows) → tests/fixedCost.test.ts에서 네트워크 없이 돈다. 서버에 쓰는 호출은 없다.
 */
import type { AccountInfo, LedgerRow } from './fixedCost';

export type FetchRows = (opts: {
  table: string;
  limit?: number;
  offset?: number;
  whereCol?: string;
  whereVal?: string;
  order?: string;
  dir?: 'asc' | 'desc';
  sinceCol?: string;
  sinceVal?: string;
}) => Promise<string>;

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v).trim());
const ymd = (v: unknown) => s(v).match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';

function parse(text: string): { rows: Row[]; hasMore: boolean } {
  try {
    const j = JSON.parse(text) as { rows?: unknown; has_more?: unknown };
    const rows = Array.isArray(j?.rows) ? (j.rows as unknown[]).filter((r): r is Row => !!r && typeof r === 'object') : [];
    return { rows, hasMore: j?.has_more === true };
  } catch {
    return { rows: [], hasMore: false };
  }
}

const PAGE = 500;
const MAX_PAGES = 6;

/** 장부 행 → 나간 돈 줄(들어온 돈·금액 없는 줄은 뺀다). */
export function toLedgerRows(rows: readonly Row[]): LedgerRow[] {
  const out: LedgerRow[] = [];
  for (const r of rows) {
    const date = ymd(r.txn_date);
    const amount = Math.abs(Number(s(r.amount).replace(/,/g, '')));
    if (!date || !(amount > 0) || s(r.direction).toLowerCase() !== 'out') continue;
    out.push({ date, amount, memo: s(r.memo), category: s(r.category), txnType: s(r.txn_type).toLowerCase(), accountId: Number(r.account_id) || undefined });
  }
  return out;
}

/**
 * 원화 통장들의 since('YYYY-MM-DD') 이후 장부를 읽는다. 통장마다 마지막 거래 날짜(들어온 돈 포함)도 돌려준다.
 * 한 통장이라도 못 읽으면 던진다(반쪽 자료로 '빠졌다'고 하지 않게).
 */
export async function loadLedger(
  fetchRows: FetchRows,
  accounts: readonly { id: number; name: string }[],
  since: string,
): Promise<{ rows: LedgerRow[]; accounts: AccountInfo[]; truncated: boolean }> {
  const rows: LedgerRow[] = [];
  const infos: AccountInfo[] = [];
  let truncated = false;
  for (const a of accounts) {
    let lastDate = '';
    let offset = 0;
    let more = true;
    for (let page = 0; page < MAX_PAGES && more; page++) {
      const r = parse(await fetchRows({ table: 'acct_transactions', whereCol: 'account_id', whereVal: String(a.id), sinceCol: 'txn_date', sinceVal: since, order: 'txn_date', dir: 'desc', limit: PAGE, offset }));
      // 서버가 계좌 조건을 무시했을 때를 대비해 여기서도 거른다.
      const mine = r.rows.filter((x) => Number(x.account_id) === a.id && ymd(x.txn_date) >= since);
      for (const x of mine) if (ymd(x.txn_date) > lastDate) lastDate = ymd(x.txn_date);
      rows.push(...toLedgerRows(mine));
      offset += r.rows.length;
      more = r.hasMore && r.rows.length > 0;
    }
    if (more) truncated = true;
    infos.push({ id: a.id, name: a.name, lastDate });
  }
  return { rows, accounts: infos, truncated };
}
