/**
 * 구매 목록·구매 주기 파일(구매팀 정기 업무 '매일 아침 구매 파일'). 사장님 요청 2026-12-16: "매일 아침에 도로시 구매팀에 전달, 매일 갱신".
 *
 * AI가 쓰지 않는다: 회사 서버(dorothy_purchase_list.php)의 매입 줄을 그대로 받아 코드로 표를 만든다(수백 줄 숫자를 글로 옮기면 틀릴 수 있고 사용료도 든다).
 * 같은 물건 묶기도 서버가 한다(label·group).
 * 물류비·제안가는 서버가 회계 화면과 같은 함수로 계산해 준다 — 여기서 다시 계산하지 않는다. 모르는 값은 0이 아니라 '미정'.
 * 순수 계산만 → tests/purchaseDaily.test.ts. 돌리는 곳은 teamRoutineTask.ts.
 */
import type { SavedDoc } from './types';

export type PurchaseLot = {
  id: number;
  /** 구매일 YYYY-MM-DD. */
  date: string;
  item: string;
  spec: string;
  /** 표기만 다른 같은 물건을 묶은 이름(서버 kf_purchase_label.php). 이 저장소는 공개라 품목 이름 규칙은 여기 적지 않는다. */
  label: string;
  /** 같이 사는 물건 묶음(서버). */
  group: string;
  qty: number;
  unit: string;
  /** 장부에 적힌 구매가(한 단위당, currency). 운임·물류비 별도. null = 모름. */
  unit_cost: number | null;
  total_cost: number | null;
  /** KRW | PHP. 둘은 절대 더하거나 비교하지 않는다. */
  currency: string;
  voyage: string;
  /** AIR | FROZEN | DRY | ''. */
  mode: string;
  /** 한 단위당 물류비(₱). null = 계산할 수 없음(0원이 아님). */
  logistics_php: number | null;
  /** 한 단위당 판매가(₱). null = 모름. */
  price_php: number | null;
  price_kind: 'sold' | 'fixed' | 'suggested' | 'none';
  /** 회계 시작 전 재고로 넣은 줄(구매일이 실제 산 날이 아닐 수 있음). */
  opening: boolean;
  first_sale: string | null;
};

/** 보관함에 늘 하나만 두고 매일 새 내용으로 바꾼다(옛 링크를 눌러도 최신이 열리고, 저장 공간도 늘지 않는다). */
export const PURCHASE_DOC_ID = 'daily-purchase-list';

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const gapDays = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY);
const addDays = (d: string, n: number) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
const weekday = (d: string) => WD[new Date(ms(d)).getUTCDay()];
const short = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${weekday(d)})`;

/** 구매일을 주기 계산에 믿고 쓸 수 있나: 기초재고 줄, 산 날보다 먼저 팔린 줄은 실제 산 날이 아니다. */
export const dateReliable = (l: PurchaseLot) => !l.opening && !(l.first_sale && l.first_sale < l.date);

export type Cycle = {
  name: string;
  lots: PurchaseLot[];
  /** 믿을 수 있는 구매일(같은 날은 한 번). */
  dates: string[];
  gaps: number[];
  avg: number | null;
  next: string | null;
  verdict: string;
  /** 다음 구매일을 믿고 알릴 만한가(세 번 이상 산 것). */
  firm: boolean;
};

export function cycleOf(name: string, lots: PurchaseLot[], today: string): Cycle {
  const dates = [...new Set(lots.filter(dateReliable).map((l) => l.date))].sort();
  const gaps = dates.slice(1).map((d, i) => gapDays(dates[i], d));
  const last = dates[dates.length - 1];
  const avg = gaps.length ? gapDays(dates[0], last) / gaps.length : null;
  const weeks = gaps.filter((g) => g === 7).length;
  const allWeekly = gaps.length >= 2 && weeks === gaps.length;
  const mostlyWeekly = !allWeekly && gaps.length >= 5 && weeks / gaps.length >= 0.8;
  const next = avg == null ? null : addDays(last, allWeekly || mostlyWeekly ? 7 : Math.round(avg));
  let verdict: string;
  if (!dates.length) verdict = '구매일 불확실 (회계 시작 전 구매)';
  else if (dates.length === 1) verdict = '1번만 구매';
  else if (allWeekly) verdict = `매주 ${weekday(last)}요일`;
  else if (mostlyWeekly) verdict = `대체로 매주 ${weekday(last)}요일`;
  else if (dates.length === 2) verdict = `2번뿐이라 아직 주기로 보기 어려움${next && next < today ? ' · 그 간격이 이미 지남' : ''}`;
  else verdict = `불규칙 (${Math.min(...gaps)}~${Math.max(...gaps)}일)`;
  return { name, lots, dates, gaps, avg, next, verdict, firm: dates.length >= 3 };
}

function cyclesBy(lots: readonly PurchaseLot[], key: (l: PurchaseLot) => string, today: string): Cycle[] {
  const m = new Map<string, PurchaseLot[]>();
  for (const l of lots) {
    const k = key(l);
    const list = m.get(k);
    if (list) list.push(l);
    else m.set(k, [l]);
  }
  return [...m.entries()]
    .map(([k, v]) => cycleOf(k, v, today))
    .sort((a, b) => b.dates.length - a.dates.length || (a.dates[0] ?? '9999').localeCompare(b.dates[0] ?? '9999') || a.name.localeCompare(b.name));
}

export type Sheet = { name: string; headers: string[]; rows: (string | number)[][] };
export type PurchaseDaily = { doc: Omit<SavedDoc, 'id' | 'createdAt'> & { id: string }; text: string; sheets: Sheet[]; groups: Cycle[]; items: Cycle[] };

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/** 금액: 0 이하는 '모름'. */
const pos = (v: unknown) => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};
const KINDS: readonly string[] = ['sold', 'fixed', 'suggested'];

/** 서버 응답 → 매입 줄. 모양이 다르거나 비어 있으면 던진다(빈 파일로 어제 것을 덮지 않게). 물류비 0 이하는 '모름'으로 본다. */
export function parseLots(r: unknown): { lots: PurchaseLot[]; asOf: string } {
  const o = (r ?? {}) as { ok?: unknown; lots?: unknown; count?: unknown; as_of?: unknown; message?: unknown; error?: unknown };
  if (o.ok !== true || !Array.isArray(o.lots)) throw new Error(`매입 자료를 못 읽었어요(${String(o.message ?? o.error ?? '응답 모양이 다름')})`);
  const lots = o.lots.map((x): PurchaseLot => {
    const l = (x ?? {}) as Record<string, unknown>;
    const s = (k: string) => String(l[k] ?? '').trim();
    const lg = num(l.logistics_php);
    const pr = num(l.price_php);
    const kind = KINDS.includes(s('price_kind')) && pr != null ? (s('price_kind') as PurchaseLot['price_kind']) : 'none';
    return {
      id: Number(l.id), date: s('date').slice(0, 10), item: s('item'), spec: s('spec'), label: s('label') || s('item'), group: s('group') || s('label') || s('item'), qty: num(l.qty) ?? NaN, unit: s('unit'),
      unit_cost: pos(l.unit_cost), total_cost: pos(l.total_cost), currency: s('currency').toUpperCase(),
      voyage: s('voyage'), mode: s('mode').toUpperCase(), logistics_php: lg != null && lg > 0 ? lg : null, price_php: kind === 'none' ? null : pr, price_kind: kind,
      opening: l.opening === true, first_sale: s('first_sale').slice(0, 10) || null,
    };
  });
  const bad = lots.filter((l) => !/^\d{4}-\d{2}-\d{2}$/.test(l.date) || Number.isNaN(ms(l.date)) || !l.item || !Number.isFinite(l.qty)).length;
  if (!lots.length || bad || (num(o.count) != null && num(o.count) !== lots.length)) {
    throw new Error(`매입 자료가 온전하지 않아요(받은 줄 ${lots.length}, 서버 ${String(o.count ?? '?')}, 날짜·품목·수량이 빈 줄 ${bad})`);
  }
  return { lots, asOf: String(o.as_of ?? '') };
}

/* ───────────── 구매가 ───────────── */

const SYM: Record<string, string> = { KRW: '₩', PHP: '₱' };
/** 원화는 소수 없이, 페소는 둘째 자리까지. */
const price = (n: number, cur: string) => (cur === 'KRW' ? Math.round(n) : r2(n));
const won = (n: number, cur: string) => `${SYM[cur] ?? `${cur} `}${price(n, cur).toLocaleString('en-US')}`;

type Basis = 'box' | 'piece' | '';
const basisOf = (unit: string): Basis => (/^(박스|box|bx|ctn)$/i.test(unit) ? 'box' : /^(개|pcs?|pack|ea|봉|병|팩)$/i.test(unit) ? 'piece' : '');
/** 규격의 '/ 80입' → 80. */
const perBox = (spec: string) => Number(spec.match(/(\d+)\s*입/)?.[1] ?? 0);

export type PriceInfo = {
  last: number | null;
  currency: string;
  unit: string;
  prev: number | null;
  prevDate: string | null;
  /** 같은 기준(개당·박스당)으로 맞춰 본 변화율(0.1 = 10%). 맞출 수 없으면 null. */
  change: number | null;
  memo: string;
};

type Point = { date: string; cost: number; unit: string; spec: string };
/** 한 날짜·한 통화의 평균 구매가(수량 가중). 단위가 섞였으면 마지막 줄의 단위만. */
function pointOn(lots: PurchaseLot[], date: string, currency: string): Point | null {
  const day = lots.filter((l) => l.date === date && l.currency === currency && l.unit_cost != null && l.qty > 0).sort((a, b) => a.id - b.id);
  const end = day[day.length - 1];
  if (!end) return null;
  const same = day.filter((l) => basisOf(l.unit) === basisOf(end.unit));
  return { date, cost: same.reduce((a, l) => a + l.unit_cost! * l.qty, 0) / same.reduce((a, l) => a + l.qty, 0), unit: end.unit, spec: end.spec };
}

/** 최근 구매가와 바로 앞 구매가. 통화가 다르면 비교하지 않고, 개↔박스는 입수를 알 때만 개당으로 맞춘다. */
export function priceOf(lots: PurchaseLot[]): PriceInfo {
  const priced = lots.filter((l) => l.unit_cost != null && l.qty > 0).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const end = priced[priced.length - 1];
  if (!end) return { last: null, currency: '', unit: '', prev: null, prevDate: null, change: null, memo: '구매가 없음' };
  const cur = end.currency;
  const now = pointOn(priced, end.date, cur)!;
  const before = priced.filter((l) => l.date < end.date && l.currency === cur && dateReliable(l)).pop();
  const old = before ? pointOn(priced.filter(dateReliable), before.date, cur) : null;
  const out: PriceInfo = { last: now.cost, currency: cur, unit: now.unit || '개', prev: old?.cost ?? null, prevDate: old?.date ?? null, change: null, memo: '' };
  if (!old) return out;
  let a = old.cost;
  let b = now.cost;
  const [ba, bb] = [basisOf(old.unit), basisOf(now.unit)];
  if (ba !== bb && Math.abs(b / a - 1) > 0.005) {
    const n = ba === 'box' ? perBox(old.spec) : perBox(now.spec);
    if (ba === 'box' && bb === 'piece' && n > 1) a /= n;
    else if (ba === 'piece' && bb === 'box' && n > 1) b /= n;
    else if (ba === 'box' || bb === 'box') return { ...out, memo: '단위가 달라 비교 안 함' };
    if (ba === 'box' || bb === 'box') out.memo = `1개당 ${won(a, cur)} → ${won(b, cur)} (${n}입)`;
  }
  out.change = b / a - 1;
  if (Math.abs(out.change - 0.1) < 0.0005) out.memo = [out.memo, '정확히 10%: 부가세 포함 여부 차이일 수 있음'].filter(Boolean).join(' · ');
  return out;
}

/** 묶음의 최근 구매가 한 줄. 품목이 많으면 품목별 시트로 안내한다. */
function groupPriceText(items: { name: string; p: PriceInfo }[]): string {
  const known = items.filter((x) => x.p.last != null);
  if (!known.length) return '미정';
  const one = (x: (typeof known)[number]) => `${won(x.p.last!, x.p.currency)}/${x.p.unit}`;
  if (items.length === 1) return one(known[0]);
  if (known.length > 12) return `${known.length}품목 — '품목별주기' 시트에`;
  return known.map((x) => `${x.name} ${one(x)}`).join(', ');
}
const sumCost = (lots: readonly PurchaseLot[], cur: string) => {
  const v = lots.filter((l) => l.currency === cur);
  if (!v.length) return '';
  return v.some((l) => l.total_cost == null) ? '미정' : price(v.reduce((a, l) => a + l.total_cost!, 0), cur);
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const CYCLE_HEAD = ['산 횟수', '처음 산 날', '최근 산 날', '평균 간격(일)', '가장 짧은 간격(일)', '가장 긴 간격(일)', '같은 간격이면 다음 구매일', '주기 판정', '구매일'];
const cycleCells = (c: Cycle): (string | number)[] => [
  c.dates.length, c.dates[0] ?? '', c.dates[c.dates.length - 1] ?? '', c.avg == null ? '' : r1(c.avg),
  c.gaps.length ? Math.min(...c.gaps) : '', c.gaps.length ? Math.max(...c.gaps) : '', c.next ?? '', c.verdict, c.dates.map((d) => d.slice(5).replace('-', '/')).join(', '),
];
/** 하루에 이만큼 넘게 들어간 날은 몰아서 입력한 날로 보고 표시한다. */
const BULK = 50;
const SOON = 3;
const mdCell = (v: string | number) => String(v).replace(/\|/g, '/');
const mdTable = (h: string[], rows: (string | number)[][]) => [`| ${h.join(' | ')} |`, `|${h.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`)].join('\n');

/** today = 마닐라 오늘. asOfLabel = 자료를 읽은 시각(마닐라). */
export function buildPurchaseDaily(lots: readonly PurchaseLot[], today: string, asOfLabel: string): PurchaseDaily {
  const groups = cyclesBy(lots, (l) => l.group, today);
  const items = cyclesBy(lots, (l) => l.label, today);
  const prices = new Map(items.map((c) => [c.name, priceOf(c.lots)]));
  const groupPrice = new Map(
    groups.map((g) => [g.name, groupPriceText([...new Set(g.lots.map((l) => l.label))].sort((a, b) => a.localeCompare(b)).map((name) => ({ name, p: prices.get(name)! })))]),
  );
  const ordered = [...lots].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  const groupSheet: Sheet = {
    name: '구매주기',
    headers: ['물건 묶음', '품목 수', '최근 구매가(단위당)', '누적 구매금액(₩)', '누적 구매금액(₱)', ...CYCLE_HEAD],
    rows: groups.map((c) => [c.name, new Set(c.lots.map((l) => l.label)).size, groupPrice.get(c.name)!, sumCost(c.lots, 'KRW'), sumCost(c.lots, 'PHP'), ...cycleCells(c)]),
  };
  const itemSheet: Sheet = {
    name: '품목별주기',
    headers: ['품목', '물건 묶음', '최근 구매 수량', '단위', '최근 구매가(단위당)', '통화', '지난 구매가', '지난 구매일', '구매가 변화(%)', '구매가 비교', ...CYCLE_HEAD],
    rows: items.map((c) => {
      const p = prices.get(c.name)!;
      const lastDay = c.lots.reduce((m, l) => (l.date > m ? l.date : m), '');
      const last = c.lots.filter((l) => l.date === lastDay);
      return [c.name, c.lots[0].group, r2(last.reduce((a, l) => a + l.qty, 0)), last[0].unit || '개',
        p.last == null ? '미정' : price(p.last, p.currency), p.currency, p.prev == null ? '' : price(p.prev, p.currency), p.prevDate ?? '', p.change == null ? '' : r1(p.change * 100), p.memo, ...cycleCells(c)];
    }),
  };
  const byDay = new Map<string, PurchaseLot[]>();
  for (const l of ordered) byDay.set(l.date, [...(byDay.get(l.date) ?? []), l]);
  const days = [...byDay.keys()];
  const daySheet: Sheet = {
    name: '날짜별구매',
    headers: ['구매일자', '요일', '앞 구매 뒤 지난 날', '매입 줄 수', '구매금액(₩)', '구매금액(₱)', '산 물건', '비고'],
    rows: days.map((d, i) => {
      const v = byDay.get(d)!;
      const unsure = v.filter((l) => !dateReliable(l)).length;
      const notes = [unsure ? `이 중 ${unsure}줄은 날짜 불확실` : '', v.length >= BULK ? `${v.length}줄이 한 날짜로 입력됨` : ''].filter(Boolean);
      return [d, weekday(d), i ? gapDays(days[i - 1], d) : '', v.length, sumCost(v, 'KRW'), sumCost(v, 'PHP'), [...new Set(v.map((l) => l.group))].join(', '), notes.join(' · ')];
    }),
  };
  const KIND = { sold: '실제 판매', fixed: '확정 단가 (안 팔림)', suggested: '제안가 (안 팔림)' } as const;
  const listSheet: Sheet = {
    name: '구매목록',
    headers: ['구매일자', '요일', '물건 묶음', '품목', '규격', '수량', '단위', '구매가(단위당)', '구매금액', '통화', '항차', '물류비(₱/단위)', '판매가(₱/단위)', '판매가 구분', '비고'],
    rows: ordered.map((l) => [
      l.date, weekday(l.date), l.group, l.item, l.spec, l.qty, l.unit,
      l.unit_cost == null ? '미정' : price(l.unit_cost, l.currency), l.total_cost == null ? '미정' : price(l.total_cost, l.currency), l.currency, l.voyage || '-',
      l.logistics_php == null ? '미정' : r2(l.logistics_php), l.price_php == null ? '미정' : r2(l.price_php),
      l.price_kind === 'none' ? (l.first_sale ? '판매가 확인 필요' : '안 팔림') : KIND[l.price_kind],
      l.opening ? '회계 시작 전 구매 (날짜 불확실)' : dateReliable(l) ? '' : '산 날보다 먼저 팔림 (날짜 확인 필요)',
    ]),
  };

  const noLog = lots.filter((l) => l.logistics_php == null).length;
  const noPrice = lots.filter((l) => l.price_php == null).length;
  const unsure = lots.filter((l) => !dateReliable(l)).length;
  const bulk = days.filter((d) => byDay.get(d)!.length >= BULK);
  const notes = [
    `${asOfLabel}에 회사 장부에서 읽은 매입 ${lots.length}줄입니다. 같은 날 산 것은 1번으로 셌습니다.`,
    '구매가는 장부에 적힌 한 단위당 값이고 운임·물류비는 들어 있지 않습니다. 원화와 페소는 합치지 않습니다.',
    '구매가 변화는 바로 앞 구매와 비교한 것입니다. 한쪽이 개, 한쪽이 박스면 1개당으로 맞춰 비교하고, 입수를 모르면 비교하지 않습니다.',
    '물류비·판매가의 "미정"은 0원이 아니라 무게·CBM·항공 지출이 비어 있어 계산할 수 없다는 뜻입니다.',
    '판매가는 실제로 판 평균 단가이고, 아직 안 팔린 것은 확정 단가나 계산 제안가입니다(구분 칸 참고).',
    ...(unsure ? [`구매일이 확실하지 않은 ${unsure}줄은 횟수와 간격에서 뺐습니다.`] : []),
    ...bulk.map((d) => `${d}은 ${byDay.get(d)!.length}줄이 한 날짜로 들어가 있어 이 날짜가 든 간격은 참고로만 보세요.`),
  ];
  const sheets = [groupSheet, itemSheet, daySheet, listSheet, { name: '안내', headers: ['읽는 법'], rows: notes.map((n) => [n]) }];

  // 글: 살 때가 된 묶음(세 번 이상 산 것만) → 최근 7일 새 매입 → 빈 값.
  const due = groups.filter((c) => c.firm && c.next && gapDays(today, c.next) <= SOON).sort((a, b) => a.next!.localeCompare(b.next!));
  const recent = ordered.filter((l) => l.date <= today && gapDays(l.date, today) < 7);
  const past = days.filter((d) => d <= today);
  const lastDay = past[past.length - 1] ?? days[days.length - 1];
  const when = (d: string) => {
    const n = gapDays(today, d);
    return n < 0 ? `${-n}일 지남` : n === 0 ? '오늘' : `${n}일 뒤`;
  };
  const recentGroups = [...new Set(recent.map((l) => l.group))];
  const text = [
    `매입 ${lots.length}줄 · 마지막 구매 ${short(lastDay)} · ${due.length ? `살 때가 된 묶음 ${due.length}개` : `${SOON}일 안에 살 차례인 묶음 없음`}`,
    '',
    ...(due.length ? ['살 때가 된 것 (세 번 이상 산 묶음만)', ...due.map((c) => `- ${c.name}: ${short(c.next!)} ${when(c.next!)} · ${c.verdict} · 마지막 ${short(c.dates[c.dates.length - 1])} · 구매가 ${groupPrice.get(c.name)!}`), ''] : []),
    recent.length ? `최근 7일 새 매입 ${recent.length}줄: ${recentGroups.slice(0, 6).join(', ')}${recentGroups.length > 6 ? ` 외 ${recentGroups.length - 6}묶음` : ''}` : '최근 7일 새 매입 없음',
    `채울 것: 물류비 미정 ${noLog}줄 · 판매가 미정 ${noPrice}줄`,
  ].join('\n');

  const itemPrice = (name: string) => {
    const p = prices.get(name)!;
    return p.last == null ? '미정' : `${won(p.last, p.currency)}/${p.unit}`;
  };
  const itemChange = (name: string) => {
    const p = prices.get(name)!;
    return [p.change == null ? '' : `${p.change > 0 ? '+' : ''}${r1(p.change * 100)}%`, p.memo].filter(Boolean).join(' · ') || '-';
  };
  const repeat = items.filter((c) => c.dates.length > 1);
  const content = [
    `# 🧾 구매 목록·주기 ${today}`,
    text,
    '## 물건 묶음별 구매 주기',
    mdTable(['물건 묶음', '최근 구매가', '산 횟수', '최근 산 날', '평균 간격(일)', '다음 구매일', '판정'], groups.map((c) => [c.name, groupPrice.get(c.name)!, c.dates.length, c.dates[c.dates.length - 1] ?? '-', c.avg == null ? '-' : r1(c.avg), c.next ?? '-', c.verdict])),
    '## 두 번 이상 산 품목',
    repeat.length ? mdTable(['품목', '최근 구매가', '구매가 변화', '산 횟수', '최근 산 날', '평균 간격(일)', '다음 구매일', '판정'], repeat.map((c) => [c.name, itemPrice(c.name), itemChange(c.name), c.dates.length, c.dates[c.dates.length - 1], r1(c.avg!), c.next!, c.verdict])) : '없음',
    '## 읽는 법',
    notes.map((n) => `- ${n}`).join('\n'),
    `구매 목록 ${lots.length}줄 전체(수량·구매가·항차·물류비·판매가)는 [엑셀 열기]에 있습니다.`,
  ].join('\n\n');

  return {
    doc: {
      id: PURCHASE_DOC_ID, kind: 'report', title: `구매팀 구매 목록·주기 ${today}`, customer: '구매팀', format: 'pdf', content,
      headers: groupSheet.headers, rows: groupSheet.rows.map((r) => r.map(String)), sheets,
    },
    text, sheets, groups, items,
  };
}
