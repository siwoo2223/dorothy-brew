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

export async function saveTeamRun(e: TeamRunEntry): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(pushEntry(await readTeamLog(), e)));
  } catch {
    // 기록 실패는 대화에 영향 없음.
  }
}
