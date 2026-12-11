/**
 * 가격 감시 (GitHub #245 ③ 숙소·항공 가격 내려가면 알림). 사장님이 준 페이지 주소를 이 폰이 백그라운드에서
 * 몇 시간마다 다시 읽어, 처음 본 값보다 내려가면 알림 + 대화 글을 남긴다. 읽기·알림만 한다 — 예약·결제는
 * 사장님이 대화에서 맡기고 PC 확인 카드를 하나씩 눌러야만 진행된다.
 *
 * 한계(정직하게): 가격을 화면 스크립트로 나중에 그리는 사이트(트립닷컴·아고다 일부 등)는 페이지 글에 값이 없어
 * 못 읽는다. 그래서 등록할 때 한 번 읽어 보고, 값이 안 보이면 등록하지 않고 그렇다고 말한다.
 *
 * 순수 함수(extractPrice·priceVerdict)는 tests/priceWatch.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Money = { amount: number; currency: string };
export type PriceWatch = {
  id: string;
  url: string;
  label: string;
  currency: string;
  first: number;
  last: number;
  /** 이 값 이하가 되면 알림(없으면 내려가기만 하면). */
  target: number | null;
  createdAt: string;
  checkedAt: string | null;
  note: string;
};

export const PRICE_WATCH_KEY = 'dorothy.priceWatches';
export const PRICE_WATCH_MAX = 5;
const CHECK_EVERY_MS = 3 * 3600000;

/* ───────────── 순수 함수 ───────────── */

const SYMBOL: Record<string, string> = { '₱': 'PHP', '₩': 'KRW', $: 'USD', '€': 'EUR', '¥': 'JPY', '￦': 'KRW' };

function num(s: string): number {
  const n = Number(String(s).replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

/** 페이지 글(HTML)에서 대표 가격 하나. 구조화된 값(JSON-LD·meta)을 먼저, 없으면 통화 표시가 붙은 첫 금액. 없으면 null. */
export function extractPrice(html: string): Money | null {
  const h = String(html ?? '').slice(0, 2_000_000);
  // 1) JSON-LD / 마이크로데이터: "lowPrice"·"price" + "priceCurrency"
  const cur = /"priceCurrency"\s*:\s*"([A-Z]{3})"/.exec(h)?.[1];
  for (const key of ['lowPrice', 'price']) {
    const m = new RegExp(`"${key}"\\s*:\\s*"?([0-9][0-9,]*(?:\\.[0-9]+)?)"?`).exec(h);
    if (m && cur) {
      const a = num(m[1]);
      if (a > 0) return { amount: a, currency: cur };
    }
  }
  // 2) meta 태그(og/product:price:amount + currency, itemprop=price)
  const metaAmt = /<meta[^>]+(?:property|itemprop)=["'](?:og:price:amount|product:price:amount|price)["'][^>]*content=["']([0-9][0-9,.]*)["']/i.exec(h)?.[1];
  const metaCur = /<meta[^>]+(?:property|itemprop)=["'](?:og:price:currency|product:price:currency|priceCurrency)["'][^>]*content=["']([A-Z]{3})["']/i.exec(h)?.[1];
  if (metaAmt && metaCur && num(metaAmt) > 0) return { amount: num(metaAmt), currency: metaCur };
  // 3) 보이는 글: 태그·스크립트를 뺀 글에서 ₱1,234 / PHP 1,234 / ₩120,000 / 120,000원 / $12.50
  const text = h
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8369;/g, '₱')
    .replace(/&#8361;/g, '₩');
  const re = /([₱₩￦$€¥])\s?([0-9][0-9,]*(?:\.[0-9]{1,2})?)|\b(PHP|KRW|USD|EUR|JPY)\s?([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*)\s?원/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const [amt, currency] = m[1] ? [m[2], SYMBOL[m[1]]] : m[3] ? [m[4], m[3]] : [m[5], 'KRW'];
    const a = num(amt);
    if (a > 0) return { amount: a, currency };
  }
  return null;
}

export function moneyText(m: Money): string {
  const sym: Record<string, string> = { PHP: '₱', KRW: '₩', USD: '$', EUR: '€', JPY: '¥' };
  const s = sym[m.currency];
  const n = m.amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return s ? `${s}${n}` : `${m.currency} ${n}`;
}

/**
 * 새로 읽은 값으로 판단. 통화가 다르면 비교하지 않는다(₱와 ₩를 섞어 계산하지 않음).
 * 알림은 지난번보다 내려갔고, 목표가가 있으면 목표가 이하일 때만.
 */
export function priceVerdict(w: Pick<PriceWatch, 'currency' | 'first' | 'last' | 'target'>, now: Money | null): { alert: boolean; note: string } {
  if (!now) return { alert: false, note: '이번엔 가격을 못 읽었어요' };
  if (now.currency !== w.currency) return { alert: false, note: `통화가 바뀌어 비교하지 않음(${now.currency})` };
  const was = moneyText({ amount: w.last, currency: w.currency });
  const is = moneyText(now);
  if (now.amount < w.last) {
    if (w.target != null && now.amount > w.target) return { alert: false, note: `${was} → ${is}(목표 ${moneyText({ amount: w.target, currency: w.currency })}까지는 아직)` };
    return { alert: true, note: `${was} → ${is}` };
  }
  if (now.amount > w.last) return { alert: false, note: `${was} → ${is}(올랐어요)` };
  return { alert: false, note: `그대로 ${is}` };
}

/* ───────────── 저장 ───────────── */

export async function readPriceWatches(): Promise<PriceWatch[]> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(PRICE_WATCH_KEY)) || '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.url === 'string') : [];
  } catch {
    return [];
  }
}

async function save(list: PriceWatch[]): Promise<void> {
  await AsyncStorage.setItem(PRICE_WATCH_KEY, JSON.stringify(list.slice(0, PRICE_WATCH_MAX)));
}

export function safeUrl(raw: string): string {
  try {
    const u = new URL(String(raw ?? '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

export async function fetchPrice(url: string, timeoutMs = 20000): Promise<Money | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36', 'Accept-Language': 'ko,en;q=0.8' } });
    if (!r.ok) return null;
    return extractPrice(await r.text());
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function addPriceWatch(input: { url: string; label: string; target: number | null }): Promise<{ ok: boolean; message: string; watch?: PriceWatch }> {
  const url = safeUrl(input.url);
  if (!url) return { ok: false, message: '주소가 올바르지 않아요(https://… 페이지 주소가 필요해요).' };
  const list = await readPriceWatches();
  if (list.some((w) => w.url === url)) return { ok: false, message: '이 주소는 이미 가격 감시 중이에요.' };
  if (list.length >= PRICE_WATCH_MAX) return { ok: false, message: `가격 감시는 ${PRICE_WATCH_MAX}개까지예요. 하나를 지운 뒤 다시 해 주세요.` };
  const now = await fetchPrice(url);
  if (!now) {
    return {
      ok: false,
      message: '이 페이지에서는 가격을 읽지 못해 등록하지 않았어요. 가격을 화면 스크립트로 나중에 그리는 사이트(트립닷컴·아고다 일부 등)는 이 폰이 직접 못 읽어요.',
    };
  }
  const w: PriceWatch = {
    id: `pw${Date.now().toString(36)}`,
    url,
    label: String(input.label ?? '').trim().slice(0, 60) || new URL(url).hostname,
    currency: now.currency,
    first: now.amount,
    last: now.amount,
    target: input.target != null && Number(input.target) > 0 ? Number(input.target) : null,
    createdAt: new Date().toISOString(),
    checkedAt: new Date().toISOString(),
    note: `처음 값 ${moneyText(now)}`,
  };
  await save([w, ...list]);
  return { ok: true, message: `등록했어요. 지금 값 ${moneyText(now)} — 약 3시간마다 확인해서 내려가면 알려 드려요.`, watch: w };
}

export async function deletePriceWatch(idOrUrl: string): Promise<boolean> {
  const list = await readPriceWatches();
  const next = list.filter((w) => w.id !== idOrUrl && w.url !== idOrUrl);
  if (next.length === list.length) return false;
  await save(next);
  return true;
}

export function priceWatchListText(list: PriceWatch[]): string {
  if (!list.length) return '가격 감시가 없어요.';
  return list
    .map((w) => `- ${w.id} · ${w.label}: 처음 ${moneyText({ amount: w.first, currency: w.currency })}, 최근 ${moneyText({ amount: w.last, currency: w.currency })}${w.target != null ? `, 목표 ${moneyText({ amount: w.target, currency: w.currency })}` : ''} · ${w.note} · ${w.url}`)
    .join('\n');
}

/** 백그라운드: 3시간 지난 것만 다시 읽는다. 내려가면 onDrop(대화 글·알림). */
export async function checkPriceWatches(onDrop: (w: PriceWatch, note: string) => Promise<void>, nowMs = Date.now()): Promise<number> {
  const list = await readPriceWatches();
  let alerts = 0;
  for (const w of list) {
    if (w.checkedAt && nowMs - Date.parse(w.checkedAt) < CHECK_EVERY_MS) continue;
    const now = await fetchPrice(w.url);
    const v = priceVerdict(w, now);
    w.checkedAt = new Date(nowMs).toISOString();
    w.note = v.note;
    if (now && now.currency === w.currency) w.last = now.amount;
    if (v.alert) {
      alerts++;
      await onDrop(w, v.note);
    }
  }
  // 그사이 지운 감시를 되살리지 않게, 지금 저장된 목록에 있는 것만 바꿔 넣는다.
  const fresh = await readPriceWatches();
  const byId = new Map(list.map((w) => [w.id, w] as const));
  await save(fresh.map((w) => byId.get(w.id) ?? w));
  return alerts;
}
