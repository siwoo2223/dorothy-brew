/**
 * 사용료 계기판(추정) + 월 한도.
 *
 * Claude API를 부를 때마다(대화·아침 정리·제안·백그라운드 확인 모두) 응답의 usage(토큰 수)를 받아
 * 마닐라 날짜별·두뇌(모델)별로 더해 둔다. 금액은 공개 정가로 계산한 '추정'이다 — 콘솔 청구액과 조금 다를 수 있다.
 *
 * 월 한도: 사장님이 금액(USD)을 정해 두면, 이번 달 추정 사용료가 그 금액에 닿은 뒤로는 고급 두뇌(Opus)를
 * 쓰지 않고 기본 두뇌(Haiku)로만 답한다. 80%와 100%에서 한 번씩 대화로 알려 준다. 기본값은 꺼짐.
 *
 * 저장: AsyncStorage 'dorothy.costMeter' 한 칸(store.tsx의 순서 맞춘 목록과 따로). 앱과 백그라운드 작업이 동시에
 * 쓸 수 있으니, 저장할 때마다 저장된 값을 다시 읽고 '아직 안 적은 몫'만 더해서 쓴다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export const METER_KEY = 'dorothy.costMeter';

export type Family = 'opus' | 'sonnet' | 'haiku' | 'other';
/** 토큰 합계: 입력·캐시 쓰기(5분/1시간)·캐시 읽기·출력, 웹 검색 횟수, 호출 수, 그리고 그때 계산한 금액(USD). */
export type Tok = { in: number; cw5: number; cw1h: number; cr: number; out: number; ws: number; n: number; usd: number };
export type MeterData = {
  v: 1;
  /** 'YYYY-MM-DD'(마닐라) → 두뇌별 합계. 최근 70일만 둔다. */
  days: Record<string, Partial<Record<Family, Tok>>>;
  /** 대화 한 번(사장님 말의 id)마다 든 금액 — 말풍선 꾹 눌러 '비용 보기'. 최근 400개. */
  turns: { id: string; usd: number; opus: boolean; at: number }[];
  /** 월 한도(USD). null = 끔. */
  capUsd: number | null;
  /** 'YYYY-MM' → 이미 알린 단계('warn' = 80%, 'cap' = 100%). */
  notified: Record<string, ('warn' | 'cap')[]>;
};

export type UsageLike = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
  iterations?: unknown;
};

/** 공개 정가(USD / 100만 토큰). 캐시 쓰기는 5분 1.25배, 1시간 2배. 웹 검색은 1,000번에 10달러. */
type Rate = { in: number; out: number; cr: number };
/** 모델 이름별 단가. 안전 대체 모델(Opus 5·4.8 등)은 Opus 5.5보다 비싸다. 모르는 모델은 비싼 쪽으로(덜 잡히지 않게). */
export function rateFor(model: string | null | undefined, promptTokens = 0): Rate {
  const m = String(model ?? '').toLowerCase();
  if (m.includes('haiku')) return promptTokens > HAIKU_LONG_AT ? { in: 0.5, out: 2.5, cr: 0.05 } : { in: 0.1, out: 0.5, cr: 0.01 }; // Haiku 5.5
  if (m.includes('sonnet')) return { in: 2, out: 10, cr: 0.1 }; // Sonnet 5.5
  if (m.includes('opus-5-5')) return { in: 4, out: 20, cr: 0.2 }; // Opus 5.5
  return { in: 5, out: 25, cr: 0.5 }; // Opus 5 / 4.8 / 그 밖
}
/** Haiku 5.5는 한 번의 요청 입력이 10만 토큰을 넘으면 비싼 요금(0.50 / 2.50)이 붙는다(요청 하나 = usage.iterations 한 칸). */
const HAIKU_LONG_AT = 100_000;
const WEB_SEARCH_USD = 0.01;
const KEEP_DAYS = 70;
const KEEP_TURNS = 400;

export function emptyMeter(): MeterData {
  return { v: 1, days: {}, turns: [], capUsd: null, notified: {} };
}

export function familyOf(model: string | null | undefined): Family {
  const m = String(model ?? '').toLowerCase();
  if (m.includes('haiku')) return 'haiku';
  if (m.includes('sonnet')) return 'sonnet';
  if (m.includes('opus')) return 'opus';
  return 'other';
}

const n0 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);

/** 응답 한 번의 usage → 토큰 묶음(+그 금액). */
export function tokOf(model: string | null | undefined, u: UsageLike | null | undefined): Tok {
  const cw = n0(u?.cache_creation_input_tokens);
  const cw1h = Math.min(cw, n0(u?.cache_creation?.ephemeral_1h_input_tokens));
  const t: Tok = {
    in: n0(u?.input_tokens),
    cw5: cw - cw1h,
    cw1h,
    cr: n0(u?.cache_read_input_tokens),
    out: n0(u?.output_tokens),
    ws: n0(u?.server_tool_use?.web_search_requests),
    n: 1,
    usd: 0,
  };
  t.usd = usdOf(model, t);
  return t;
}

/** 토큰 묶음 하나(한 번의 요청)의 금액. */
export function usdOf(model: string | null | undefined, t: Omit<Tok, 'usd' | 'n'>): number {
  const p = rateFor(model, t.in + t.cw5 + t.cw1h + t.cr);
  const perTok = (x: number, perM: number) => (x * perM) / 1_000_000;
  return perTok(t.in, p.in) + perTok(t.cw5, p.in * 1.25) + perTok(t.cw1h, p.in * 2) + perTok(t.cr, p.cr) + perTok(t.out, p.out) + t.ws * WEB_SEARCH_USD;
}

/**
 * 한 번의 API 호출 안에 여러 요청(웹 검색하며 여러 번 생각, 안전 대체 모델로 다시 실행)이 있으면 usage.iterations에
 * 칸별로 온다 — 칸마다 자기 모델·자기 크기로 값을 매긴다. 없으면 전체 usage 하나.
 */
export function partsOf(model: string, u: (UsageLike & { iterations?: unknown }) | null | undefined): { model: string; tok: Tok }[] {
  const its = Array.isArray(u?.iterations) ? (u!.iterations as (UsageLike & { type?: string; model?: string })[]) : [];
  const rows = its.filter((x) => x && typeof x === 'object' && x.type !== 'compaction');
  if (!rows.length) return [{ model, tok: tokOf(model, u) }];
  const out = rows.map((x) => {
    const m = typeof x.model === 'string' && x.model ? x.model : model;
    return { model: m, tok: tokOf(m, { ...x, server_tool_use: null }) };
  });
  // 웹 검색 요금은 호출 전체에 한 번 붙인다(마지막 칸에).
  const ws = n0(u?.server_tool_use?.web_search_requests);
  if (ws) {
    const last = out[out.length - 1].tok;
    last.ws += ws;
    last.usd += ws * WEB_SEARCH_USD;
  }
  // 여러 칸이어도 호출 수는 1번.
  out.forEach((o, i) => (o.tok.n = i === out.length - 1 ? 1 : 0));
  return out;
}

function addTok(a: Tok | undefined, b: Tok): Tok {
  if (!a) return { ...b };
  return { in: a.in + b.in, cw5: a.cw5 + b.cw5, cw1h: a.cw1h + b.cw1h, cr: a.cr + b.cr, out: a.out + b.out, ws: a.ws + b.ws, n: a.n + b.n, usd: a.usd + b.usd };
}

/** 마닐라(UTC+8, 서머타임 없음) 날짜 'YYYY-MM-DD'. */
export function manilaDay(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}
export const monthOf = (day: string) => day.slice(0, 7);

export type Recorded = { model: string; usage: UsageLike | null | undefined; at: number; tag?: string };

/** 호출 하나를 더한다(순수 함수). tag가 'turn:<id>'면 그 대화의 금액에도 더한다. */
export function addUsage(data: MeterData, r: Recorded): MeterData {
  const parts = partsOf(r.model, r.usage as UsageLike & { iterations?: unknown }).filter(({ tok: t }) => t.in + t.cw5 + t.cw1h + t.cr + t.out + t.ws > 0);
  if (!parts.length) return data;
  const day = manilaDay(r.at);
  const dayRow = { ...data.days[day] };
  for (const { model, tok } of parts) {
    const fam = familyOf(model);
    dayRow[fam] = addTok(dayRow[fam], tok);
  }
  const days = { ...data.days, [day]: dayRow };
  const keys = Object.keys(days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete days[k];
  let turns = data.turns;
  const id = r.tag?.startsWith('turn:') ? r.tag.slice(5) : '';
  if (id) {
    const add = parts.reduce((a, p) => a + p.tok.usd, 0);
    const opus = parts.some((p) => familyOf(p.model) === 'opus');
    const i = turns.findIndex((x) => x.id === id);
    const prev = i >= 0 ? turns[i] : { id, usd: 0, opus: false, at: r.at };
    const next = { ...prev, usd: prev.usd + add, opus: prev.opus || opus };
    turns = i >= 0 ? turns.map((x, j) => (j === i ? next : x)) : [...turns, next].slice(-KEEP_TURNS);
  }
  return { ...data, days, turns };
}

export type Totals = { usd: number; byFamily: Partial<Record<Family, number>>; webSearches: number; calls: number };

function sumDays(data: MeterData, pick: (day: string) => boolean): Totals {
  const out: Totals = { usd: 0, byFamily: {}, webSearches: 0, calls: 0 };
  for (const [day, fams] of Object.entries(data.days)) {
    if (!pick(day)) continue;
    for (const [fam, t] of Object.entries(fams) as [Family, Tok][]) {
      out.usd += t.usd;
      out.byFamily[fam] = (out.byFamily[fam] ?? 0) + t.usd;
      out.webSearches += t.ws;
      out.calls += t.n;
    }
  }
  return out;
}

export const dayTotals = (data: MeterData, day: string) => sumDays(data, (d) => d === day);
export const monthTotals = (data: MeterData, month: string) => sumDays(data, (d) => monthOf(d) === month);

/** 최근 n일(오늘 포함, 오래된 것부터) 하루 합계. */
export function lastDays(data: MeterData, now: number, n: number): { day: string; usd: number; opusUsd: number }[] {
  const out: { day: string; usd: number; opusUsd: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const day = manilaDay(now - i * 86400_000);
    const t = dayTotals(data, day);
    out.push({ day, usd: t.usd, opusUsd: t.byFamily.opus ?? 0 });
  }
  return out;
}

/** 이번 달 추정액이 한도에 닿았나. */
export function overCap(data: MeterData, now: number): boolean {
  if (data.capUsd == null || !(data.capUsd > 0)) return false;
  return monthTotals(data, monthOf(manilaDay(now))).usd >= data.capUsd;
}

export function usd(x: number): string {
  if (x > 0 && x < 0.01) return '$0.01 미만';
  return `$${x.toFixed(2)}`;
}

/**
 * 한도 알림(이번 달 처음 80%·100%에 닿았을 때 한 번씩). 알릴 게 있으면 문구와 '알렸음'을 적은 새 데이터를 준다.
 */
export function capNotice(data: MeterData, now: number): { text: string; next: MeterData } | null {
  const cap = data.capUsd;
  if (cap == null || !(cap > 0)) return null;
  const month = monthOf(manilaDay(now));
  const spent = monthTotals(data, month).usd;
  const done = data.notified[month] ?? [];
  let step: 'warn' | 'cap' | null = null;
  if (spent >= cap && !done.includes('cap')) step = 'cap';
  else if (spent >= cap * 0.8 && !done.includes('warn') && !done.includes('cap')) step = 'warn';
  if (!step) return null;
  const text =
    step === 'cap'
      ? `💵 이번 달 사용료(추정)가 ${usd(spent)}로 월 한도 ${usd(cap)}에 닿았어요. 이번 달 남은 기간은 고급 두뇌(Opus)를 쓰지 않고 기본 두뇌로만 답할게요(기본 두뇌는 아주 싸요). 한도는 ☰ → 설정 → 🧠 도로시 두뇌 → 사용료에서 바꾸거나 끌 수 있어요.`
      : `💵 이번 달 사용료(추정)가 ${usd(spent)}로 월 한도 ${usd(cap)}의 80%를 넘었어요. 한도에 닿으면 고급 두뇌를 멈추고 기본 두뇌로만 답할게요.`;
  const notified = { ...data.notified, [month]: [...done, step] };
  // 지난달 기록은 정리한다.
  for (const k of Object.keys(notified)) if (k < month) delete notified[k];
  return { text, next: { ...data, notified } };
}

/** 저장된 값을 안전하게 읽는다(모양이 이상하면 빈 계기판). */
export function parseMeter(raw: string | null): MeterData {
  if (!raw) return emptyMeter();
  try {
    const j = JSON.parse(raw);
    if (!j || j.v !== 1 || typeof j.days !== 'object') return emptyMeter();
    return {
      v: 1,
      days: j.days ?? {},
      turns: Array.isArray(j.turns) ? j.turns : [],
      capUsd: typeof j.capUsd === 'number' && j.capUsd > 0 ? j.capUsd : null,
      notified: j.notified && typeof j.notified === 'object' ? j.notified : {},
    };
  } catch {
    return emptyMeter();
  }
}

// ── 앱 안에서 쓰는 부분(저장소·구독) ──

let mem: MeterData = emptyMeter();
let loaded = false;
let loading: Promise<void> | null = null;
let pending: Recorded[] = [];
let pendingPatch: ((d: MeterData) => MeterData)[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

function withPending(base: MeterData): MeterData {
  let d = base;
  for (const r of pending) d = addUsage(d, r);
  for (const p of pendingPatch) d = p(d);
  return d;
}

export function loadMeter(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = AsyncStorage.getItem(METER_KEY)
      .then((raw) => {
        // 읽기 전에 이미 기록된 몫(pending)은 flush 때 더해진다.
        mem = withPending(parseMeter(raw));
        loaded = true;
        emit();
      })
      .catch(() => {
        // 못 읽었으면 다음에 다시 읽는다(그동안 한도는 모른다 → 막지 않음).
        loading = null;
      });
  }
  return loading;
}

/** 저장된 값 + 아직 안 적은 몫을 합쳐 쓴다(백그라운드 작업이 그새 쓴 것도 살린다). */
function flush(): Promise<void> {
  chain = chain
    .then(async () => {
      if (!pending.length && !pendingPatch.length) return;
      const recs = pending;
      const patches = pendingPatch;
      pending = [];
      pendingPatch = [];
      let raw: string | null;
      try {
        raw = await AsyncStorage.getItem(METER_KEY);
      } catch {
        // 못 읽었으면 쓰지 않는다(빈 값으로 덮어 기록·한도를 지우지 않게). 다음에 다시.
        pending = [...recs, ...pending];
        pendingPatch = [...patches, ...pendingPatch];
        return;
      }
      let base = parseMeter(raw);
      for (const r of recs) base = addUsage(base, r);
      for (const p of patches) base = p(base);
      // 저장하는 사이에 새로 들어온 몫도 화면 값에는 넣어 둔다(다음 저장 때 적힌다).
      mem = withPending(base);
      loaded = true;
      await AsyncStorage.setItem(METER_KEY, JSON.stringify(base)).catch(() => {});
      emit();
    })
    .catch(() => {});
  return chain;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flush();
  }, 800);
}

/** 응답 하나의 사용량을 적는다(화면에는 바로, 저장은 잠시 뒤 묶어서). */
export function recordUsage(model: string, usage: UsageLike | null | undefined, tag?: string, at = Date.now()) {
  const r: Recorded = { model, usage, at, tag };
  mem = addUsage(mem, r);
  pending.push(r);
  emit();
  scheduleFlush();
}

/** 백그라운드 작업이 끝나기 전에 바로 저장(앱이 곧 꺼질 수 있다). */
export function flushMeterNow(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  return flush();
}

export function getMeter(): MeterData {
  return mem;
}

/** 고급 두뇌를 막아야 하나(월 한도 도달). 아직 못 읽었으면 막지 않는다. */
export function opusBlockedByCap(now = Date.now()): boolean {
  return loaded && overCap(mem, now);
}

export function setCapUsd(cap: number | null) {
  const v = cap != null && cap > 0 ? Math.round(cap * 100) / 100 : null;
  const patch = (d: MeterData): MeterData => ({ ...d, capUsd: v, notified: {} });
  mem = patch(mem);
  pendingPatch.push(patch);
  emit();
  flushMeterNow();
}

/** 알릴 게 있으면 문구를 주고 '알렸음'으로 적는다(이번 달 80%·100% 각 한 번). */
export function takeCapNotice(now = Date.now()): string | null {
  if (!loaded) return null;
  const r = capNotice(mem, now);
  if (!r) return null;
  const month = monthOf(manilaDay(now));
  const marked = r.next.notified[month] ?? [];
  mem = r.next;
  pendingPatch.push((d) => ({ ...d, notified: { ...d.notified, [month]: Array.from(new Set([...(d.notified[month] ?? []), ...marked])) } }));
  emit();
  flushMeterNow();
  return r.text;
}

export function turnCost(turnId: string): { usd: number; opus: boolean } | null {
  const t = mem.turns.find((x) => x.id === turnId);
  return t ? { usd: t.usd, opus: t.opus } : null;
}

/** 화면용: 계기판이 바뀌면 다시 그린다. */
export function useCostMeter(): MeterData {
  const [, setN] = useState(0);
  useEffect(() => {
    const l = () => setN((n) => n + 1);
    listeners.add(l);
    loadMeter();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return mem;
}

/** 도로시가 대화로 답할 때 쓰는 요약(도구 api_cost). */
export function costSummaryText(now = Date.now()): string {
  const data = mem;
  const today = manilaDay(now);
  const month = monthOf(today);
  const m = monthTotals(data, month);
  const d = dayTotals(data, today);
  const fam = (t: Totals) =>
    [t.byFamily.opus ? `고급(Opus) ${usd(t.byFamily.opus)}` : '', t.byFamily.haiku ? `기본(Haiku) ${usd(t.byFamily.haiku)}` : '', t.byFamily.sonnet ? `Sonnet ${usd(t.byFamily.sonnet)}` : '', t.byFamily.other ? `기타 ${usd(t.byFamily.other)}` : '']
      .filter(Boolean)
      .join(' · ') || '없음';
  const firstDay = Object.keys(data.days).sort()[0];
  const lines = [
    `오늘(${today}) 추정 ${usd(d.usd)} — ${fam(d)} · 호출 ${d.calls}번`,
    `이번 달(${month}) 추정 ${usd(m.usd)} — ${fam(m)} · 웹 검색 ${m.webSearches}번`,
    data.capUsd ? `월 한도 ${usd(data.capUsd)} (${overCap(data, now) ? '도달 — 고급 두뇌 멈춤' : `남은 ${usd(Math.max(0, data.capUsd - m.usd))}`})` : '월 한도: 꺼짐',
    firstDay ? `기록 시작: ${firstDay}(이 날 전 사용분은 계기판에 없음 — 콘솔에서 확인)` : '아직 기록 없음',
    '금액은 공개 정가로 계산한 추정이라 콘솔 청구액과 조금 다를 수 있음.',
  ];
  return lines.join('\n');
}
