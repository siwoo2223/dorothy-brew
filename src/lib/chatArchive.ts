// 대화 보관함: 앱 저장소(AsyncStorage)에는 최근 대화 약 300턴만 두고, 그보다 오래된 대화는 여기로 옮겨
// 휴대폰 안 파일(documentDirectory/chat-archive.json)에 영구히 보관한다. 한 칸에 너무 큰 값을 넣으면
// 안드로이드가 아예 못 읽게 되는(2MB) 문제를 막으면서도 옛 대화를 잃지 않게. 나중에 검색에 쓴다.
import * as FileSystem from 'expo-file-system/legacy';

import type { ChatTurn } from './types';

const NAME = 'chat-archive.json';

const dir = () => FileSystem.documentDirectory;
const pathOf = () => `${dir()}${NAME}`;

// 읽고-덧붙이고-쓰기를 한 줄로 세워 동시에 두 번 보관해도 서로 덮어쓰지 않게 한다.
let chain: Promise<unknown> = Promise.resolve();

function isTurn(x: unknown): x is ChatTurn {
  const t = x as ChatTurn;
  return !!t && typeof t === 'object' && typeof t.id === 'string' && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string';
}

async function readFile(): Promise<ChatTurn[]> {
  if (!dir()) return [];
  const path = pathOf();
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) return [];
  const text = await FileSystem.readAsStringAsync(path);
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter(isTurn) : [];
  } catch {
    // 깨진 보관함은 지우지 않고 옆으로 치워 둔다(손으로라도 되살릴 수 있게) — 그리고 새로 시작.
    await FileSystem.moveAsync({ from: path, to: `${dir()}chat-archive.corrupt-${Date.now()}.json` }).catch(() => {});
    return [];
  }
}

/** 보관된 옛 대화 전체(오래된 것 → 최신 순). 없거나 못 읽으면 빈 목록. */
export async function readChatArchive(): Promise<ChatTurn[]> {
  await chain.catch(() => {});
  try {
    return await readFile();
  } catch {
    return [];
  }
}

/**
 * 대화 턴들을 보관함 끝에 덧붙인다(같은 id는 한 번만). 임시 파일에 다 쓴 뒤 바꿔치기해서, 쓰는 도중에
 * 앱이 꺼져도 기존 보관함이 반쯤 쓰인 채로 깨지지 않는다. 실패하면 throw(호출한 쪽이 대화를 지우지 않게).
 */
export function archiveChatTurns(turns: ChatTurn[]): Promise<void> {
  const job = chain.catch(() => {}).then(async () => {
    if (!dir()) throw new Error('보관 폴더를 쓸 수 없어요.');
    const fresh = turns.filter(isTurn);
    if (!fresh.length) return;
    const cur = await readFile();
    const have = new Set(cur.map((t) => t.id));
    const add = fresh.filter((t) => !have.has(t.id));
    if (!add.length) return;
    const tmp = `${dir()}${NAME}.tmp`;
    await FileSystem.writeAsStringAsync(tmp, JSON.stringify([...cur, ...add]));
    // 안드로이드 rename은 기존 파일을 한 번에 바꿔치기한다(중간 상태 없음).
    await FileSystem.moveAsync({ from: tmp, to: pathOf() });
  });
  chain = job;
  return job;
}
