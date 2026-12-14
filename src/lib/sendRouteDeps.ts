/**
 * sendRoute.ts 에 끼우는 실제 길들(휴대폰 알림 답장 · 사무실 PC 카톡 줄 · 공유 화면)과,
 * '나갔는지 모르는 채 멈춘 카드' 표시를 이 폰에 적어 두는 곳. 화면·대화 두뇌는 sendKakaoCard 만 부른다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, Share } from 'react-native';

import { companyConfigured } from './company';
import * as inbox from './inbox';
import { officeRooms, officeSend } from './officePc';
import { runKakaoSend, type RouteCard, type SendResult, type SendRouteDeps, type UnsureMark } from './sendRoute';
import { followOfficeSend } from './watches';

const UNSURE_KEY = 'dorothy.sendRoute.unsure.v1';
const UNSURE_MAX = 30;
/** 사무실 PC 상태 읽기는 이만큼만 기다린다(읽기뿐이라 끊어도 안전). 줄에 넣는 호출에는 시간 제한을 따로 두지 않는다. */
const ROOMS_WAIT_MS = 8000;
const LAST_APP_SINCE_MS = 7 * 24 * 60 * 60 * 1000;

type KV = Pick<typeof AsyncStorage, 'getItem' | 'setItem'>;

/** 멈춘 카드 표시 저장소(카드 id → 길·방). 오래된 것부터 UNSURE_MAX 장까지만. 시험: tests/sendRoute.test.ts. */
export function unsureStore(store: KV = AsyncStorage): SendRouteDeps['unsure'] {
  const read = async (): Promise<Record<string, UnsureMark>> => {
    try {
      const v: unknown = JSON.parse((await store.getItem(UNSURE_KEY)) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, UnsureMark>) : {};
    } catch {
      return {};
    }
  };
  const ok = (m: UnsureMark | undefined): m is UnsureMark => !!m && (m.via === 'phone' || m.via === 'officePc') && typeof m.room === 'string' && !!m.room;
  return {
    get: async (id) => {
      const m = (await read())[id];
      return ok(m) ? m : null;
    },
    set: async (id, m) => {
      const all = await read();
      delete all[id];
      all[id] = m;
      const keys = Object.keys(all);
      for (const k of keys.slice(0, Math.max(0, keys.length - UNSURE_MAX))) delete all[k];
      await store.setItem(UNSURE_KEY, JSON.stringify(all));
    },
    clear: async (id) => {
      const all = await read();
      if (!(id in all)) return;
      delete all[id];
      await store.setItem(UNSURE_KEY, JSON.stringify(all));
    },
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(why)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

const realDeps = (): SendRouteDeps => ({
  repliableRooms: (maxAgeMs) => inbox.repliableRooms(maxAgeMs),
  lastAppOf: async (room) => {
    const list = await inbox.getMessages(Date.now() - LAST_APP_SINCE_MS, 3000).catch(() => []);
    let last: inbox.InboxMessage | null = null;
    for (const m of list) if (m.conversation === room && (!last || m.time >= last.time)) last = m;
    return last ? last.app : null;
  },
  replyToRoom: (room, text) => inbox.replyToRoom(room, text),
  companyOn: () => companyConfigured(),
  officeRooms: (q) => withTimeout(officeRooms(q), ROOMS_WAIT_MS, '응답이 늦어요'),
  officeSend: (room, text, clientId) => officeSend(room, text, clientId),
  followOfficeSend: () => followOfficeSend(),
  shareToKakao: (text) => inbox.shareToKakao(text),
  systemShare: async (text) => {
    // 휴대폰은 공유창이 뜨면 된 것(닫힐 때까지 기다리지 않는다). PC(웹)는 브라우저가 못 열면 실패.
    if (Platform.OS === 'web') return Share.share({ message: text }).then(() => true, () => false);
    Share.share({ message: text }).catch(() => {});
    return true;
  },
  unsure: unsureStore(),
});

/** 확인 카드의 [보내기]를 누른 뒤(인증번호·빨간 경고 검사를 지난 뒤)에만 부른다. */
export function sendKakaoCard(card: RouteCard): Promise<SendResult> {
  return runKakaoSend(card, realDeps());
}
