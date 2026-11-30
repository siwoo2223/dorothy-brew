// 전화 전 브리핑 저장(최근 20건, 이 폰에만)과 통화 요약이 생긴 뒤 '빠진 것' 알림.
// 통화 요약은 통화 녹음 백업·요약이 켜져 있을 때만 생긴다(recordings.ts) — 꺼져 있으면 이 확인도 없다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { briefForCall, missedInSummary, missedNote, type CallBrief } from './callBrief';
import type { CallSummary } from './callStore';
import { logError } from './errorLog';

const KEY = 'dorothy.callBriefs';
const MAX = 20;

export async function loadBriefs(): Promise<CallBrief[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as CallBrief[]).filter((b) => b && typeof b.who === 'string' && Array.isArray(b.items)) : [];
  } catch {
    return [];
  }
}

async function saveAll(list: CallBrief[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))).catch(() => {});
}

/** [전화 걸기]를 눌렀을 때 그 브리핑을 적어 둔다(통화 요약과 맞춰 보려고). */
export async function saveBrief(b: CallBrief): Promise<void> {
  if (!b.items.length) return;
  await saveAll([{ ...b, at: new Date().toISOString() }, ...(await loadBriefs())]);
}

/**
 * 새 통화 요약 하나: 그 통화 전에 브리핑한 열린 일이 요약에 안 보이면 알림 한 번. 쓴 브리핑은 지운다(두 번 안 알림).
 * callIso = 통화 시각(callStore.callTimeOf).
 */
export async function checkMissedAfterCall(entry: CallSummary, callIso: string): Promise<void> {
  const briefs = await loadBriefs();
  const b = briefForCall(briefs, entry.name, callIso);
  if (!b) return;
  await saveAll(briefs.filter((x) => x !== b));
  const note = missedNote(b.who, missedInSummary(b.items, entry.summary));
  if (!note) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const notifications: typeof import('./notifications') = require('./notifications');
    await notifications.notifyNow('todo', { title: note.title, body: note.body, url: '/tasks' });
  } catch (e) {
    logError('callBrief.notify', e);
  }
}
