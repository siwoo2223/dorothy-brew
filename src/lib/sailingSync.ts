import AsyncStorage from '@react-native-async-storage/async-storage';

import * as company from './company';
import type { StoreActions } from './store';
import type { Sailing } from './types';

/**
 * 선사 사이트에서 매일 수집돼 서버에 적재된 선편(kf_carrier_schedule)을 읽어, 도로시의 출항 스케줄
 * (Sailing)로 자동 공급한다. 폰이 사이트를 직접 긁지 않고 서버만 읽는다. 중복·알림 중복은
 * store.upsertAutoSailings가 sailingKey(선사+선박명+항차+출발항, 선박명이 없으면 선사+항차+ETD)로 막는다
 * (sailingKey.ts). 같은 항차 번호를 여러 배가 쓰므로 항차 번호만으로는 키가 되지 않는다.
 */

const str = (v: unknown): string => (v == null ? '' : String(v)).trim();
const firstStr = (row: Record<string, unknown>, keys: string[]): string => {
  for (const k of keys) {
    const v = row[k];
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
};

/**
 * "M/D"(또는 "MM/DD")를 오늘 기준 YYYY-MM-DD로. 수집 스케줄은 가까운 미래라서, 해당 월/일이
 * 오늘보다 2주 이상 과거면 내년으로 넘긴다(12월→1월 롤오버 처리: 12/28과 1/03이 같은 주에 섞여도
 * 1/03을 내년으로 본다).
 */
export function mdToIso(md: string, today = new Date()): string {
  const s = md.trim();
  // 서버가 이미 완전한 날짜(YYYY-MM-DD, 또는 'YYYY-MM-DD HH:mm:ss')로 주면 그대로 통과시킨다.
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const m = s.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})/);
  if (!m) return '';
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  const y0 = today.getFullYear();
  const pad = (n: number) => String(n).padStart(2, '0');
  const make = (y: number) => `${y}-${pad(month)}-${pad(day)}`;
  // 오늘(자정)보다 14일 이상 과거면 내년 것으로 본다.
  const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const thisYear = new Date(y0, month - 1, day).getTime();
  if (thisYear < todayMid - 14 * 86400000) return make(y0 + 1);
  return make(y0);
}

/** "11/23 17:00" → { date: "2026-11-23", time: "17:00", raw } (날짜/시간 분리). */
function parseCut(cut: string, today: Date): { date: string; time: string } {
  const c = cut.trim();
  if (!c) return { date: '', time: '' };
  const date = mdToIso(c, today);
  const tm = c.match(/(\d{1,2}:\d{2})/);
  // 서버 DATETIME 은 시각이 없으면 00:00:00 으로 채워져 온다 → '마감 00:00'으로 보이지 않게 비운다.
  return { date, time: tm && !/^0?0:00$/.test(tm[1]) ? tm[1] : '' };
}

/** 한 서버 행 → Sailing 후보(없는 값은 비움). 컬럼명은 여러 표기를 관대하게 받아들인다. */
export function rowToSailing(row: Record<string, unknown>, today = new Date()): Omit<Sailing, 'id' | 'createdAt'> | null {
  const carrier = firstStr(row, ['carrier', 'line', 'scac']);
  const etdRaw = firstStr(row, ['etd', 'departure', 'etd_md']);
  const etd = etdRaw ? mdToIso(etdRaw, today) : '';
  if (!carrier && !etd) return null; // 최소한 선사나 출항일은 있어야
  const etaRaw = firstStr(row, ['eta', 'arrival', 'eta_md']);
  const cut = parseCut(firstStr(row, ['cut', 'cutoff', 'closing', 'cy_cutoff']), today);
  const typeRaw = firstStr(row, ['type', 'mode', 'routing']).toUpperCase();
  const transship = /T\/?S|TRANSSHIP|환적/.test(typeRaw) ? true : /DIRECT|직항/.test(typeRaw) ? false : undefined;
  const transitRaw = firstStr(row, ['transit', 'transit_days', 'days']);
  const transitNum = transitRaw ? Number(transitRaw.replace(/[^\d.]/g, '')) : NaN;
  const vessel = firstStr(row, ['vessel', 'vessel_name', 'ship']);
  const service = firstStr(row, ['svc', 'service', 'lane']);
  const voyageNo = firstStr(row, ['voy', 'voyage', 'voyage_no', 'voyageno']);
  const terminal = firstStr(row, ['terminal']);
  const extraNote = firstStr(row, ['note', 'remark', 'remarks']);

  const noteParts: string[] = [];
  if (cut.time) noteParts.push(`마감 ${cut.time}`);
  if (terminal) noteParts.push(`터미널 ${terminal}`);
  if (extraNote) noteParts.push(extraNote);

  return {
    carrier: carrier || '선사미상',
    voyageNo: voyageNo || undefined,
    from: firstStr(row, ['from', 'pol', 'origin']) || '부산',
    to: firstStr(row, ['to', 'pod', 'dest', 'destination']) || '마닐라 북항',
    docCutoff: undefined, // 수집값 cut은 서류·반입 통합 1개라 cyCutoff 한 칸만 써서 알림 중복을 막는다
    cyCutoff: cut.date || undefined,
    etd: etd || undefined,
    eta: etaRaw ? mdToIso(etaRaw, today) || undefined : undefined,
    vessel: vessel || undefined,
    service: service || undefined,
    transitDays: Number.isFinite(transitNum) ? transitNum : undefined,
    transship,
    note: noteParts.join(' · ') || undefined,
    source: 'auto',
  };
}

export type SailingSyncResult = {
  added: number;
  updated: number;
  unchanged: number;
  total: number;
  /** 서버에 선편이 더 있는데 한 번에 다 못 받았으면 true. */
  truncated?: boolean;
};

/**
 * 서버에서 수집된 선편 중 오늘 이후 출항만, 가까운 순으로 읽어 Sailing으로 공급한다. 데이터가 없으면 total 0.
 * 자동 수집분에는 마감·출항 알림을 걸지 않는다(사장님이 '부킹함'으로 표시한 배만 알림 — store 참고).
 */
export async function syncCarrierSchedule(actions: StoreActions): Promise<SailingSyncResult> {
  const { rows, truncated } = await company.fetchUpcomingCarrierRows();
  await saveCarrierFreshness(carrierFreshness(rows)).catch(() => {});
  const today = new Date();
  const candidates = rows
    .map((r) => rowToSailing(r, today))
    .filter((s): s is Omit<Sailing, 'id' | 'createdAt'> => !!s);
  if (candidates.length === 0) return { added: 0, updated: 0, unchanged: 0, total: 0, truncated };
  const r = await actions.upsertAutoSailings(candidates);
  return { ...r, total: candidates.length, truncated };
}

/** 동기화 결과 뒤에 붙일 '다 못 받음' 안내(없으면 ''). */
export function truncatedNote(r: SailingSyncResult): string {
  return r.truncated ? ' 선편이 많아 일부(200건)만 받았어요.' : '';
}

// ── 선사별 마지막 수집 시각: 빠진 선사(ONE·HMM 등)가 조용히 없는 것처럼 보이지 않게 ──

/** 사장님이 받아 보려는 선사. 이 중 서버에 행이 없는 선사는 '수집 안 됨'으로 보인다. */
export const EXPECTED_CARRIERS = ['KMTC', 'HMM', 'ONE'];
const FRESHNESS_KEY = 'dorothy.carrierFreshness';

/** 선사 → 서버 행의 가장 늦은 scraped_at(행이 들어오거나 바뀐 때). 시각이 없는 행만 있으면 ''. */
export type CarrierFreshness = { syncedAt: string; carriers: Record<string, string> };

/** 서버 행들에서 선사별 가장 늦은 수집 시각을 고른다(순수 함수). */
export function carrierFreshness(rows: Record<string, unknown>[], now = new Date()): CarrierFreshness {
  const carriers: Record<string, string> = {};
  for (const r of rows) {
    const c = firstStr(r, ['carrier', 'line', 'scac']).toUpperCase();
    if (!c) continue;
    const at = firstStr(r, ['scraped_at', 'fetched_at', 'updated_at']);
    if (!(c in carriers) || at > carriers[c]) carriers[c] = at;
  }
  return { syncedAt: now.toISOString(), carriers };
}

async function saveCarrierFreshness(f: CarrierFreshness): Promise<void> {
  await AsyncStorage.setItem(FRESHNESS_KEY, JSON.stringify(f));
}

/** 마지막 동기화 때 저장한 선사별 수집 시각(없으면 null). */
export async function loadCarrierFreshness(): Promise<CarrierFreshness | null> {
  try {
    const raw = await AsyncStorage.getItem(FRESHNESS_KEY);
    const v = raw ? (JSON.parse(raw) as CarrierFreshness) : null;
    return v && typeof v === 'object' && v.carriers && typeof v.carriers === 'object' ? v : null;
  } catch {
    return null;
  }
}

/**
 * 화면에 보일 선사별 한 줄: 'KMTC 11/29 14:05 갱신(서버 시각)' / 'HMM 수집 안 됨'. 저장된 서버 시각이 없으면
 * 자동 수집된 배가 앱에 처음 들어온 시각(createdAt)으로 대신하고 그렇다고 밝힌다. 추측으로 채우지 않는다.
 */
export function carrierStatusLines(saved: CarrierFreshness | null, sailings: Pick<Sailing, 'carrier' | 'source' | 'createdAt'>[]): string[] {
  const fromApp: Record<string, string> = {};
  for (const s of sailings) {
    if (s.source !== 'auto') continue;
    const c = (s.carrier ?? '').trim().toUpperCase();
    if (c && (!(c in fromApp) || s.createdAt > fromApp[c])) fromApp[c] = s.createdAt;
  }
  const names = [...EXPECTED_CARRIERS, ...Object.keys(saved?.carriers ?? {}), ...Object.keys(fromApp)].filter((c, i, a) => a.indexOf(c) === i);
  const hm = (iso: string) => {
    const m = iso.match(/^\d{4}-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}:${m[4]}` : iso.slice(0, 16);
  };
  return names.map((c) => {
    if (saved && c in saved.carriers) return saved.carriers[c] ? `${c} ${hm(saved.carriers[c])} 갱신(서버 시각)` : `${c} 수집됨(시각 모름)`;
    if (!saved && c in fromApp) return `${c} ${hm(new Date(Date.parse(fromApp[c]) + 8 * 3600_000).toISOString())}에 앱에 들어옴(마닐라 시각)`;
    return `${c} 수집 안 됨`;
  });
}
