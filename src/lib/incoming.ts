// 백그라운드 → 앱 넘겨주기 함. 백그라운드 작업(먼저 알려주기·자동 파악·말투 학습)은 앱이 열려 있는 동안에도
// 돌 수 있는데, 그때 'dorothy.memories' 같은 본 저장 칸에 직접 쓰면 열려 있는 앱이 옛 목록으로 다시 덮어써
// 새로 배운 것이 사라졌다. 그래서 백그라운드는 여기(*.incoming)에만 넣고, 앱(store)이 읽어서 id로 합친 뒤
// 비운다. 항목마다 따로 칸을 써서(읽고-고쳐-쓰기 없음) 둘이 동시에 움직여도 서로 지우지 않는다.
// React 없이 돌아가야 한다(백그라운드 작업에서 부름) — AsyncStorage만 쓴다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ChatTurn } from './types';

/** chat = 도로시가 먼저 확인해 올린 대화(한 번에 하나로 묶은 말), followups = 회신 대기·받을 것. */
export type IncomingKind = 'memories' | 'todoCandidates' | 'chat' | 'followups';

const PREFIX: Record<IncomingKind, string> = {
  memories: 'dorothy.memories.incoming.',
  todoCandidates: 'dorothy.todoCandidates.incoming.',
  chat: 'dorothy.chat.incoming.',
  followups: 'dorothy.followups.incoming.',
};
/** 한 칸에 배열로 넣는 옛/다른 작성자용 칸도 함께 읽는다(있으면). */
const LEGACY: Record<IncomingKind, string> = {
  memories: 'dorothy.memories.incoming',
  todoCandidates: 'dorothy.todoCandidates.incoming',
  chat: 'dorothy.chat.incoming',
  followups: 'dorothy.followups.incoming',
};
const STYLE_KEY = 'dorothy.styleProfile.incoming';

export type IncomingStyle = { guide: string; learnedAt: string };

const listeners = new Set<() => void>();

/** 같은 실행 중(앱이 열려 있을 때)에 새 항목이 들어오면 알려 준다. 해제 함수를 돌려준다. */
export function onIncoming(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function notify() {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      // 듣는 쪽 오류는 무시
    }
  }
}

/** 백그라운드가 새로 찾은 항목들을 넣는다(항목마다 id가 있어야 한다). */
export async function pushIncoming(kind: IncomingKind, items: { id: string }[]): Promise<void> {
  const good = items.filter((x) => x && typeof x.id === 'string' && x.id);
  if (!good.length) return;
  await AsyncStorage.multiSet(good.map((x) => [PREFIX[kind] + x.id, JSON.stringify(x)] as [string, string]));
  notify();
}

/**
 * 도로시가 백그라운드에서 확인한 것을 대화에 올릴 말(assistant 턴 하나)로 넣는다. 앱이 열리면 대화 끝에 붙인다.
 * 'dorothy.chat'을 직접 고치지 않는다(열려 있는 앱이 덮어쓰므로).
 */
export async function pushIncomingChat(turn: ChatTurn & { role: 'assistant' }): Promise<void> {
  await pushIncoming('chat', [turn]);
}

/** 새로 배운 말투 설명서를 넣는다(가장 최근 것 하나만 남는다). */
export async function pushIncomingStyle(style: IncomingStyle): Promise<void> {
  await AsyncStorage.setItem(STYLE_KEY, JSON.stringify(style));
  notify();
}

export type IncomingBatch<T> = { items: T[]; keys: string[] };

/** 들어와 있는 항목을 읽는다(아직 지우지 않음). 합친 뒤 clearIncoming(keys)로 비운다. */
export async function peekIncoming<T extends { id: string }>(kind: IncomingKind): Promise<IncomingBatch<T>> {
  const all = await AsyncStorage.getAllKeys();
  const keys = all.filter((k) => k.startsWith(PREFIX[kind]) || k === LEGACY[kind]);
  if (!keys.length) return { items: [], keys: [] };
  const pairs = await AsyncStorage.multiGet(keys);
  const items: T[] = [];
  for (const [, raw] of pairs) {
    if (!raw) continue;
    try {
      const v = JSON.parse(raw);
      for (const x of Array.isArray(v) ? v : [v]) if (x && typeof x === 'object' && typeof x.id === 'string') items.push(x as T);
    } catch {
      // 깨진 항목은 버린다(아래에서 칸째 지운다)
    }
  }
  return { items, keys };
}

export async function peekIncomingStyle(): Promise<IncomingStyle | null> {
  const raw = await AsyncStorage.getItem(STYLE_KEY);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v.guide === 'string' ? { guide: v.guide, learnedAt: String(v.learnedAt ?? '') } : null;
  } catch {
    return null;
  }
}

export async function clearIncoming(keys: string[]): Promise<void> {
  if (keys.length) await AsyncStorage.multiRemove(keys);
}

/** 말투 칸은 읽은 그 값일 때만 지운다(그 사이 새로 들어온 게 있으면 남겨 둔다). */
export async function clearIncomingStyle(seen: IncomingStyle): Promise<void> {
  const now = await peekIncomingStyle();
  if (now && now.learnedAt === seen.learnedAt && now.guide === seen.guide) await AsyncStorage.removeItem(STYLE_KEY);
}
