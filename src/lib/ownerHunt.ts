/**
 * 자동 주인 찾기 (2026-12-13 사장님 요청: "카톡에서 한국지사가, 또는 kf물류가 문의를 하면 내 카톡
 * 내용에서 바로바로 찾을수 있게").
 *
 * - 휴대폰(안드로이드)은 지켜보는 방에 주인을 묻는 글이 오면 바로 알림을 띄운다(OwnerHuntAlert.kt).
 * - 앱이 열리거나(알림을 누르면) 백그라운드 작업이 돌 때, 아직 안 본 그런 글마다 사장님 카톡 기록
 *   (최근 120일)과 회사 신원미상 목록에서 후보를 찾아 도로시 대화에 올리고, 지사 방에 보낼 답장 초안을
 *   붙인다. 답장은 사장님이 [보내기]를 눌러야 나간다. 고객 방에는 아무것도 보내지 않는다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import * as inbox from './inbox';
import { maskText } from './secretMask';
import {
  DEFAULT_HUNT_ROOMS,
  isOwnerQuestion,
  isWatchedRoom,
  ownerReplyDraft,
  ownerReport,
  questionTokens,
  rankOwners,
  type HuntTokens,
  type OwnerCandidate,
} from './ownerHuntText';
import { bumpAutoWork } from './teamLog';
import { itemTokens, type ChatLine, type UnidItem } from './unidentifiedText';
import type { ChatDraft } from './types';

const ON_KEY = 'dorothy.ownerHunt.on';
const ROOMS_KEY = 'dorothy.ownerHunt.rooms';
const SINCE_KEY = 'dorothy.ownerHunt.since';
const DONE_KEY = 'dorothy.ownerHunt.done';
const DAY = 86_400_000;

type NativeHunt = { setOwnerHunt?(on: boolean, rooms: string[]): void };
const native = Platform.OS === 'android' ? requireOptionalNativeModule<NativeHunt>('DorothyInbox') : null;

export async function ownerHuntSettings(): Promise<{ on: boolean; rooms: string[] }> {
  const [on, rooms] = await Promise.all([AsyncStorage.getItem(ON_KEY).catch(() => null), AsyncStorage.getItem(ROOMS_KEY).catch(() => null)]);
  let list: string[] = DEFAULT_HUNT_ROOMS;
  try {
    const parsed = rooms ? (JSON.parse(rooms) as unknown) : null;
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string') && parsed.length) list = parsed as string[];
  } catch {
    // 기본값
  }
  return { on: on !== 'false', rooms: list };
}

/** 휴대폰 실시간 알림 쪽에 지금 설정을 알려 준다(새 빌드에서만 있음). */
export async function syncOwnerHuntNative(): Promise<void> {
  const s = await ownerHuntSettings();
  try {
    native?.setOwnerHunt?.(s.on, s.rooms);
  } catch {
    // 예전 빌드
  }
}

export async function setOwnerHunt(p: { on?: boolean | null; rooms?: string[] | null }): Promise<string> {
  if (typeof p.on === 'boolean') await AsyncStorage.setItem(ON_KEY, p.on ? 'true' : 'false');
  if (Array.isArray(p.rooms)) {
    const clean = [...new Set(p.rooms.map((r) => String(r).trim()).filter((r) => r.length >= 2))].slice(0, 12);
    if (clean.length) await AsyncStorage.setItem(ROOMS_KEY, JSON.stringify(clean));
  }
  await syncOwnerHuntNative();
  const s = await ownerHuntSettings();
  return `자동 주인 찾기: ${s.on ? '켜짐' : '꺼짐'} · 지켜보는 방: ${s.rooms.join(', ')}`;
}

function toLine(m: inbox.InboxMessage): ChatLine {
  return {
    time: m.time,
    app: m.app,
    room: (m.conversation || m.sender || '').trim(),
    sender: m.sender,
    text: maskText(String(m.text ?? ''), { otp: Date.now() - m.time < 30 * 60_000 }),
  };
}

/** 낱말·숫자마다 카톡 기록(가져온 옛 기록 포함)을 찾아 모은다. */
async function searchHistory(tokens: HuntTokens, days: number): Promise<ChatLine[]> {
  const since = Date.now() - days * DAY;
  const keys = [...tokens.numbers, ...tokens.words].slice(0, 10);
  const seen = new Set<string>();
  const out: ChatLine[] = [];
  for (const k of keys) {
    const found = await inbox.collectMessages({ keyword: k, sinceMs: since, limit: 300 }).catch(() => []);
    for (const m of found) {
      const key = `${m.time}|${m.conversation}|${m.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(toLine(m));
    }
  }
  return out;
}

/** 회사 신원미상 화물 중 질문 낱말과 품목이 겹치는 것(회사 연결이 없으면 빈 목록). */
async function relatedUnidentified(tokens: HuntTokens): Promise<string[]> {
  if (!tokens.words.length) return [];
  let items: UnidItem[] = [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const u: typeof import('./unidentified') = require('./unidentified');
    items = await u.fetchUnidentified(60);
  } catch {
    return [];
  }
  return items
    .filter((it) => itemTokens(it.content ?? '').some((t) => tokens.words.some((w) => t.includes(w) || w.includes(t))))
    .slice(0, 5)
    .map((it) => `[화물 ${it.item_id}] ${it.voyage} · ${it.received_date || '?'} 입고 · ${it.content || ''}${it.qty ? ` ${it.qty}박스` : ''}`);
}

export type HuntResult = { text: string; cands: OwnerCandidate[]; draft: string | null };

/** 질문 글 하나로 주인 후보 찾기(도구·자동 공용). */
export async function findOwner(q: { room: string; text: string; time?: number }, days = 120): Promise<HuntResult> {
  const s = await ownerHuntSettings();
  const tokens = questionTokens(q.text);
  const lines = tokens.words.length || tokens.numbers.length ? await searchHistory(tokens, days) : [];
  const cands = rankOwners(tokens, lines, [...s.rooms, q.room]);
  const unid = await relatedUnidentified(tokens);
  return { text: ownerReport(q, tokens, cands, unid), cands, draft: ownerReplyDraft(cands) };
}

type Post = (turn: { role: 'assistant'; text: string; drafts?: ChatDraft[] }) => void | Promise<void>;

/**
 * 지켜보는 방에 새로 온 주인 문의를 찾아 하나씩 결과를 올린다(한 번에 최대 3건).
 * 처음 켤 때는 최근 6시간만 본다. 같은 글은 두 번 올리지 않는다.
 */
export async function ownerHuntIfDue(post: Post, now = Date.now()): Promise<number> {
  const s = await ownerHuntSettings();
  if (!s.on) return 0;
  const since = Number(await AsyncStorage.getItem(SINCE_KEY).catch(() => null)) || now - 6 * 3600_000;
  let done: string[] = [];
  try {
    done = JSON.parse((await AsyncStorage.getItem(DONE_KEY).catch(() => null)) || '[]') as string[];
  } catch {
    done = [];
  }
  const msgs = await inbox.collectMessages({ sinceMs: since, limit: 2000 }).catch(() => []);
  const asks = msgs
    .map(toLine)
    .filter((l) => isWatchedRoom(l.room, s.rooms) && isOwnerQuestion(l.text))
    .filter((l) => !done.includes(`${l.time}|${l.room}`))
    .slice(-3);
  let posted = 0;
  for (const a of asks) {
    const r = await findOwner({ room: a.room, text: a.text, time: a.time });
    const drafts: ChatDraft[] = r.draft
      ? [{ id: `own-${a.time}`, kind: 'kakao', room: a.room, text: r.draft, app: a.app, who: a.room, cat: 'reply', quote: a.text.slice(0, 200) }]
      : [];
    await post({ role: 'assistant', text: `${r.text}${r.draft ? '\n\n지사 방에 보낼 답장 초안을 붙였어요. 확인하고 [보내기]를 눌러야 나가요.' : ''}`, drafts });
    done.push(`${a.time}|${a.room}`);
    posted += 1;
  }
  await AsyncStorage.setItem(DONE_KEY, JSON.stringify(done.slice(-100))).catch(() => {});
  await bumpAutoWork('ownerHunt', posted, AsyncStorage, now);
  await AsyncStorage.setItem(SINCE_KEY, String(Math.max(since, ...msgs.map((m) => m.time), now - 6 * 3600_000))).catch(() => {});
  return posted;
}
