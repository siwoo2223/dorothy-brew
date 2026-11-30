// '고객에게 절대 안 보낼 것' 목록(사장님이 정함, 이 폰에만). 확인 카드의 보내기 전 검사(sendCheck)가 쓴다.
// 기본 단어(원가·마진·콜로더 …)는 sendCheck.BUILTIN_NEVER_SHARE 에 있고 늘 함께 본다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseNeverShare } from './sendCheck';

const KEY = 'dorothy.neverShare';
let cache: string[] | null = null;

export async function getNeverShare(): Promise<string[]> {
  if (cache) return cache;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(v) ? parseNeverShare(v.map(String).join('\n')) : [];
  } catch {
    cache = [];
  }
  return cache;
}

export async function setNeverShare(raw: string): Promise<string[]> {
  const list = parseNeverShare(raw);
  cache = list;
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
  return list;
}
