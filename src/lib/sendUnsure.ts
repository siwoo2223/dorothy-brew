/**
 * '나갔는지 모르는 채 멈춘 카드' 표시를 이 폰에 적어 두는 곳(카드 id → 길·방·글 지문). sendRoute.ts 가 쓰고,
 * 맡긴 일 자동 보내기(delegationTask.ts)가 읽는다 — 멈춘 초안을 휴대폰으로 또 보내지 않게.
 * 화면 없이 깨어난 백그라운드도 읽으므로 가벼운 모듈만 들여온다. 시험: tests/sendRoute.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { SendRouteDeps, UnsureMark } from './sendRoute';

const UNSURE_KEY = 'dorothy.sendRoute.unsure.v1';
const UNSURE_MAX = 30;

type KV = Pick<typeof AsyncStorage, 'getItem' | 'setItem'>;
export type UnsureStore = SendRouteDeps['unsure'] & { /** 멈춘 카드 id 전부. 못 읽으면 던진다(읽는 쪽이 '없다'로 착각하지 않게). */ ids(): Promise<string[]> };

/**
 * 멈춘 카드 표시 저장소. 오래된 것부터 UNSURE_MAX 장까지만.
 * 폰에 적기가 실패해도 이번 실행 동안은 기억한다(memo) — 적지 못했다고 다음 누름에 다른 길로 또 보내지 않게.
 */
export function unsureStore(store: KV = AsyncStorage): UnsureStore {
  /** 폰에 적다가 실패한 표시(이번 실행 동안만). 저장소보다 먼저 본다. 적기에 성공하면 여기서는 지운다. */
  const memo = new Map<string, UnsureMark>();
  const ok = (m: UnsureMark | undefined | null): m is UnsureMark => !!m && (m.via === 'phone' || m.via === 'officePc') && typeof m.room === 'string' && !!m.room;
  const parse = (raw: string | null): Record<string, UnsureMark> => {
    try {
      const v: unknown = JSON.parse(raw || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, UnsureMark>) : {};
    } catch {
      return {}; // 깨진 값은 없는 것으로
    }
  };
  const read = async (): Promise<Record<string, UnsureMark>> => parse(await store.getItem(UNSURE_KEY));
  return {
    get: async (id) => {
      const held = memo.get(id);
      if (held) return held;
      const m = (await read())[id];
      return ok(m) ? m : null;
    },
    set: async (id, m) => {
      memo.set(id, m);
      const all = await read();
      delete all[id];
      all[id] = m;
      const keys = Object.keys(all);
      for (const k of keys.slice(0, Math.max(0, keys.length - UNSURE_MAX))) delete all[k];
      await store.setItem(UNSURE_KEY, JSON.stringify(all));
      memo.delete(id);
    },
    clear: async (id) => {
      memo.delete(id);
      // 폰에 적힌 것을 못 지우면 던진다 — 표시는 그대로 남는다(멈춘 채로).
      const all = await read();
      if (!(id in all)) return;
      delete all[id];
      await store.setItem(UNSURE_KEY, JSON.stringify(all));
    },
    ids: async () => {
      const all = await read();
      const out = new Set(Object.keys(all).filter((k) => ok(all[k])));
      for (const k of memo.keys()) out.add(k);
      return [...out];
    },
  };
}

/** 앱이 쓰는 하나뿐인 저장소(화면·대화 두뇌·자동 보내기가 같이 본다). */
export const unsureMarks = unsureStore();
