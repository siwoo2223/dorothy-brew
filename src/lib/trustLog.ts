// 신뢰 계기판 기록(이 폰에만): 초안을 보냈을 때·안 보냈을 때 한 줄씩, 묵힌 초안은 화면을 열 때 쓸어 담는다.
// 계산 규칙은 trust.ts(순수). 기록이 실패해도 보내기·취소는 그대로 되어야 하므로 조용히 넘어간다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { maskText } from './secretMask';
import { draftCat, draftText, mergeLog, sentEntry, sweepExpired, type DraftCat, type TrustEntry } from './trust';
import type { ChatDraft, ChatTurn } from './types';

const KEY = 'dorothy.trustLog';

export async function readTrustLog(): Promise<TrustEntry[]> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
    return Array.isArray(v) ? v.filter((e) => e && typeof e.key === 'string' && typeof e.at === 'number') : [];
  } catch {
    return [];
  }
}

let chain: Promise<void> = Promise.resolve();
function append(add: TrustEntry[]): Promise<void> {
  if (!add.length) return chain;
  const safe = add.map((e) => ({
    ...e,
    ...(e.before ? { before: maskText(e.before, { otp: true }) } : {}),
    ...(e.after ? { after: maskText(e.after, { otp: true }) } : {}),
  }));
  chain = chain.then(async () => AsyncStorage.setItem(KEY, JSON.stringify(mergeLog(await readTrustLog(), safe)))).catch(() => {});
  return chain;
}

/** 도로시가 먼저 써 둔 초안 카드(결재함·대화)를 보냈다. sentText = 사장님이 고친 뒤 실제로 보낸 글. */
export function recordDraftSent(turnId: string, d: ChatDraft, sentText: string): Promise<void> {
  if (d.kind === 'brainNote') return Promise.resolve();
  return append([sentEntry(`${turnId}:${d.id}`, draftCat(d), draftText(d), sentText, Date.now())]);
}

/** 초안을 안 보냄으로 닫았다. */
export function recordDraftDropped(turnId: string, d: ChatDraft): Promise<void> {
  if (d.kind === 'brainNote') return Promise.resolve();
  return append([{ key: `${turnId}:${d.id}`, at: Date.now(), cat: draftCat(d), outcome: 'dropped' }]);
}

/** 맡긴 일이라 도로시가 대신 보냈다(성적엔 안 들어가고 따로 센다). 보낸 글은 가려서 짧게. */
export function recordAutoSent(key: string, cat: DraftCat, text: string): Promise<void> {
  return append([{ key, at: Date.now(), cat, outcome: 'auto', after: String(text ?? '').slice(0, 300) }]);
}

/** 대신 보낸 초안 key(turnId:draftId) — 앱이 그 카드를 '보냄'으로 닫는 데 쓴다. */
export async function autoSentKeys(): Promise<Set<string>> {
  return new Set((await readTrustLog()).filter((e) => e.outcome === 'auto').map((e) => e.key));
}

/** 대화 중에 도로시가 쓴 메시지·메일(확인 카드). */
export function recordChatSend(actionId: string, cat: DraftCat, before: string, after: string | null): Promise<void> {
  const key = `chat:${actionId}`;
  return append([after == null ? { key, at: Date.now(), cat, outcome: 'dropped' } : sentEntry(key, cat, before, after, Date.now())]);
}

/** 결재 기한이 지난 초안을 '묵힘'으로 적고, 최신 기록을 돌려준다. */
export async function sweepTrustLog(chat: readonly ChatTurn[]): Promise<TrustEntry[]> {
  const log = await readTrustLog();
  const add = sweepExpired(chat, new Set(log.map((e) => e.key)), Date.now());
  if (add.length) await append(add);
  return add.length ? readTrustLog() : log;
}

export async function clearTrustLog(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => {});
}
