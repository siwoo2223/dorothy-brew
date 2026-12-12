// 거래처 연결 저장(이 폰): 'dorothy.customerLinks'. 화면은 useCustomerLinks()로 구독하고,
// 백그라운드(미수 독촉 등)는 readCustomerLinks()로 읽는다. 계산 규칙은 customerLinks.ts.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { parseLinks, upsertLink, type CustomerLink } from './customerLinks';

export const LINKS_KEY = 'dorothy.customerLinks';
let cache: CustomerLink[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export async function readCustomerLinks(): Promise<CustomerLink[]> {
  try {
    cache = parseLinks(JSON.parse((await AsyncStorage.getItem(LINKS_KEY)) ?? '[]'));
  } catch {
    cache = [];
  }
  loaded = true;
  emit();
  return cache;
}

let chain: Promise<void> = Promise.resolve();
/** 연결 하나를 저장(같은 거래처면 바꿈, 비우면 지움). */
export function saveCustomerLink(next: Omit<CustomerLink, 'updatedAt'>): Promise<void> {
  chain = chain
    .then(async () => {
      const cur = await readCustomerLinks();
      cache = upsertLink(cur, next);
      await AsyncStorage.setItem(LINKS_KEY, JSON.stringify(cache));
      emit();
    })
    .catch(() => {});
  return chain;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useCustomerLinks(): CustomerLink[] {
  const links = useSyncExternalStore(subscribe, () => cache, () => cache);
  useEffect(() => {
    if (!loaded) readCustomerLinks().catch(() => {});
  }, []);
  return links;
}
