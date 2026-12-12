// 하루 결산을 '지금' 만들기(앱이 열려 있을 때: 설정의 [지금 보기], 도로시 daily_wrap 도구).
// 저녁 백그라운드(proactiveTask evening)와 같은 dailyWrap 계산을 쓴다. 결산 켜기/끄기 설정도 여기.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { readActivity } from './activityLog';
import { dailyWrap, type Wrap } from './dailyWrap';
import * as inbox from './inbox';
import type { AppState } from './store';
import { sweepTrustLog } from './trustLog';

export const WRAP_ON_KEY = 'dorothy.dailyWrapOn';
const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export async function dailyWrapOn(): Promise<boolean> {
  return (await AsyncStorage.getItem(WRAP_ON_KEY).catch(() => null)) !== 'false';
}
export async function setDailyWrapOn(on: boolean): Promise<void> {
  await AsyncStorage.setItem(WRAP_ON_KEY, on ? 'true' : 'false');
}

type S = Pick<AppState, 'chat' | 'tasks' | 'followups' | 'todoCandidates' | 'memoryQueue'>;

export async function wrapNow(state: S, now = Date.now()): Promise<Wrap> {
  const chat = state.chat ?? [];
  const [trust, activity, status] = await Promise.all([sweepTrustLog(chat).catch(() => []), readActivity().catch(() => []), within(inbox.inboxStatus(), 2000, null)]);
  const start = Date.parse(`${new Date(now + 8 * 3600_000).toISOString().slice(0, 10)}T00:00:00+08:00`);
  const calls = status?.calls ? await within(inbox.getCalls(start, 300), 3000, null) : null;
  const pendingDrafts = chat
    .filter((t) => t && t.role === 'assistant' && Array.isArray(t.drafts) && now - Date.parse(t.createdAt) < 48 * 3600_000)
    .reduce((n, t) => n + (t.drafts ?? []).filter((d) => d && !d.status && d.kind !== 'brainNote').length, 0);
  return dailyWrap({
    now,
    activity,
    trust,
    tasks: state.tasks ?? [],
    followups: state.followups ?? [],
    candidates: (state.todoCandidates ?? []).length,
    memoryQueue: (state.memoryQueue ?? []).length,
    pendingDrafts,
    missedCalls: calls ? calls.filter((c) => c.type === 'missed').length : null,
  });
}
