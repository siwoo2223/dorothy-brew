import { useSyncExternalStore } from 'react';

/**
 * '화면 기준' 대화: 사장님이 보던 화면(예: 돈 탭)의 요약을, 대화창을 여는 동안 메시지마다 숨은 자료로
 * 붙인다(chat.tsx send()의 extra — 대화 기록에는 남지 않음). 그래서 "페소만", "오래된 순"처럼 짧게 물어도
 * 그 화면 기준으로 알아듣는다. 표시(칩)의 ✕를 누르거나 대화창을 닫으면 지워져 일반 대화가 된다.
 * 지금은 C 화면(도로시 v2)의 가운데 '도' 버튼만 정한다. 정해진 게 없으면 대화는 예전과 똑같다.
 */
export type ChatScope = {
  /** 칩에 보일 짧은 말, 예: '돈 화면 기준 · 받을 돈 5곳'. */
  label: string;
  /** 숨은 자료 블록(<화면_기준> … </화면_기준>). */
  context: string;
  /** 자료에 남이 한 말이 들어 있다(예: 회의 받아쓰기) → 그 턴의 새 기억은 '확인할 기억'으로. */
  outside?: boolean;
};

let current: ChatScope | null = null;
const listeners = new Set<() => void>();

export function setChatScope(next: ChatScope | null): void {
  if (next === current) return;
  current = next;
  for (const l of [...listeners]) l();
}

export function getChatScope(): ChatScope | null {
  return current;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => current;

export function useChatScope(): ChatScope | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
