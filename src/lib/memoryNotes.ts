// 대화 중 도로시가 기억을 저장·수정·삭제하면 답 아래에 한 줄로 알린다: '🧠 기억했어요 · 보기 / 취소'.
// 취소는 그 일을 되돌린다. (assistant.ts가 만들고, chat.tsx가 보여 준다.)
import type { StoreActions } from './store';
import type { Memory } from './types';

export type MemoryNote =
  | { id: string; kind: 'added'; memory: Memory }
  | { id: string; kind: 'updated'; memoryId: string; before: { category: string; content: string }; after: { category: string; content: string } }
  | { id: string; kind: 'deleted'; memory: Memory; index: number }
  | { id: string; kind: 'queued'; memory: Memory };

const short = (s: string, n = 28) => {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** 알림 줄 글: '기억했어요 · 킹스푸드는 냉동 고객'. */
export function noteText(n: MemoryNote): string {
  switch (n.kind) {
    case 'added':
      return `기억했어요 · ${short(n.memory.content)}`;
    case 'updated':
      return `기억을 고쳤어요 · ${short(n.after.content)}`;
    case 'deleted':
      return `기억에서 지웠어요 · ${short(n.memory.content)}`;
    case 'queued':
      return `확인할 기억에 넣었어요 · ${short(n.memory.content)}`;
  }
}

/** 기억 화면에서 볼 기억 id(지운 것은 없음). */
export function noteMemoryId(n: MemoryNote): string | null {
  if (n.kind === 'added' || n.kind === 'queued') return n.memory.id;
  if (n.kind === 'updated') return n.memoryId;
  return null;
}

/** 취소: 방금 한 일을 되돌린다. 짧은 확인 글을 돌려준다. */
export function undoNote(n: MemoryNote, actions: StoreActions): string {
  switch (n.kind) {
    case 'added':
      actions.deleteMemory(n.memory.id);
      return '기억하지 않았어요';
    case 'updated':
      actions.updateMemory(n.memoryId, n.before);
      return '예전 내용으로 되돌렸어요';
    case 'deleted':
      actions.restoreMemory(n.memory, n.index);
      return '다시 기억했어요';
    case 'queued':
      actions.dismissQueuedMemory(n.memory.id, false);
      return '확인할 기억에서 뺐어요';
  }
}
