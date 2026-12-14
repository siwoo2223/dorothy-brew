/**
 * 주제별 대화의 저장(이 폰): 사장님이 만든 폴더·낱말·직접 옮긴 기록을 'dorothy.topics' 한 칸에 둔다. 대화 글은 넣지 않는다.
 * - 고칠 때는 읽고-고치고-쓰기를 한 줄로 세운다(연달아 눌러도 서로 덮어쓰지 않게).
 * - 저장 칸을 못 읽으면 쓰지 않는다(잠깐의 읽기 실패로 폴더·옮긴 기록을 빈 값으로 덮지 않게).
 * - 저장된 글이 깨져 있거나 일부를 못 읽었으면 원본을 'dorothy.topics.broken'에 먼저 옮겨 두고 나서야 새로 쓴다.
 * 순수 계산은 topics.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { readChatArchive } from './chatArchive';
import { parseTopicData, serializeTopicData, TOPICS_KEY, type TopicData, type TopicResult } from './topics';
import type { ChatTurn } from './types';

export const TOPICS_BROKEN_KEY = `${TOPICS_KEY}.broken`;

export type KeyValue = { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void> };

export function makeTopicStore(kv: KeyValue) {
  let chain: Promise<unknown> = Promise.resolve();

  /** 지금 저장된 것. 못 읽으면 throw(화면은 '못 불러왔어요'로 두고, 빈 값으로 덮어쓰지 않는다). */
  async function read(): Promise<{ data: TopicData; broken: boolean; partial?: true }> {
    await chain.catch(() => {});
    return parseTopicData(await kv.getItem(TOPICS_KEY));
  }

  /** 고친다: fn이 { ok:false }를 주면 아무것도 쓰지 않고 그대로 돌려준다. */
  function update(fn: (cur: TopicData) => TopicResult): Promise<TopicResult> {
    const job = chain
      .catch(() => {})
      .then(async (): Promise<TopicResult> => {
        const raw = await kv.getItem(TOPICS_KEY);
        const { data, broken, partial } = parseTopicData(raw);
        const next = fn(data);
        if (!next.ok) return next;
        // 깨진 원본은 지우지 않고 옆 칸에 치워 둔다(이게 실패하면 덮어쓰지 않고 멈춘다).
        if ((broken || partial) && raw) await kv.setItem(TOPICS_BROKEN_KEY, raw);
        await kv.setItem(TOPICS_KEY, serializeTopicData(next.data));
        return next;
      });
    chain = job;
    return job;
  }

  return { read, update };
}

export const topicStore = makeTopicStore(AsyncStorage);

/**
 * 보관함(옛 대화 파일)은 통째로 읽어야 해서 느릴 수 있다 → 한 번 읽은 것을 들고 있는다. 보관함은 '지금 대화'의
 * 맨 앞 턴이 바뀔 때(오래된 턴이 보관함으로 넘어갈 때)만 달라지므로 그 id를 열쇠로 쓴다.
 * 빈 결과는 들고 있지 않는다(읽기 실패가 '옛 대화 없음'으로 굳지 않게).
 */
export function makeArchiveCache(read: () => Promise<ChatTurn[]>) {
  let hold: { key: string; turns: ChatTurn[] } | null = null;
  return async (key: string): Promise<ChatTurn[]> => {
    if (hold && hold.key === key) return hold.turns;
    const turns = await read().catch(() => [] as ChatTurn[]);
    hold = turns.length ? { key, turns } : null;
    return turns;
  };
}

export const archiveTurns = makeArchiveCache(readChatArchive);
