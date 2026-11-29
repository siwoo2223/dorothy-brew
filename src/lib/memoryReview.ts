// '확인할 기억': 도로시가 사장님 말 말고 다른 데서(메시지·통화·회사 활동, 바깥 글을 읽은 대화) 알아낸 사실은
// 바로 기억에 넣지 않고 여기 줄 세워 사장님이 맞다고 할 때만 기억이 된다. 줄 자체는 store의 memoryQueue
// ('dorothy.memoryQueue')에 있고, 백그라운드는 pushIncoming('memories', [{ …, pending: true, source: { kind: 'inferred', … } }])로만 넣는다.
// 여기는 '아니에요'로 버린 사실 목록(같은 걸 다음 날 또 묻지 않게)과 백그라운드용 읽기 도우미.
// React 없이 돈다(백그라운드에서도 부름) — AsyncStorage만 쓴다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { memoryKey } from './recall';

export const QUEUE_KEY = 'dorothy.memoryQueue';
const DISMISSED_KEY = 'dorothy.memoryDismissed';
/** 줄은 최근 것 위주로 이만큼만(길어지면 숙제가 된다). */
export const QUEUE_MAX = 30;
const DISMISSED_MAX = 300;

/** '아니에요'로 버린 사실들의 비교 열쇠. 못 읽으면 빈 목록. */
export async function readDismissedKeys(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(DISMISSED_KEY);
    const v = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** 버린 사실을 적어 둔다(앱에서만 부름). */
export async function rememberDismissed(contents: string[]): Promise<void> {
  const keys = contents.map(memoryKey).filter(Boolean);
  if (!keys.length) return;
  try {
    const cur = [...(await readDismissedKeys())].filter((k) => !keys.includes(k));
    await AsyncStorage.setItem(DISMISSED_KEY, JSON.stringify([...cur, ...keys].slice(-DISMISSED_MAX)));
  } catch {
    // 못 적어도 큰일은 아니다(같은 게 한 번 더 물어질 뿐)
  }
}

/** 지금 확인을 기다리는 것(백그라운드가 '이미 물어본 것'을 다시 뽑지 않게). 못 읽으면 빈 목록. */
export async function readQueuedContents(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.map((m) => String(m?.content ?? '')).filter(Boolean) : [];
  } catch {
    return [];
  }
}
