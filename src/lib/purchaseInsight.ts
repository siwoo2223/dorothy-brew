/**
 * 구매팀 분석(순수 계산): KF로지스틱 자체 무역의 매입 기록으로 품목마다
 *  ① 언제·얼마나·얼마에 샀는지(구매일·수량·단가, 통화별) ② 단가 변화(지난번·이전 평균 대비)
 *  ③ 구매 주기(구매일 사이 간격의 중앙값, 들쭉날쭉하면 표시) ④ 다음 구매 예상일
 *  ⑤ 실을 항차 추천(냉동·드라이·항공 중 맞는 종류, 김포 입고 뒤 마감이 남은 것 중 제일 빠른 것, 재고가 바닥나기 전에 도착하는 것)
 * 을 계산한다. 네트워크·저장소 없음 → tests/purchaseInsight.test.ts. 서버 행 → PurchaseLine 바꾸기는 purchaseRows.ts.
 *
 * 지키는 것:
 *  - ₩와 ₱(그 밖의 통화도)는 절대 더하지 않는다. 단가 비교도 같은 통화끼리만.
 *  - 다음 구매일은 근거를 같이 돌려준다: 'cycle'(지난 구매 + 주기) / 'stock'(남은 재고 ÷ 최근 판매 속도) / 'cycle+stock'(둘 중 이른 날).
 *  - 항차 마감은 schedulePlan.ts(kfVoyageCutoff, addWorkdays)를 그대로 쓴다 — 여기서 마감 규칙을 다시 만들지 않는다.
 *  - 품목 종류(냉동·드라이·항공)는 ① 지난번 실은 항차 종류 ② 서버 분류 칸 ③ 품목 이름 낱말 순으로 정하고, 어디서 정했는지 적는다(③은 추정).
 */
import { addWorkdays, kfVoyageCutoff, kfVoyageKind, manilaToday, onOrNextWorkday, type KfVoyage } from './schedulePlan';

export type Kind = 'frozen' | 'dry' | 'air';

/** 매입 한 줄(명세표 한 품목 또는 매입 한 건). 금액·단가는 currency 통화. */
export type PurchaseLine = {
  /** 구매일 YYYY-MM-DD. */
  date: string;
  /** 품목 이름(규격 포함 가능). */
  item: string;
  supplier?: string;
  qty?: number | null;
  unit?: string;
  /** 단가(currency). 없으면 amount ÷ qty. */
  unitPrice?: number | null;
  amount?: number | null;
  /** 'KRW' | 'PHP' | … 모르면 ''. */
  currency: string;
  /** 저장된 환율(1페소 = ?원). 있으면 ₱ 환산을 '참고'로 보여 준다(합치지 않음). */
  fxKrwPerPhp?: number | null;
  /** 서버 분류 칸(냉동·냉장·드라이·항공 등). */
  category?: string;
  /** 이 매입분을 실었던 항차 코드(FROZEN21 등) — 종류 판단 1순위. */
  voyages?: string[];
  /** 아직 한국(김포)에 남은 수량(로트 잔량). */
  remainingKr?: number | null;
};

/** 판매 한 줄(마닐라 재고에서 판 것). 판매 속도 계산용. */
export type SaleLine = { date: string; item: string; qty?: number | null };

/** KF 항차 + (있으면) 서버 마감일·남은 CBM. */
export type VoyageSlot = KfVoyage & { cutoff?: string; remainingCbm?: number | null };

/** 품목별 지금 재고(한국 + 마닐라). 모르면 넣지 않는다. */
export type StockInfo = { kr?: number | null; ph?: number | null };

export type InsightInput = {
  purchases: readonly PurchaseLine[];
  sales?: readonly SaleLine[];
  /** 품목 키(normItem) → 재고. */
  stock?: Readonly<Record<string, StockInfo>>;
  voyages?: readonly VoyageSlot[];
};

export type InsightOpts = {
  /** 오늘(마닐라) YYYY-MM-DD. */
  today?: string;
  /** 구매(결제)부터 김포 입고까지 영업일(기본 3). */
  leadDays?: number;
  /** 판매 속도를 볼 최근 일수(기본 90). */
  salesWindowDays?: number;
  /** 이만큼 넘게 바뀌면 단가 변화로 표시(%, 기본 10). */
  priceAlertPct?: number;
  extraHolidays?: string[];
};

export type PricePoint = { date: string; unitPrice: number; currency: string; qty: number | null };

export type VoyagePick = {
  code: string;
  kind: Kind;
  departure: string;
  arrival?: string;
  cutoff: string;
  remainingCbm?: number | null;
  /** 재고가 바닥나기 전에 도착하나: true / false(늦음) / null(도착일이나 바닥날 날을 몰라 못 봄). */
  beforeRunOut: boolean | null;
};

export type ItemInsight = {
  key: string;
  item: string;
  suppliers: string[];
  purchases: number;
  dates: string[];
  firstDate: string;
  lastDate: string;
  lastQty: number | null;
  unit: string;
  /** 통화별 마지막 단가·변화. ₩와 ₱는 따로. */
  prices: {
    currency: string;
    last: number;
    prev: number | null;
    avgBefore: number | null;
    changeVsPrevPct: number | null;
    changeVsAvgPct: number | null;
    /** 마지막 구매의 ₱ 환산(저장된 환율, ₩일 때만, 참고). */
    lastPhpRef?: number | null;
  }[];
  /** 구매 간격 중앙값(일). 두 번 이상 산 품목만. */
  cycleDays: number | null;
  intervals: number[];
  irregular: boolean;
  next: string | null;
  nextBasis: 'cycle' | 'stock' | 'cycle+stock' | null;
  daysUntilNext: number | null;
  /** 재고 기준으로 마닐라 재고가 바닥날 날(재고·판매 자료가 있을 때만). */
  runOut: string | null;
  salesPerDay: number | null;
  stockNow: number | null;
  kind: Kind;
  kindFrom: 'voyage' | 'category' | 'name' | 'default';
  /** 다음에 사면 김포 입고 예상일(다음 구매일 또는 오늘 + leadDays 영업일). */
  inbound: string | null;
  voyage: VoyagePick | null;
  /** 같은 종류에서 다음 후보(보여 주기용, 최대 2). */
  alternatives: VoyagePick[];
};

export type SupplierInsight = { supplier: string; items: number; purchases: number; lastDate: string; totals: { currency: string; amount: number }[] };

export type Insight = {
  today: string;
  items: ItemInsight[];
  suppliers: SupplierInsight[];
  /** 이번 계산이 쓴 자료(보고서 첫머리에 밝힘). */
  used: { purchases: number; sales: number; stock: number; voyages: number };
};

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ymd = (v: unknown): string => {
  const m = String(v ?? '').match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
};
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) => new Date(toMs(iso) + n * DAY).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY);
const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s₩₱]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** 품목 묶는 열쇠: 대소문자·띄어쓰기·괄호 앞뒤 공백 차이는 같은 품목으로. */
export function normItem(name: string): string {
  return String(name ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .replace(/\s*([()[\]x×*/])\s*/g, '$1')
    .trim();
}

/** 통화 이름 정리: '원'·'₩'·'krw' → KRW, '페소'·'₱'·'php' → PHP. */
export function normCurrency(v: unknown): string {
  const t = String(v ?? '').trim().toUpperCase();
  if (!t) return '';
  if (/^(KRW|WON|₩|원)$/.test(t) || t === '원화') return 'KRW';
  if (/^(PHP|PESO|₱|페소)$/.test(t)) return 'PHP';
  if (/^(USD|\$|달러)$/.test(t)) return 'USD';
  return t;
}

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * 간격이 들쭉날쭉한가: 간격이 3개 이상이고, 중앙값에서 벗어난 정도(중앙 절대 편차)가 중앙값의 절반을 넘거나
 * 가장 긴 간격이 가장 짧은 것의 3배를 넘으면.
 */
export function isIrregular(intervals: readonly number[]): boolean {
  if (intervals.length < 3) return false;
  const med = median(intervals) ?? 0;
  if (med <= 0) return true;
  const mad = median(intervals.map((x) => Math.abs(x - med))) ?? 0;
  const lo = Math.min(...intervals);
  return mad / med > 0.5 || (lo > 0 && Math.max(...intervals) / lo > 3);
}

const FROZEN_WORDS = /냉동|frozen|수산|생선|고등어|오징어|명태|동태|새우|어묵|순대|만두|(?<!불)닭|치킨|윙|육류|돼지|소고기|쭈꾸미|주꾸미|문어|관자|아귀|꽃게|게살|갈치|조기|삼치|연어|참치|아이스크림/i;
const AIR_WORDS = /냉장|우유|요거트|요구르트|짜요짜요|생크림|치즈(?!.*(라면|불닭|볶음면))|두부|생면|항공|air\b/i;
const DRY_WORDS = /드라이|상온|dry\b|라면|과자|소스|양념|장류|고추장|된장|간장|참기름|물티슈|세제|음료|커피(?!.*우유)|통조림|건어물|쌀|면\b/i;

/** 품목 종류: 지난번 실은 항차 → 서버 분류 → 이름 낱말 → 드라이(기본). */
export function kindOf(item: string, category: string | undefined, voyageCodes: readonly string[]): { kind: Kind; from: ItemInsight['kindFrom'] } {
  const byVoyage = voyageCodes.map((c) => kfVoyageKind(c)).filter((k): k is Kind => !!k);
  if (byVoyage.length) {
    // 가장 많이 실은 종류(같으면 마지막 것).
    const count = new Map<Kind, number>();
    for (const k of byVoyage) count.set(k, (count.get(k) ?? 0) + 1);
    let best = byVoyage[byVoyage.length - 1];
    for (const [k, n] of count) if (n > (count.get(best) ?? 0)) best = k;
    return { kind: best, from: 'voyage' };
  }
  const cat = String(category ?? '');
  if (cat) {
    if (/냉동|frozen/i.test(cat)) return { kind: 'frozen', from: 'category' };
    if (/항공|air|냉장|chill/i.test(cat)) return { kind: 'air', from: 'category' };
    if (/드라이|상온|dry/i.test(cat)) return { kind: 'dry', from: 'category' };
  }
  const name = String(item ?? '');
  if (FROZEN_WORDS.test(name)) return { kind: 'frozen', from: 'name' };
  if (AIR_WORDS.test(name)) return { kind: 'air', from: 'name' };
  if (DRY_WORDS.test(name)) return { kind: 'dry', from: 'name' };
  return { kind: 'dry', from: 'default' };
}

const pct = (now: number, base: number | null) => (base && base > 0 ? Math.round(((now - base) / base) * 1000) / 10 : null);

/**
 * 실을 항차: 종류가 맞고, 마감(kfVoyageCutoff)이 김포 입고일 이후(같은 날 포함)이고, 출항이 오늘 이후인 것 중
 * 재고가 바닥나기 전에 도착하는 제일 빠른 것. 그런 게 없으면 제일 빠른 것(늦음 표시).
 */
export function pickVoyage(
  kind: Kind,
  inbound: string,
  runOut: string | null,
  voyages: readonly VoyageSlot[],
  today: string,
  extra?: string[],
): { pick: VoyagePick | null; alternatives: VoyagePick[] } {
  const fit = voyages
    .filter((v) => kfVoyageKind(v.mode || v.code) === kind && ISO.test(v.departure) && v.departure >= today)
    .map((v) => {
      const cutoff = kfVoyageCutoff({ mode: v.mode || v.code, departure: v.departure, cutoff: v.cutoff }, extra);
      const arrival = v.arrival && ISO.test(v.arrival) ? v.arrival : undefined;
      const beforeRunOut = runOut && arrival ? arrival <= runOut : null;
      const p: VoyagePick = { code: v.code, kind, departure: v.departure, ...(arrival ? { arrival } : {}), cutoff, beforeRunOut };
      if (v.remainingCbm != null && Number.isFinite(v.remainingCbm)) p.remainingCbm = v.remainingCbm;
      return p;
    })
    .filter((p) => p.cutoff >= inbound && !(p.remainingCbm != null && p.remainingCbm <= 0))
    .sort((a, b) => a.departure.localeCompare(b.departure) || a.code.localeCompare(b.code));
  const inTime = fit.find((p) => p.beforeRunOut !== false);
  const pick = inTime ?? fit[0] ?? null;
  return { pick, alternatives: fit.filter((p) => p !== pick).slice(0, 2) };
}

/** 품목·공급사별 분석. */
export function analyzePurchases(input: InsightInput, opts: InsightOpts = {}): Insight {
  const today = opts.today && ISO.test(opts.today) ? opts.today : manilaToday();
  const leadDays = Math.max(0, Math.round(opts.leadDays ?? 3));
  const windowDays = Math.max(7, Math.round(opts.salesWindowDays ?? 90));
  const extra = opts.extraHolidays;
  const voyages = input.voyages ?? [];

  // 1) 품목별로 묶기(날짜 없는 줄·이름 없는 줄은 버림).
  const groups = new Map<string, PurchaseLine[]>();
  let usedPurchases = 0;
  for (const p of input.purchases) {
    const date = ymd(p.date);
    const key = normItem(p.item);
    if (!date || !key) continue;
    usedPurchases++;
    groups.set(key, [...(groups.get(key) ?? []), { ...p, date, currency: normCurrency(p.currency) }]);
  }

  // 2) 판매 속도(최근 windowDays일, 품목별 하루 평균).
  const since = addDays(today, -windowDays);
  const sold = new Map<string, number>();
  let usedSales = 0;
  for (const s of input.sales ?? []) {
    const d = ymd(s.date);
    const q = num(s.qty);
    if (!d || q == null || d < since || d > today) continue;
    usedSales++;
    const k = normItem(s.item);
    sold.set(k, (sold.get(k) ?? 0) + q);
  }

  const items: ItemInsight[] = [];
  for (const [key, lines] of groups) {
    lines.sort((a, b) => a.date.localeCompare(b.date));
    // 같은 날 여러 줄은 한 번 산 것으로(수량은 더함 — 같은 품목·같은 날).
    const byDate = new Map<string, PurchaseLine[]>();
    for (const l of lines) byDate.set(l.date, [...(byDate.get(l.date) ?? []), l]);
    const dates = [...byDate.keys()].sort();
    const intervals = dates.slice(1).map((d, i) => diffDays(dates[i], d)).filter((n) => n > 0);
    const cycle = median(intervals);
    const cycleDays = cycle == null ? null : Math.round(cycle);
    const last = dates[dates.length - 1];
    const lastLines = byDate.get(last) ?? [];
    const qtys = lastLines.map((l) => num(l.qty)).filter((n): n is number => n != null);
    const lastQty = qtys.length ? qtys.reduce((a, b) => a + b, 0) : null;

    // 단가(통화별). 한 날짜에 같은 통화 여러 줄이면 수량 가중 평균.
    const points: PricePoint[] = [];
    for (const d of dates) {
      const byCur = new Map<string, { amt: number; qty: number; plain: number[] }>();
      for (const l of byDate.get(d) ?? []) {
        const q = num(l.qty);
        const up = num(l.unitPrice) ?? (num(l.amount) != null && q ? (num(l.amount) as number) / q : null);
        if (up == null || up <= 0 || !l.currency) continue;
        const acc = byCur.get(l.currency) ?? { amt: 0, qty: 0, plain: [] };
        if (q && q > 0) {
          acc.amt += up * q;
          acc.qty += q;
        } else acc.plain.push(up);
        byCur.set(l.currency, acc);
      }
      for (const [currency, a] of byCur) {
        const unitPrice = a.qty > 0 ? a.amt / a.qty : (median(a.plain) as number);
        points.push({ date: d, unitPrice: Math.round(unitPrice * 100) / 100, currency, qty: a.qty || null });
      }
    }
    const currencies = [...new Set(points.map((p) => p.currency))];
    const prices = currencies.map((currency) => {
      const ps = points.filter((p) => p.currency === currency);
      const lastP = ps[ps.length - 1];
      const prev = ps.length > 1 ? ps[ps.length - 2].unitPrice : null;
      const before = ps.slice(0, -1).map((p) => p.unitPrice);
      const avgBefore = before.length ? Math.round((before.reduce((a, b) => a + b, 0) / before.length) * 100) / 100 : null;
      const fx = currency === 'KRW' ? lastLines.map((l) => num(l.fxKrwPerPhp)).find((n): n is number => n != null && n > 0) : undefined;
      return {
        currency,
        last: lastP.unitPrice,
        prev,
        avgBefore,
        changeVsPrevPct: pct(lastP.unitPrice, prev),
        changeVsAvgPct: pct(lastP.unitPrice, avgBefore),
        ...(fx ? { lastPhpRef: Math.round((lastP.unitPrice / fx) * 100) / 100 } : {}),
      };
    });

    // 재고·판매 속도.
    const st = input.stock?.[key];
    const stockKr = num(st?.kr);
    const stockPh = num(st?.ph);
    const lotLeft = lines.map((l) => num(l.remainingKr)).filter((n): n is number => n != null);
    const kr = stockKr ?? (lotLeft.length ? lotLeft.reduce((a, b) => a + b, 0) : null);
    const stockNow = kr == null && stockPh == null ? null : (kr ?? 0) + (stockPh ?? 0);
    const soldQty = sold.get(key) ?? 0;
    const salesPerDay = soldQty > 0 ? Math.round((soldQty / windowDays) * 100) / 100 : null;
    const runOut = stockNow != null && salesPerDay ? addDays(today, Math.floor(stockNow / salesPerDay)) : null;

    // 종류·김포 입고·항차.
    const { kind, from: kindFrom } = kindOf(
      lines[lines.length - 1].item,
      lines.map((l) => l.category).filter(Boolean).pop(),
      lines.flatMap((l) => l.voyages ?? []),
    );

    // 다음 구매일: 주기 기준(마지막 + 주기), 재고 기준(바닥나는 날에서 거꾸로: 입고 leadDays + 마감·운송을 감안해 그 종류 항차가 도착할 수 있게).
    const byCycle = cycleDays ? addDays(last, cycleDays) : null;
    let byStock: string | null = null;
    if (runOut) {
      // 바닥나기 전에 도착하는 마지막 항차를 찾고, 그 마감에 맞춰 입고되도록 거꾸로 센다.
      const arriving = voyages
        .filter((v) => kfVoyageKind(v.mode || v.code) === kind && ISO.test(v.departure) && v.departure >= today && v.arrival && ISO.test(v.arrival) && v.arrival <= runOut)
        .sort((a, b) => b.departure.localeCompare(a.departure))[0];
      if (arriving) {
        const cut = kfVoyageCutoff({ mode: arriving.mode || arriving.code, departure: arriving.departure, cutoff: arriving.cutoff }, extra);
        byStock = leadDays ? addWorkdays(cut, -leadDays, extra) : cut;
      } else byStock = today; // 바닥나기 전에 도착할 배가 없다 → 지금 사야 함
    }
    let next: string | null = null;
    let nextBasis: ItemInsight['nextBasis'] = null;
    if (byCycle && byStock) {
      next = byStock < byCycle ? byStock : byCycle;
      nextBasis = 'cycle+stock';
    } else if (byStock) {
      next = byStock;
      nextBasis = 'stock';
    } else if (byCycle) {
      next = byCycle;
      nextBasis = 'cycle';
    }
    const buyDay = next && next > today ? next : today;
    const inbound = addWorkdays(onOrNextWorkday(buyDay, extra), leadDays, extra);
    const { pick, alternatives } = pickVoyage(kind, inbound, runOut, voyages, today, extra);

    items.push({
      key,
      item: lines[lines.length - 1].item.trim(),
      suppliers: [...new Set(lines.map((l) => String(l.supplier ?? '').trim()).filter(Boolean))],
      purchases: dates.length,
      dates,
      firstDate: dates[0],
      lastDate: last,
      lastQty,
      unit: String(lastLines.find((l) => l.unit)?.unit ?? ''),
      prices,
      cycleDays,
      intervals,
      irregular: isIrregular(intervals),
      next,
      nextBasis,
      daysUntilNext: next ? diffDays(today, next) : null,
      runOut,
      salesPerDay,
      stockNow,
      kind,
      kindFrom,
      inbound,
      voyage: pick,
      alternatives,
    });
  }

  // 다음 구매가 가까운 것 먼저, 예상이 없는 품목(한 번만 산 것)은 뒤로(최근 산 것 먼저).
  items.sort((a, b) => {
    if (a.daysUntilNext != null && b.daysUntilNext != null) return a.daysUntilNext - b.daysUntilNext || a.item.localeCompare(b.item);
    if (a.daysUntilNext != null) return -1;
    if (b.daysUntilNext != null) return 1;
    return b.lastDate.localeCompare(a.lastDate);
  });

  // 공급사별(통화별 합계 — ₩와 ₱는 따로).
  const sup = new Map<string, { items: Set<string>; dates: Set<string>; last: string; totals: Map<string, number> }>();
  for (const [key, lines] of groups)
    for (const l of lines) {
      const name = String(l.supplier ?? '').trim();
      if (!name) continue;
      const s = sup.get(name) ?? { items: new Set(), dates: new Set(), last: '', totals: new Map() };
      s.items.add(key);
      s.dates.add(l.date);
      if (l.date > s.last) s.last = l.date;
      const q = num(l.qty);
      const amt = num(l.amount) ?? (num(l.unitPrice) != null && q != null ? (num(l.unitPrice) as number) * q : null);
      if (amt != null && l.currency) s.totals.set(l.currency, (s.totals.get(l.currency) ?? 0) + amt);
      sup.set(name, s);
    }
  const suppliers: SupplierInsight[] = [...sup.entries()]
    .map(([supplier, s]) => ({
      supplier,
      items: s.items.size,
      purchases: s.dates.size,
      lastDate: s.last,
      totals: [...s.totals.entries()].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })),
    }))
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate));

  return {
    today,
    items,
    suppliers,
    used: { purchases: usedPurchases, sales: usedSales, stock: Object.keys(input.stock ?? {}).length, voyages: voyages.length },
  };
}

/* ───────────── 사람이 읽는 글 ───────────── */

const SYM: Record<string, string> = { KRW: '₩', PHP: '₱', USD: '$' };
export function money(currency: string, n: number): string {
  const sym = SYM[currency];
  const s = n.toLocaleString('en-US', { maximumFractionDigits: n % 1 ? 2 : 0 });
  return sym ? `${sym}${s}` : `${s} ${currency || '(통화 모름)'}`;
}
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const dlabel = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}(${WD[new Date(`${iso}T00:00:00Z`).getUTCDay()]})`;
const KIND_NAME: Record<Kind, string> = { frozen: '냉동', dry: '드라이', air: '항공' };
const signed = (p: number) => `${p > 0 ? '+' : ''}${p}%`;
const BASIS: Record<NonNullable<ItemInsight['nextBasis']>, string> = {
  cycle: '주기 기준',
  stock: '재고 기준',
  'cycle+stock': '주기·재고 중 이른 날',
};

function priceLine(it: ItemInsight): string {
  return it.prices
    .map((p) => {
      const bits = [`${money(p.currency, p.last)}${it.unit ? `/${it.unit}` : ''}`];
      if (p.changeVsPrevPct != null && p.changeVsPrevPct !== 0) bits.push(`지난번 ${signed(p.changeVsPrevPct)}`);
      if (p.changeVsAvgPct != null && p.prev != null && p.avgBefore !== p.prev && p.changeVsAvgPct !== 0) bits.push(`평균 ${signed(p.changeVsAvgPct)}`);
      if (p.lastPhpRef) bits.push(`참고 ≈₱${p.lastPhpRef.toLocaleString('en-US')}(저장 환율)`);
      return bits.join(' ');
    })
    .join(' · ');
}

function voyageText(v: VoyagePick): string {
  const late = v.beforeRunOut === false ? ' ⚠ 재고 바닥난 뒤 도착' : '';
  const cbm = v.remainingCbm != null ? ` · 남은 ${v.remainingCbm}CBM` : '';
  return `${v.code} 마감 ${dlabel(v.cutoff)} → 출항 ${dlabel(v.departure)}${v.arrival ? ` → 도착 ${dlabel(v.arrival)}` : ''}${cbm}${late}`;
}

/** 품목 한 덩이(3~4줄). */
export function itemText(it: ItemInsight): string {
  const head = `■ ${it.item}${it.suppliers.length ? ` (${it.suppliers.join('·')})` : ''} — ${KIND_NAME[it.kind]}${it.kindFrom === 'name' || it.kindFrom === 'default' ? '(추정)' : ''}`;
  const bought = `  산 기록 ${it.purchases}번 · 마지막 ${dlabel(it.lastDate)}${it.lastQty != null ? ` ${it.lastQty.toLocaleString('en-US')}${it.unit}` : ''}${it.prices.length ? ` · ${priceLine(it)}` : ' · 단가 없음'}`;
  let when: string;
  if (it.next) {
    const d = it.daysUntilNext ?? 0;
    const rel = d < 0 ? `${-d}일 지남` : d === 0 ? '오늘' : `${d}일 뒤`;
    const cyc = it.cycleDays ? `주기 약 ${it.cycleDays}일${it.irregular ? '(들쭉날쭉)' : ''}` : '';
    const stock = it.runOut ? `재고 ${it.stockNow?.toLocaleString('en-US')} ÷ 하루 ${it.salesPerDay} → ${dlabel(it.runOut)} 바닥` : '';
    when = `  다음 구매 ${dlabel(it.next)}(${rel}, ${BASIS[it.nextBasis ?? 'cycle']}${[cyc, stock].filter(Boolean).length ? `: ${[cyc, stock].filter(Boolean).join(' · ')}` : ''})`;
  } else when = '  다음 구매: 한 번만 사서 주기를 아직 몰라요';
  const ship = it.voyage
    ? `  실을 항차: ${voyageText(it.voyage)}${it.inbound ? ` (김포 입고 ${dlabel(it.inbound)} 예상)` : ''}`
    : `  실을 항차: ${KIND_NAME[it.kind]} 항차 중 김포 입고(${it.inbound ? dlabel(it.inbound) : '?'}) 뒤 마감이 남은 게 회사 일정에 없어요`;
  return [head, bought, when, ship].join('\n');
}

export type ReportOpts = { dueWithinDays?: number; maxItems?: number; priceAlertPct?: number; query?: string };

/** purchase_insight 결과 글: 곧 살 것 먼저 → 단가 크게 바뀐 것 → 나머지 요약 → 공급사. */
export function insightText(ins: Insight, o: ReportOpts = {}): string {
  const within = o.dueWithinDays ?? 14;
  const max = Math.max(1, o.maxItems ?? 12);
  const alert = o.priceAlertPct ?? 10;
  const q = normItem(o.query ?? '');
  const pool = q ? ins.items.filter((it) => it.key.includes(q) || it.suppliers.some((s) => normItem(s).includes(q))) : ins.items;
  if (!ins.used.purchases) return '매입 기록을 하나도 못 읽었어요(표가 비었거나 날짜·품목 칸을 못 찾음). 숫자를 지어내지 말고 그렇다고 전하세요.';
  if (!pool.length) return `"${o.query}"에 맞는 매입 품목이 없어요. 다른 이름(규격·공급사)으로 다시 찾아보세요.`;

  const due = pool.filter((it) => it.daysUntilNext != null && it.daysUntilNext <= within);
  const moved = pool.filter((it) => !due.includes(it) && it.prices.some((p) => p.changeVsPrevPct != null && Math.abs(p.changeVsPrevPct) >= alert));
  const rest = pool.filter((it) => !due.includes(it) && !moved.includes(it));

  const out: string[] = [];
  out.push(
    `구매 분석(오늘 ${dlabel(ins.today)}, 마닐라) — 매입 ${ins.used.purchases}줄 · 품목 ${ins.items.length}개 · 판매 ${ins.used.sales}줄 · 재고 ${ins.used.stock}품목 · 항차 ${ins.used.voyages}개를 읽음.`,
  );
  out.push(
    ins.used.sales && ins.used.stock
      ? '다음 구매일 근거: 재고·판매가 있는 품목은 "남은 재고 ÷ 최근 판매 속도"와 구매 주기 중 이른 날, 나머지는 "마지막 구매 + 주기(간격 중앙값)".'
      : '다음 구매일 근거: "마지막 구매 + 주기(구매 간격 중앙값)"만 썼어요(재고·판매 자료가 없어 바닥날 날은 못 봄).',
  );
  if (due.length) {
    out.push(`\n## ${within}일 안에 다시 살 것 (${due.length})`);
    for (const it of due.slice(0, max)) out.push(itemText(it));
    if (due.length > max) out.push(`…${due.length - max}개 더`);
  } else out.push(`\n## ${within}일 안에 다시 살 것: 없음`);
  if (moved.length) {
    out.push(`\n## 단가가 지난번보다 ${alert}% 넘게 바뀐 것 (${moved.length})`);
    for (const it of moved.slice(0, max)) out.push(`■ ${it.item}: ${priceLine(it)} (마지막 ${dlabel(it.lastDate)})`);
  }
  if (rest.length) {
    out.push(`\n## 그 밖의 품목 (${rest.length}, 다음 구매 가까운 순)`);
    for (const it of rest.slice(0, max)) {
      const nx = it.next ? `다음 ${dlabel(it.next)}` : '한 번만 삼';
      out.push(`- ${it.item}: 마지막 ${dlabel(it.lastDate)}${it.cycleDays ? ` · 주기 ${it.cycleDays}일${it.irregular ? '(들쭉날쭉)' : ''}` : ''} · ${nx}${it.prices[0] ? ` · ${money(it.prices[0].currency, it.prices[0].last)}` : ''}`);
    }
    if (rest.length > max) out.push(`…${rest.length - max}개 더(query로 품목을 좁혀 보세요)`);
  }
  const sups = q ? ins.suppliers.filter((s) => pool.some((it) => it.suppliers.includes(s.supplier))) : ins.suppliers;
  if (sups.length) {
    out.push('\n## 공급사별 (통화별 합계, ₩·₱ 따로)');
    for (const s of sups.slice(0, 8))
      out.push(`- ${s.supplier}: 품목 ${s.items} · ${s.purchases}번 · 마지막 ${dlabel(s.lastDate)}${s.totals.length ? ` · ${s.totals.map((t) => money(t.currency, t.amount)).join(' / ')}` : ''}`);
  }
  out.push(
    '\n※ 종류(추정)는 품목 이름으로 짐작한 것 — 지난번 실은 항차가 있으면 그걸 따릅니다. 항차 마감은 해상 출항 2영업일 전·항공 출항 당일(서버 마감일이 있으면 그것). 김포 입고는 구매 뒤 영업일로 셈. 매입 등록·발주·송금은 하지 않았어요.',
  );
  return out.join('\n');
}
