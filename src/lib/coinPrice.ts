/**
 * 코인 시세(읽기만, 로그인·키 없음): 바이낸스 공개 시세의 지금 값과 봉으로 24시간 변화·구간 고저·삼중 스토캐스틱을 계산한다.
 * 삼중 스토캐스틱은 사장님 기준(Leo-Brain 트레이딩-공부): 소파동 5-3-3, 중파동 10-5-5, 대파동 20-10-10.
 * 마감된 봉만 쓴다(진행 중인 봉을 넣으면 물을 때마다 값이 달라짐). 매매 판단·주문은 없다 → tests/coinPrice.test.ts.
 */
export type Candle = { open: number; high: number; low: number; close: number; volume: number; closeTime: number };
export const COINS = ['BTC', 'ETH', 'SOL', 'XRP'] as const;
export type Coin = (typeof COINS)[number];
export const WAVES = [
  { name: '소파동', n: 5, k: 3, d: 3 },
  { name: '중파동', n: 10, k: 5, d: 5 },
  { name: '대파동', n: 20, k: 10, d: 10 },
] as const;
const FRAMES = [
  { id: '15m', name: '15분봉' },
  { id: '1h', name: '1시간봉' },
  { id: '4h', name: '4시간봉' },
  { id: '1d', name: '일봉' },
] as const;
/** 같은 공개 시세를 주는 주소(앞 주소가 막힌 통신사면 다음 것). */
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
function sma(list: number[], n: number): number[] {
  return list.length < n ? [] : list.slice(n - 1).map((_, i) => avg(list.slice(i, i + n)));
}

/** 슬로 스토캐스틱(n-k-d)의 마지막 K·D. 봉이 모자라면 null. */
export function stochastic(c: Candle[], n: number, k: number, d: number): { k: number; d: number } | null {
  const raw: number[] = [];
  for (let i = n - 1; i < c.length; i++) {
    const w = c.slice(i - n + 1, i + 1);
    const hi = Math.max(...w.map((x) => x.high));
    const lo = Math.min(...w.map((x) => x.low));
    raw.push(hi === lo ? 50 : ((c[i].close - lo) / (hi - lo)) * 100);
  }
  const ks = sma(raw, k);
  const ds = sma(ks, d);
  return ds.length ? { k: ks[ks.length - 1], d: ds[ds.length - 1] } : null;
}

export function parseKlines(v: unknown): Candle[] {
  if (!Array.isArray(v)) throw new Error('시세 응답 모양이 다름');
  return v.map((r) => {
    const a = r as unknown[];
    const c = { open: Number(a[1]), high: Number(a[2]), low: Number(a[3]), close: Number(a[4]), volume: Number(a[5]), closeTime: Number(a[6]) };
    if (Object.values(c).some((x) => !Number.isFinite(x))) throw new Error('시세 응답에 숫자가 아닌 값');
    return c;
  });
}

type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
async function defaultFetcher(url: string) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 12000);
  try {
    return await fetch(url, { signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

const usd = (v: number) => `$${v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 4 : v < 1000 ? 2 : 0 })}`;
const pct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
const zone = (k: number) => (k >= 80 ? '과매수권' : k <= 20 ? '과매도권' : '중간');

/** 지금 시세와 봉별 삼중 스토캐스틱 글. 못 받으면 오류를 던진다(값을 지어내지 않게). */
export async function coinPriceText(coin: Coin, nowMs = Date.now(), fetcher: Fetcher = defaultFetcher): Promise<string> {
  const sym = `${coin}USDT`;
  let last: unknown = null;
  for (const host of HOSTS) {
    try {
      const get = async (path: string) => {
        const r = await fetcher(`${host}${path}`);
        if (!r.ok) throw new Error(`시세 서버 응답 ${r.status}`);
        return r.json();
      };
      const [day, ...frames] = await Promise.all([
        get(`/api/v3/ticker/24hr?symbol=${sym}`),
        ...FRAMES.map((f) => get(`/api/v3/klines?symbol=${sym}&interval=${f.id}&limit=60`)),
      ]);
      const t = day as Record<string, unknown>;
      const price = Number(t.lastPrice);
      const change = Number(t.priceChangePercent);
      const hi = Number(t.highPrice);
      const lo = Number(t.lowPrice);
      if (![price, change, hi, lo].every(Number.isFinite) || price <= 0) throw new Error('시세 응답에 값이 없음');
      const stamp = new Date(nowMs).toLocaleString('ko-KR', { timeZone: 'Asia/Manila', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      const out = [`${coin}/USDT ${usd(price)} (24시간 ${pct(change)}, 고 ${usd(hi)} · 저 ${usd(lo)}) — 바이낸스 현물, ${stamp} 마닐라`];
      FRAMES.forEach((f, i) => {
        const c = parseKlines(frames[i]).filter((x) => x.closeTime <= nowMs); // 마감된 봉만
        if (c.length < 20) {
          out.push(`- ${f.name}: 봉이 모자라 계산 안 함`);
          return;
        }
        const recent = c.slice(-20);
        const waves = WAVES.map((w) => {
          const s = stochastic(c, w.n, w.k, w.d);
          return s ? `${w.name}(${w.n}-${w.k}-${w.d}) K ${s.k.toFixed(0)}/D ${s.d.toFixed(0)} ${zone(s.k)}` : `${w.name} 계산 못 함`;
        });
        const base = avg(recent.slice(0, -1).map((x) => x.volume));
        const vol = base > 0 ? ` · 거래량 앞 19봉 평균의 ${(recent[recent.length - 1].volume / base).toFixed(1)}배` : '';
        out.push(`- ${f.name}(마감봉): ${waves.join(' · ')} · 최근 20봉 고 ${usd(Math.max(...recent.map((x) => x.high)))} 저 ${usd(Math.min(...recent.map((x) => x.low)))}${vol}`);
      });
      return out.join('\n');
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error('시세를 받지 못함');
}
