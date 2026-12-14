/**
 * 비서 팀 기록: 팀장이 팀원에게 나눠 준 일과 팀원 보고서를 이 폰에 최근 20번까지 남긴다(화면: app/team.tsx).
 * 카드번호·비밀번호처럼 보이는 숫자는 저장 전에 가린다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { maskText } from './secretMask';
import type { MemberResult } from './team';
import type { AutoJobId } from './teamProgress';

const KEY = 'dorothy.teamRuns.v1';
export const TEAM_LOG_MAX = 20;
const TEXT_MAX = 6000;

export type TeamRunEntry = {
  id: string;
  at: string;
  /** 사장님이 한 말(이 일괄 가동을 시킨 턴). */
  turnId?: string;
  members: { id: string; name: string; emoji: string; task: string; ok: boolean; text: string; ms: number; tools?: string[] }[];
};

export function toEntry(results: MemberResult[], at: string, turnId?: string): TeamRunEntry {
  return {
    id: `${Date.parse(at).toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at,
    ...(turnId ? { turnId } : {}),
    members: results.map((r) => ({
      id: r.member.id,
      name: r.member.name,
      emoji: r.member.emoji,
      task: maskText(r.task).slice(0, 1500),
      ok: r.ok,
      text: maskText(r.text).slice(0, TEXT_MAX),
      ms: r.ms,
      tools: (r.tools ?? []).slice(0, 60),
    })),
  };
}

/** 새 기록을 맨 앞에, 최근 20개만. */
export function pushEntry(list: TeamRunEntry[], e: TeamRunEntry): TeamRunEntry[] {
  return [e, ...list.filter((x) => x && x.id !== e.id)].slice(0, TEAM_LOG_MAX);
}

export async function readTeamLog(): Promise<TeamRunEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** 팀별 '끝낸 보고서' 누적 수(레벨용, teamLevel.ts). 기록은 20번까지만 남으니 수는 따로 모은다 — 안 그러면 레벨이 내려간다. */
const TALLY_KEY = 'dorothy.teamReports.v1';
export type ReportTally = Record<string, number>;

/** 기록에서 팀별 성공한 보고서 수를 세어 base에 더한다(실패한 가동은 안 셈). */
export function countReports(entries: readonly TeamRunEntry[], base: ReportTally = {}): ReportTally {
  const out: ReportTally = { ...base };
  for (const e of entries) for (const m of e?.members ?? []) if (m?.ok && m.id) out[m.id] = (out[m.id] ?? 0) + 1;
  return out;
}

export function parseTally(raw: string | null | undefined): ReportTally | null {
  try {
    const v = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: ReportTally = {};
    for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = Math.floor(n);
    return out;
  } catch {
    return null;
  }
}

/** 팀별 보고서 누적 수. 아직 모은 적이 없으면(이 기능 전 기록) 남아 있는 기록으로 센다. */
export async function readReportTally(): Promise<ReportTally> {
  const saved = parseTally(await AsyncStorage.getItem(TALLY_KEY).catch(() => null));
  return saved ?? countReports(await readTeamLog());
}

/** 이 폰의 날짜(오늘 얻은 양을 세는 기준). */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * 자동 업무가 한 일 수(레벨용): 자동 업무 종류(teamProgress.ts AUTO_JOBS의 id)마다 모두 몇 건, 오늘 몇 건.
 * 예약 1건 전달·안내 초안 1건·주인 찾기 1건·독촉 초안 1건·입금 1건 확인·주문 1번 처리·신원미상 점검표 1번 = 1건.
 */
const AUTO_KEY = 'dorothy.teamAutos.v1';
export type AutoTally = { total: Record<string, number>; day: string; today: Record<string, number> };

const counts = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object' && !Array.isArray(v))
    for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = Math.floor(n);
  return out;
};

export function parseAutoTally(raw: unknown): AutoTally {
  try {
    const v = typeof raw === 'string' && raw ? JSON.parse(raw) : null;
    return { total: counts(v?.total), day: typeof v?.day === 'string' ? v.day : '', today: counts(v?.today) };
  } catch {
    return { total: {}, day: '', today: {} };
  }
}

/** n건 더하기. 날짜가 바뀌었으면 '오늘'은 새로 센다. */
export function addAuto(t: AutoTally, job: string, n: number, now: number): AutoTally {
  const day = dayKey(now);
  const today = t.day === day ? { ...t.today } : {};
  today[job] = (today[job] ?? 0) + n;
  return { total: { ...t.total, [job]: (t.total[job] ?? 0) + n }, day, today };
}

type KV = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
let autoChain: Promise<void> = Promise.resolve();

/**
 * 자동 업무가 일을 끝낸 곳에서 부른다(n = 처리한 건수). 한 번에 하나씩 차례로 적어서 동시에 불려도 수가 안 빠진다.
 * 레벨용 숫자일 뿐이라 실패해도 조용히 넘어간다(자동 업무를 멈추지 않음).
 */
export function bumpAutoWork(job: AutoJobId, n = 1, store: KV = AsyncStorage, now = Date.now()): Promise<void> {
  const k = Math.floor(n);
  if (!(k > 0)) return autoChain;
  autoChain = autoChain.then(async () => {
    try {
      const cur = parseAutoTally(await store.getItem(AUTO_KEY));
      await store.setItem(AUTO_KEY, JSON.stringify(addAuto(cur, job, k, now)));
    } catch {
      // 레벨 숫자만 못 올림.
    }
  });
  return autoChain;
}

export async function readAutoTally(): Promise<AutoTally> {
  return parseAutoTally(await AsyncStorage.getItem(AUTO_KEY).catch(() => null));
}

export async function saveTeamRun(e: TeamRunEntry): Promise<void> {
  try {
    const list = await readTeamLog();
    // 처음 모을 때는 새 기록을 넣기 '전' 목록으로 시작해야 두 번 세지 않는다.
    const tally = parseTally(await AsyncStorage.getItem(TALLY_KEY)) ?? countReports(list);
    const fresh = !list.some((x) => x?.id === e.id);
    await AsyncStorage.multiSet([
      [KEY, JSON.stringify(pushEntry(list, e))],
      [TALLY_KEY, JSON.stringify(fresh ? countReports([e], tally) : tally)],
    ]);
  } catch {
    // 기록 실패는 대화에 영향 없음.
  }
}
