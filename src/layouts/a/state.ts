/**
 * A 화면의 작은 공용 상태(React 바깥): 서랍 열기 요청, 아침 정리를 만드는 중인지, '나중에'로 접어 둔 할 일 후보 말.
 * 화면 어디서든 부르고(openADrawer), 하나뿐인 서랍·머리줄이 구독한다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

function cell<T>(initial: T) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      subs.forEach((fn) => {
        try {
          fn();
        } catch {
          // 받는 쪽 오류가 다른 쪽을 막지 않게
        }
      });
    },
    subscribe(fn: () => void) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

// ── 서랍 ──
/** section: 'pending'이면 '확인 기다리는 것'으로 맞춰 연다. seq는 같은 요청을 다시 해도 다시 맞추게. */
export type DrawerRequest = { open: boolean; section?: 'pending'; seq: number };
const drawer = cell<DrawerRequest>({ open: false, seq: 0 });
export function openADrawer(section?: 'pending'): void {
  drawer.set({ open: true, section, seq: drawer.get().seq + 1 });
}
export function closeADrawer(): void {
  if (drawer.get().open) drawer.set({ open: false, seq: drawer.get().seq });
}
export function useADrawer(): DrawerRequest {
  return useSyncExternalStore(drawer.subscribe, drawer.get, drawer.get);
}

// ── 아침 정리 만드는 중(머리줄 날짜 줄에 한 줄로 보인다) ──
const morningBusy = cell(false);
export const setMorningBusy = (on: boolean) => morningBusy.set(on);
export function useMorningBusy(): boolean {
  return useSyncExternalStore(morningBusy.subscribe, morningBusy.get, morningBusy.get);
}

// ── 아침 정리 알림을 눌러 들어옴(대화에 아침 인사를 올리고 그 말로 간다) ──
let morningWanted = false;
const morningReq = cell(0);
export function requestMorningTurn(): void {
  morningWanted = true;
  morningReq.set(morningReq.get() + 1);
}
/** 맡겨 둔 요청을 꺼낸다(한 번만). */
export function takeMorningRequest(): boolean {
  const w = morningWanted;
  morningWanted = false;
  return w;
}
export const subscribeMorningRequest = (fn: () => void) => morningReq.subscribe(fn);

// ── '나중에'로 접어 둔 할 일 후보 말(말 id). 폰에 남겨 앱을 다시 열어도 접힌 채로 ──
const LATER_KEY = 'dorothy.aTodoLater';
const later = cell<ReadonlySet<string>>(new Set());
let laterLoaded = false;
function loadLater() {
  if (laterLoaded) return;
  laterLoaded = true;
  AsyncStorage.getItem(LATER_KEY)
    .then((raw) => {
      const v: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(v)) later.set(new Set([...later.get(), ...v.filter((x): x is string => typeof x === 'string')]));
    })
    .catch(() => {});
}
function saveLater(next: Set<string>) {
  later.set(next);
  AsyncStorage.setItem(LATER_KEY, JSON.stringify([...next].slice(-60))).catch(() => {});
}
export function setTodoTurnLater(turnId: string, on: boolean): void {
  loadLater();
  const next = new Set(later.get());
  if (on) next.add(turnId);
  else next.delete(turnId);
  saveLater(next);
}
export function useTodoLater(): ReadonlySet<string> {
  loadLater();
  return useSyncExternalStore(later.subscribe, later.get, later.get);
}
