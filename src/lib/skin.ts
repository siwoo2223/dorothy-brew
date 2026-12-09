import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { DEFAULT_SKIN_PREF, parseSkinPref, type SkinPref } from './skins';

/**
 * 고른 화면 스타일·캐릭터를 기억한다. 큰 저장소(store.tsx)와 따로 둔 작은 저장소: useTheme()이 64개 화면에서
 * 불리니, 스킨만 바뀌었을 때 그 화면들만 다시 그리게 useSyncExternalStore로 구독한다.
 */
const KEY = 'dorothy.skin';

let pref: SkinPref = DEFAULT_SKIN_PREF;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

// 앱을 열 때 한 번 읽는다(읽기 전엔 기본 스킨으로 그린다).
AsyncStorage.getItem(KEY)
  .then((raw) => {
    pref = parseSkinPref(raw);
    emit();
  })
  .catch(() => {});

export function setSkinPref(next: Partial<SkinPref>) {
  pref = { ...pref, ...next };
  emit();
  AsyncStorage.setItem(KEY, JSON.stringify(pref)).catch(() => {});
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useSkinPref(): SkinPref {
  return useSyncExternalStore(subscribe, () => pref, () => pref);
}
