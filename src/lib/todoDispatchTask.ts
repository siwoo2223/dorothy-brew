// 할 일 나눠 주기 실행: 카드의 [진행]에서 부른다. 계획(todoDispatch.ts, 순수)대로 팀원을 동시에 돌리고(deps.run =
// assistant.runTeamTasks — team_dispatch와 같은 길, 비서 팀 기록·레벨에 남음), 이번에 맡긴 항목을 이 폰에 적어
// 다음 번엔 그다음 것부터 고른다. 팀원은 읽기·조사·초안만(보내기·저장 없음). 이 파일은 assistant.ts를 몰라도 된다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { MemberResult, TeamMember } from './team';
import { hasDraft, markSent, planTasks, resultsText, type TodoPlan } from './todoDispatch';

const RECENT_KEY = 'dorothy.todoDispatch.sent';

/** 항목 id → 마지막으로 맡긴 시각(ms). */
export async function readRecent(): Promise<Record<string, number>> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_KEY);
    const v = raw ? JSON.parse(raw) : {};
    const out: Record<string, number> = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, t] of Object.entries(v)) if (typeof t === 'number' && Number.isFinite(t)) out[k] = t;
    return out;
  } catch {
    return {};
  }
}

export type TodoRunDeps = {
  /** 팀원 여럿을 동시에 가동(assistant.runTeamTasks). */
  run: (tasks: { member: TeamMember; task: string }[]) => Promise<MemberResult[]>;
  now?: number;
};

let inFlight = false;

/**
 * 계획대로 한 번 돌기. text = 대화에 올릴 팀별 결과, drafts = 보낼 글 초안이 있는 보고서가 있나(팀장이 확인 카드로 올릴 것).
 * 다른 실행이 돌고 있으면 null.
 */
export async function runTodoPlan(plan: TodoPlan, deps: TodoRunDeps): Promise<{ text: string; drafts: boolean; teams: number } | null> {
  if (inFlight) return null;
  inFlight = true;
  try {
    const tasks = planTasks(plan);
    const results = tasks.length ? await deps.run(tasks.map(({ member, task }) => ({ member, task }))) : [];
    const now = deps.now ?? Date.now();
    await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(markSent(await readRecent(), plan, now))).catch(() => {});
    return { text: resultsText(plan, results), drafts: results.some((r) => r.ok && hasDraft(r.text)), teams: results.length };
  } finally {
    inFlight = false;
  }
}
