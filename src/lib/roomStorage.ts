/**
 * 대화방 저장: 방마다 따로 한 칸('dorothy.room.<id>')에 두고, 목록·곁정보는 'dorothy.rooms' 한 칸에 둔다.
 * 안드로이드는 한 칸이 2MB를 넘으면 아예 못 읽으므로, 방을 한 칸에 몰아넣지 않는다. 저장은 바뀐 방(배열이 새것)만 쓴다.
 * AsyncStorage 를 직접 부르지 않고 kv 를 받아서 node 테스트로 확인한다.
 */
import { emptyRooms, sanitizeRooms, validRoomId, MAIN_ROOM, type RoomsState } from './rooms';

export const ROOMS_INDEX_KEY = 'dorothy.rooms';
export const roomKey = (id: string): string => `dorothy.room.${id}`;

export type RoomKv = {
  getItem: (k: string) => Promise<string | null>;
  setItem: (k: string, v: string) => Promise<void>;
  removeItem: (k: string) => Promise<void>;
};

/** 읽은 결과. failed = 칸을 못 읽음(덮어쓰지 말 것), broken = 깨진 원문(따로 남겨 둘 것). */
export type RoomsLoad = { rooms: RoomsState; failed: boolean; broken: string[] };

/** 저장된 방을 다 읽는다(던지지 않음). 칸 하나를 못 읽으면 failed. */
export async function loadRooms(kv: Pick<RoomKv, 'getItem'>): Promise<RoomsLoad> {
  const broken: string[] = [];
  let index: { ids?: unknown; info?: unknown } = {};
  try {
    const raw = await kv.getItem(ROOMS_INDEX_KEY);
    if (raw == null) return { rooms: emptyRooms(), failed: false, broken };
    try {
      index = JSON.parse(raw) ?? {};
    } catch {
      broken.push(raw);
      return { rooms: emptyRooms(), failed: false, broken };
    }
  } catch {
    return { rooms: emptyRooms(), failed: true, broken };
  }
  const ids = Array.isArray(index.ids) ? index.ids.filter((x): x is string => validRoomId(x) && x !== MAIN_ROOM) : [];
  const turns: Record<string, unknown> = {};
  let failed = false;
  for (const id of ids) {
    try {
      const raw = await kv.getItem(roomKey(id));
      if (raw == null) continue;
      try {
        turns[id] = JSON.parse(raw);
      } catch {
        broken.push(raw);
      }
    } catch {
      failed = true;
    }
  }
  return { rooms: sanitizeRooms({ turns, info: index.info }), failed, broken };
}

/** 목록 칸에 쓰는 값. */
export const serializeIndex = (s: RoomsState): string => JSON.stringify({ v: 1, ids: Object.keys(s.turns), info: s.info });

/**
 * 바뀐 방만 쓴다: prev 와 배열이 다른 방은 쓰고, 없어진 방은 지우고, 목록 칸은 늘 쓴다.
 * prev 가 null 이면(처음) 모든 방을 쓴다. 실패하면 throw.
 */
export async function saveRooms(prev: RoomsState | null, next: RoomsState, kv: Pick<RoomKv, 'setItem' | 'removeItem'>): Promise<void> {
  for (const [id, list] of Object.entries(next.turns)) {
    if (prev && prev.turns[id] === list) continue;
    await kv.setItem(roomKey(id), JSON.stringify(list));
  }
  for (const id of Object.keys(prev?.turns ?? {})) {
    if (!(id in next.turns)) await kv.removeItem(roomKey(id));
  }
  await kv.setItem(ROOMS_INDEX_KEY, serializeIndex(next));
}

/** 저장을 한 줄로 세운다(빨리 연달아 바뀌어도 순서대로, 마지막으로 쓴 것을 기준으로 다음 차이를 본다). */
export function makeRoomSaver(kv: Pick<RoomKv, 'setItem' | 'removeItem'>) {
  let saved: RoomsState | null = null;
  let chain: Promise<unknown> = Promise.resolve();
  return {
    /** 읽어 온 그대로(저장할 필요 없음)라고 적어 둔다. */
    loaded(s: RoomsState) {
      saved = s;
    },
    save(next: RoomsState): Promise<void> {
      const job = chain.catch(() => {}).then(async () => {
        await saveRooms(saved, next, kv);
        saved = next;
      });
      chain = job;
      return job;
    },
  };
}
