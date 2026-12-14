/**
 * 대화 화면(chat.tsx)을 대화방 하나에 맞춰 보여 주는 저장소 창: main 이면 저장소 그대로, 다른 방이면
 * state.chat = 그 방의 말, appendChat(방 안 줌) = 그 방, 대화 요약은 없음(요약은 main 것). 대화 화면 코드는 그대로 둔다.
 */
import { useMemo } from 'react';

import { MAIN_ROOM, scopeState } from './rooms';
import { useStore, type Store } from './store';

export function useRoomStore(room: string = MAIN_ROOM): Store {
  const store = useStore();
  return useMemo(() => {
    if (room === MAIN_ROOM) return store;
    const base = store.actions;
    const actions: Store['actions'] = {
      ...base,
      // 이 방에서 올리는 말은 이 방으로(다른 방을 콕 집어 주면 그리로 — 팀 보고서 등).
      appendChat: (turn, target) => base.appendChat(turn, target ?? room),
      clearChat: () => base.clearRoom(room),
      // 대화 요약은 도로시 대화(main)에만 있다.
      setChatSummary: () => {},
      setChatSummaryText: () => {},
    };
    return { ...store, state: scopeState(store.state, room), getState: () => scopeState(store.getState(), room), actions };
  }, [store, room]);
}
