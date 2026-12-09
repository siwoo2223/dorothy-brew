// 답 속 출처 링크 [11월 20일 대화](turn:ID)를 눌렀을 때: 대화 화면이 그 말로 스크롤한다(불러온 대화에 있으면).
// 휴대폰 보관함으로 옮겨진 옛 대화면 그 대목을 창으로 보여 준다. 대화 화면은 늘 떠 있어(lazy:false)
// 자기 처리기를 여기 등록해 두고, 다른 화면(기억 화면의 출처 줄 등)은 openTurn으로 부른다.
import { router, type Href } from 'expo-router';
import { Alert } from 'react-native';

import { readChatArchive } from './chatArchive';
import { turnIdFromUrl, whenLabel } from './recall';
import { openSource } from './openSource';
import { parseAppLink, screenHref } from './screenLinks';
import { parseSrcLink } from './srcLink';
import type { ChatTurn } from './types';

type Handler = (id: string) => void;
let handler: Handler | null = null;

/** 대화 화면이 '그 말로 가기' 처리기를 등록한다. 해제 함수를 돌려준다. */
export function setCiteHandler(fn: Handler): () => void {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

/**
 * 링크가 출처 링크(turn:), 앱 화면 링크(dorothy:/미수금 등), 원본 링크(dorothy:/src — 챙김 줄의 메신저 방·메일·부재중)면
 * 처리하고 true. 아니면 false(보통 링크로 열면 됨).
 */
export function openCiteUrl(url: string): boolean {
  const src = parseSrcLink(url);
  if (src) {
    openSource(src).catch(() => {});
    return true;
  }
  if (/^dorothy(?:v2)?:\/{1,2}src\b/i.test(String(url ?? '').trim())) return true; // 깨진 원본 링크: 앱 자신을 다시 열지 않게 무시
  const app = parseAppLink(url);
  const href = app && screenHref(app);
  if (href) {
    router.navigate(href as Href);
    return true;
  }
  const id = turnIdFromUrl(url);
  if (!id) return false;
  if (handler) handler(id);
  else showTurnSnippet(id, []).catch(() => {});
  return true;
}

/** 지금 대화(live)나 보관함에서 그 턴을 찾는다. */
export async function findTurn(id: string, live: ChatTurn[]): Promise<ChatTurn | null> {
  const hit = (live ?? []).find((t) => t.id === id);
  if (hit) return hit;
  const archive = await readChatArchive();
  return archive.find((t) => t.id === id) ?? null;
}

/** 그 말을 창으로 보여 준다(대화 화면에서 스크롤할 수 없을 때). */
export async function showTurnSnippet(id: string, live: ChatTurn[]): Promise<void> {
  const t = await findTurn(id, live);
  if (!t) {
    Alert.alert('그 대화를 찾지 못했어요', '대화를 지웠거나 이 휴대폰에 없는 대화예요.');
    return;
  }
  const text = String(t.text ?? '').trim();
  Alert.alert(`${whenLabel(t.createdAt)} 대화`, `${t.role === 'user' ? '사장님' : '도로시'}: ${text.length > 700 ? `${text.slice(0, 700)}…` : text}`);
}

/**
 * 다른 화면에서 '그 대화 보기': 불러온 대화에 있으면 대화 화면으로 가서 그 말로 스크롤하고,
 * 보관함에만 있으면 지금 화면에 그 대목을 띄운다.
 */
export function openTurn(id: string, live: ChatTurn[], goChat: () => void): void {
  if (handler && (live ?? []).some((t) => t.id === id)) {
    goChat();
    const fn = handler;
    setTimeout(() => fn(id), 300);
    return;
  }
  showTurnSnippet(id, live).catch(() => {});
}
