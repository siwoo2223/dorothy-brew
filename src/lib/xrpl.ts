// XRP 원장(XRPL) 읽기 전용 조회: 주소의 최근 거래(입금·출금)와 거래 해시 하나의 상태.
// 공개 XRPL 서버의 JSON-RPC(account_tx, tx)만 부른다. 서명·송금·지갑 기능은 없고, 앞으로도 넣지 않는다
// (개인키·시드를 받는 함수도, submit 같은 쓰기 메서드도 이 파일에 없다).
// 금액은 원장에 적힌 그대로: XRP는 drops(1 XRP = 1,000,000 drops)를 문자열로 정확히 바꾸고, 다른 통화(발행 토큰)는
// 통화 코드 + 발행자 주소를 붙여 따로 둔다. 서로 다른 통화를 환산하거나 더하지 않는다.
// 지급(Payment)은 meta.delivered_amount(실제로 전달된 금액)를 쓴다 — 부분 지급(partial payment)은 Amount보다 적게 갈 수 있다.
import AsyncStorage from '@react-native-async-storage/async-storage';

/** 공개 XRPL JSON-RPC 서버(앞에서부터 시도, 안 되면 다음). */
export const XRPL_SERVERS = ['https://xrplcluster.com/', 'https://s1.ripple.com:51234/', 'https://s2.ripple.com:51234/'];
/** 리플 기준 시각(2000-01-01 UTC)과 유닉스 기준 시각의 차이(초). */
export const RIPPLE_EPOCH_OFFSET = 946684800;
/** 날짜로 거를 때 거슬러 올라가 읽을 최대 거래 수. */
export const MAX_SCAN = 200;
const PAGE = 100;
const TIMEOUT_MS = 12_000;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const TF_PARTIAL_PAYMENT = 0x00020000;
const ADDRESS_KEY = 'dorothy.xrpl.address';

// ── 검사 ──────────────────────────────────────────────

/** 클래식 XRP 주소(r로 시작, base58: 0·O·I·l 없음, 25~35자). 체크섬까지는 보지 않는다(없는 주소는 서버가 actNotFound로 알려 줌). */
export function isXrpAddress(s: unknown): s is string {
  return typeof s === 'string' && /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(s);
}

/** 거래 해시: 16진수 64자. */
export function isTxHash(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9A-Fa-f]{64}$/.test(s);
}

// ── 시각 ──────────────────────────────────────────────

/** 리플 시각(2000-01-01부터 초) → JS Date. */
export function rippleTimeToDate(sec: number): Date {
  return new Date((sec + RIPPLE_EPOCH_OFFSET) * 1000);
}

/** 마닐라 시각 'YYYY-MM-DD HH:mm'(마닐라는 서머타임 없음: 고정 +8시간). */
export function manilaStamp(d: Date): string {
  const m = new Date(d.getTime() + MANILA_OFFSET_MS).toISOString();
  return `${m.slice(0, 10)} ${m.slice(11, 16)}`;
}

/**
 * '2026-12-04', '2026/12/4', '12/4', '12.4', '12월 4일' → 그날 마닐라 0시. 연도가 없으면 올해(마닐라),
 * 그날이 아직 안 왔으면 작년. 못 읽으면 null.
 */
export function parseSince(s: string | null | undefined, now: Date = new Date()): Date | null {
  const t = String(s ?? '').trim();
  if (!t) return null;
  let y: number | null = null;
  let mo: number;
  let d: number;
  let m = t.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (m) {
    y = +m[1];
    mo = +m[2];
    d = +m[3];
  } else if ((m = t.match(/^(\d{1,2})\s*[/.]\s*(\d{1,2})/) ?? t.match(/^(\d{1,2})\s*월\s*(\d{1,2})\s*일?/))) {
    mo = +m[1];
    d = +m[2];
  } else {
    return null;
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const at = (yy: number) => new Date(Date.UTC(yy, mo - 1, d) - MANILA_OFFSET_MS);
  if (y !== null) return at(y);
  const thisYear = new Date(now.getTime() + MANILA_OFFSET_MS).getUTCFullYear();
  const guess = at(thisYear);
  return guess.getTime() > now.getTime() ? at(thisYear - 1) : guess;
}

// ── 금액 ──────────────────────────────────────────────

export type XrpAmount = { currency: 'XRP'; value: string; issuer?: undefined } | { currency: string; value: string; issuer: string };

/** drops 문자열 → XRP 문자열(부동소수 없이 정확히: '1234567' → '1.234567'). */
export function dropsToXrp(drops: string): string {
  const neg = drops.startsWith('-');
  const digits = (neg ? drops.slice(1) : drops).replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(digits)) return drops;
  const padded = digits.padStart(7, '0');
  const whole = padded.slice(0, -6).replace(/^0+(?=\d)/, '');
  const frac = padded.slice(-6).replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** 40자리 16진 통화 코드는 읽을 수 있는 글자면 풀어 쓴다(예: 534F4C4F00… → SOLO). 아니면 그대로. */
export function currencyLabel(code: string): string {
  if (/^[0-9A-Fa-f]{40}$/.test(code)) {
    const bytes = code.match(/../g)!.map((h) => parseInt(h, 16));
    const text = String.fromCharCode(...bytes).replace(/\0+$/, '');
    if (text && /^[\x20-\x7E]+$/.test(text)) return text;
  }
  return code;
}

/** 원장의 금액(drops 문자열 또는 {value,currency,issuer}) → XrpAmount. 모르면 null. */
export function parseAmount(a: unknown): XrpAmount | null {
  if (typeof a === 'string' && /^-?\d+$/.test(a)) return { currency: 'XRP', value: dropsToXrp(a) };
  if (a && typeof a === 'object') {
    const o = a as Record<string, unknown>;
    if (typeof o.value === 'string' && typeof o.currency === 'string') {
      if (o.currency === 'XRP' && !o.issuer) return { currency: 'XRP', value: o.value };
      return { currency: currencyLabel(o.currency), value: o.value, issuer: String(o.issuer ?? '') };
    }
  }
  return null;
}

/** '25 XRP' / '100 USD (발행 rXXX…)'. 환산하지 않는다. */
export function amountText(a: XrpAmount | null): string {
  if (!a) return '금액 알 수 없음';
  return a.currency === 'XRP' ? `${a.value} XRP` : `${a.value} ${a.currency} (발행 ${a.issuer})`;
}

// ── 거래 한 건 ──────────────────────────────────────────────

export type Direction = 'in' | 'out' | 'self' | 'other';
export type XrpTx = {
  hash: string;
  type: string;
  date: Date | null;
  /** tesSUCCESS, tecPATH_PARTIAL … (모르면 '') */
  result: string;
  validated: boolean;
  ledger: number | null;
  direction: Direction;
  from: string;
  to: string | null;
  /** 이 주소 기준 상대 주소(입금이면 보낸 곳, 출금이면 받는 곳). */
  counterparty: string | null;
  /** 성공한 지급이면 실제로 전달된 금액(delivered_amount), 아니면 요청 금액. */
  amount: XrpAmount | null;
  /** amount가 실제 전달 금액인지(성공 + delivered_amount 확인). */
  delivered: boolean;
  /** 부분 지급 표시가 켜진 지급. */
  partial: boolean;
  destinationTag: number | null;
  fee: string | null;
};

const DIRECTION_LABEL: Record<Direction, string> = { in: '입금', out: '출금', self: '자기 자신', other: '기타' };

/**
 * account_tx의 한 줄이나 tx 결과(API v1: 필드가 바로 / v2: tx_json + hash + meta) → XrpTx.
 * account: 기준 주소(없으면 방향은 'other').
 */
export function parseTx(entry: unknown, account?: string): XrpTx | null {
  if (!entry || typeof entry !== 'object') return null;
  const e = entry as Record<string, unknown>;
  const tx = (e.tx_json ?? e.tx ?? e) as Record<string, unknown>;
  if (!tx || typeof tx !== 'object' || typeof tx.TransactionType !== 'string') return null;
  const meta = (e.meta ?? e.metaData ?? tx.meta ?? tx.metaData) as Record<string, unknown> | undefined;
  const hash = String(e.hash ?? tx.hash ?? '');
  const result = meta && typeof meta.TransactionResult === 'string' ? meta.TransactionResult : '';
  let date: Date | null = null;
  const rawDate = tx.date ?? e.date;
  if (typeof rawDate === 'number') date = rippleTimeToDate(rawDate);
  else if (typeof e.close_time_iso === 'string' && !Number.isNaN(Date.parse(e.close_time_iso))) date = new Date(e.close_time_iso);
  const from = String(tx.Account ?? '');
  const to = typeof tx.Destination === 'string' ? tx.Destination : null;
  const type = tx.TransactionType as string;
  const requested = parseAmount(tx.Amount ?? tx.DeliverMax);
  const success = result === 'tesSUCCESS';
  let amount = requested;
  let delivered = false;
  if (type === 'Payment' && success && meta) {
    // 'unavailable'(2014년 이전 거래)이면 Amount로 두되 '확인됨'으로 표시하지 않는다.
    const d = parseAmount(meta.delivered_amount ?? meta.DeliveredAmount);
    if (d) {
      amount = d;
      delivered = true;
    }
  }
  let direction: Direction = 'other';
  let counterparty: string | null = to ?? null;
  if (account && type === 'Payment') {
    if (from === account && to === account) direction = 'self';
    else if (to === account) {
      direction = 'in';
      counterparty = from;
    } else if (from === account) direction = 'out';
  } else if (account && from !== account) {
    counterparty = from;
  }
  const flags = typeof tx.Flags === 'number' ? tx.Flags : 0;
  const ledger = typeof (e.ledger_index ?? tx.ledger_index) === 'number' ? Number(e.ledger_index ?? tx.ledger_index) : null;
  return {
    hash: hash.toUpperCase(),
    type,
    date,
    result,
    validated: e.validated === true || tx.validated === true,
    ledger,
    direction,
    from,
    to,
    counterparty,
    amount,
    delivered,
    partial: type === 'Payment' && (flags & TF_PARTIAL_PAYMENT) !== 0,
    destinationTag: typeof tx.DestinationTag === 'number' ? tx.DestinationTag : null,
    fee: typeof tx.Fee === 'string' ? dropsToXrp(tx.Fee) : null,
  };
}

/** 모델·사장님께 보여 줄 한 줄. 값은 원장 그대로(합치거나 반올림하지 않음). */
export function txLine(t: XrpTx, opts: { sentBefore?: boolean } = {}): string {
  const parts = [
    t.date ? `${manilaStamp(t.date)} (마닐라)` : '날짜 모름',
    t.type === 'Payment' ? DIRECTION_LABEL[t.direction] : `${DIRECTION_LABEL[t.direction]}(${t.type})`,
  ];
  if (t.direction === 'in') parts.push(`보낸 주소 ${t.counterparty}`);
  else if (t.direction === 'out') parts.push(`받는 주소 ${t.counterparty}`);
  else if (t.counterparty) parts.push(`상대 ${t.counterparty}`);
  if (t.amount) {
    const ok = t.result === 'tesSUCCESS';
    parts.push(`${amountText(t.amount)}${t.type !== 'Payment' ? '' : ok ? (t.delivered ? ' (실제 전달 금액)' : ' (전달 금액 미확인, 요청 금액)') : ' (요청 금액 — 전달 안 됨)'}`);
  }
  if (t.partial) parts.push('부분 지급 표시');
  if (t.destinationTag !== null) parts.push(`데스티네이션 태그 ${t.destinationTag}`);
  parts.push(`결과 ${t.result || '모름'}${t.validated ? '' : ' (아직 확정 전)'}`);
  if (opts.sentBefore) parts.push('이 주소로 보낸 적 있음(반송·환불일 수 있음)');
  parts.push(`TX ${t.hash}`);
  return `- ${parts.join(' · ')}`;
}

// ── 서버 호출 ──────────────────────────────────────────────

export type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** 원장이 '없다'고 답한 경우(다른 서버에 물어도 같음): 그대로 사장님께 전할 한국어. */
export class XrplAnswerError extends Error {}

const ERROR_TEXT: Record<string, string> = {
  actNotFound: '이 주소는 XRP 원장에 없어요(아직 활성화되지 않았거나 주소가 틀렸어요).',
  actMalformed: 'XRP 주소 형식이 맞지 않아요.',
  txnNotFound: '이 해시의 거래를 원장에서 찾지 못했어요(해시가 틀렸거나 아직 반영 전일 수 있어요).',
  notImpl: '이 서버가 그 조회를 지원하지 않아요.',
};

/** 서버 하나에 한 번 요청. 서버 사정(바쁨·끊김·HTTP 오류)이면 일반 Error, 원장의 답(없음 등)이면 XrplAnswerError. */
async function rpcOnce(server: string, method: string, params: Record<string, unknown>, fetcher: Fetcher): Promise<Record<string, unknown>> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetcher(server, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, params: [params] }),
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { result?: Record<string, unknown> };
    const r = body?.result;
    if (!r || typeof r !== 'object') throw new Error('빈 응답');
    if (r.status === 'error' || r.error) {
      const code = String(r.error ?? '');
      if (ERROR_TEXT[code] && code !== 'notImpl') throw new XrplAnswerError(ERROR_TEXT[code]);
      throw new Error(code || '오류');
    }
    return r;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 서버를 차례로 시도. 모두 안 되면 한국어 오류. job은 같은 서버에서 끝까지(marker는 서버마다 다를 수 있어서). */
async function withServers<T>(job: (call: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>, server: string) => Promise<T>, fetcher: Fetcher, servers = XRPL_SERVERS): Promise<{ value: T; server: string }> {
  let last = '';
  for (const server of servers) {
    try {
      const value = await job((m, p) => rpcOnce(server, m, p, fetcher), server);
      return { value, server };
    } catch (e) {
      if (e instanceof XrplAnswerError) throw e;
      last = e instanceof Error ? (e.name === 'AbortError' ? '응답 시간 초과' : e.message) : String(e);
    }
  }
  throw new Error(`XRP 원장 서버에 연결하지 못했어요(${last || '응답 없음'}). 인터넷을 확인하고 잠시 후 다시 해 주세요.`);
}

const defaultFetcher: Fetcher = (url, init) => fetch(url, init);
const hostOf = (u: string) => u.replace(/^https?:\/\//, '').replace(/\/.*$/, '');

export type AccountTxResult = { txs: XrpTx[]; server: string; more: boolean; scanned: number };

/**
 * 주소의 최근 거래(최신순). since가 있으면 그 시각 이후만, 필요하면 marker로 더 거슬러 읽는다(최대 MAX_SCAN건).
 * limit: 돌려줄 최대 건수.
 */
export async function fetchAccountTx(
  address: string,
  opts: { limit?: number; since?: Date | null; direction?: 'in' | 'out' | null } = {},
  fetcher: Fetcher = defaultFetcher,
  servers = XRPL_SERVERS,
): Promise<AccountTxResult> {
  if (!isXrpAddress(address)) throw new XrplAnswerError('XRP 주소 형식이 아니에요(r로 시작하는 25~35자 주소여야 해요).');
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 20)), 100);
  const since = opts.since ?? null;
  const want = (t: XrpTx) => (!since || (t.date !== null && t.date.getTime() >= since.getTime())) && (!opts.direction || t.direction === opts.direction);
  const { value, server } = await withServers(
    async (call) => {
      const out: XrpTx[] = [];
      let marker: unknown;
      let scanned = 0;
      let more = false;
      const cap = since || opts.direction ? MAX_SCAN : limit;
      for (;;) {
        const r = await call('account_tx', {
          account: address,
          limit: Math.min(PAGE, cap - scanned),
          forward: false,
          ledger_index_min: -1,
          ledger_index_max: -1,
          ...(marker ? { marker } : {}),
        });
        const list = Array.isArray(r.transactions) ? r.transactions : [];
        let reachedOld = false;
        for (const raw of list) {
          const t = parseTx(raw, address);
          if (!t) continue;
          scanned++;
          if (since && t.date && t.date.getTime() < since.getTime()) reachedOld = true;
          if (want(t) && out.length < limit) out.push(t);
        }
        marker = r.marker;
        if (out.length >= limit || reachedOld || !marker || !list.length) {
          more = !!marker && !reachedOld;
          break;
        }
        if (scanned >= cap) {
          more = true;
          break;
        }
      }
      return { txs: out, more, scanned };
    },
    fetcher,
    servers,
  );
  return { ...value, server: hostOf(server) };
}

/** 거래 해시 하나의 상태. */
export async function fetchTx(hash: string, fetcher: Fetcher = defaultFetcher, servers = XRPL_SERVERS): Promise<{ tx: XrpTx; server: string }> {
  if (!isTxHash(hash)) throw new XrplAnswerError('거래 해시 형식이 아니에요(16진수 64자여야 해요).');
  const { value, server } = await withServers(async (call) => {
    const r = await call('tx', { transaction: hash.toUpperCase(), binary: false });
    const t = parseTx(r);
    if (!t) throw new XrplAnswerError('거래 내용을 읽지 못했어요.');
    if (!t.hash) t.hash = hash.toUpperCase();
    return t;
  }, fetcher, servers);
  return { tx: value, server: hostOf(server) };
}

// ── 사장님께 보여 줄 글 ──────────────────────────────────────────────

/** 입금 중 '이 주소로 전에 보낸 적 있는 상대'에서 온 것 표시용(가져온 목록 안에서만 본다). */
function sentBeforeSet(txs: XrpTx[]): Set<string> {
  return new Set(txs.filter((t) => t.direction === 'out' && t.counterparty).map((t) => t.counterparty as string));
}

export function accountTxText(address: string, r: AccountTxResult, opts: { since?: Date | null; direction?: 'in' | 'out' | null } = {}): string {
  const filt = [
    opts.since ? `${manilaStamp(opts.since).slice(0, 10)} 이후` : '',
    opts.direction === 'in' ? '입금만' : opts.direction === 'out' ? '출금만' : '',
  ].filter(Boolean).join(', ');
  const head = `XRP 원장 조회(읽기 전용, 서버 ${r.server}) · 주소 ${address}${filt ? ` · ${filt}` : ''}`;
  if (!r.txs.length) {
    const scope = r.more ? ` (최근 ${r.scanned}건까지만 살펴봄 — 더 오래된 거래는 안 봤음)` : '';
    return `${head}\n조건에 맞는 거래 없음${scope}. 없다고만 답하고 짐작하지 말 것.`;
  }
  const sent = sentBeforeSet(r.txs);
  const lines = r.txs.map((t) => txLine(t, { sentBefore: t.direction === 'in' && !!t.counterparty && sent.has(t.counterparty) }));
  return [
    `${head}\n${r.txs.length}건(최신순, 시각은 마닐라):`,
    ...lines,
    r.more ? '(더 오래된 거래가 더 있음)' : '',
    '금액은 통화별로 원장 값 그대로이며 서로 더하거나 환산하지 않음. 거래 확인: https://xrpscan.com/tx/<TX>',
  ].filter(Boolean).join('\n');
}

export function txText(t: XrpTx, server: string): string {
  return [
    `XRP 거래 조회(읽기 전용, 서버 ${server}):`,
    txLine(t),
    `보낸 주소 ${t.from}${t.to ? ` → 받는 주소 ${t.to}` : ''}${t.fee ? ` · 수수료 ${t.fee} XRP` : ''}${t.ledger !== null ? ` · 원장 번호 ${t.ledger}` : ''}`,
    t.validated ? (t.result === 'tesSUCCESS' ? '상태: 확정·성공' : `상태: 확정됐지만 실패(${t.result}) — 금액은 전달되지 않음`) : '상태: 아직 확정 전(잠시 후 다시 확인)',
    `https://xrpscan.com/tx/${t.hash}`,
  ].join('\n');
}

// ── 저장한 기본 주소(설정) ──────────────────────────────────────────────

type KV = Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem'>;

export async function savedXrpAddress(store: KV = AsyncStorage): Promise<string | null> {
  const v = await store.getItem(ADDRESS_KEY).catch(() => null);
  return isXrpAddress(v) ? v : null;
}

/** 기본 주소 저장(null이면 지움). 반환은 한국어 결과 한 줄. */
export async function setSavedXrpAddress(address: string | null, store: KV = AsyncStorage): Promise<string> {
  if (address === null || address === '') {
    await store.removeItem(ADDRESS_KEY);
    return '저장해 둔 XRP 주소를 지웠어요.';
  }
  const a = address.trim();
  if (!isXrpAddress(a)) return 'XRP 주소 형식이 아니라 저장하지 않았어요(r로 시작하는 25~35자).';
  await store.setItem(ADDRESS_KEY, a);
  return `XRP 기본 주소를 저장했어요: ${a}. 이제 주소 없이 "입금 들어왔어?"라고 물으면 이 주소로 조회해요.`;
}
