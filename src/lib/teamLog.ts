/**
 * 비서 팀 기록: 팀장이 팀원에게 나눠 준 일과 팀원 보고서를 이 폰에 최근 20번까지 남긴다(화면: app/team.tsx).
 * 카드번호·비밀번호처럼 보이는 숫자는 저장 전에 가린다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { maskText } from './secretMask';
import type { MemberResult } from './team';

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
