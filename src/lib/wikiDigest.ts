// 하루 한 번 위키 정리: 어제(마닐라) 사장님이 대화에서 말한 것 중 Leo-Brain 위키에 남길 만한 것을 골라,
// 아침에 '🧠 어제 대화에서 위키에 넣을 것' 글 하나와 [저장] 카드(최대 5장)로 올린다. 카드를 눌러야만 써진다.
// 폰에서만 돈다(컴퓨터와 둘 다 돌면 같은 제안이 두 번 뜬다).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import * as brain from './brain';
import { noteTarget, type NoteSave } from './brainText';
import type { ChatDraft, ChatTurn, Memory } from './types';

const DAY_KEY = 'dorothy.wikiDigest.day';
const MAX_CARDS = 5;

export type DigestDeps = {
  chat: ChatTurn[];
  memories: Memory[];
  /** 짧은 Haiku 호출(실패·로컬 두뇌면 ''). */
  ask: (system: string, user: string, maxTokens: number) => Promise<string>;
  /** 입력 → 저장 내용(assistant.noteFromInput). */
  build: (input: Record<string, unknown>) => { note: NoteSave; text: string } | string;
  post: (turn: Omit<ChatTurn, 'id' | 'createdAt'>) => void;
};

const manilaDay = (iso: string | number | Date) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

/** 어제 마닐라 날짜(YYYY-MM-DD). */
export function yesterday(now = new Date()): string {
  return manilaDay(now.getTime() - 24 * 3600 * 1000);
}

/** 그날 사장님이 한 말(도로시 답은 짧게 맥락만)과 그날 생긴 기억. 너무 적으면 ''. */
export function digestMaterial(chat: ChatTurn[], memories: Memory[], day: string): string {
  const turns = chat.filter((t) => t && typeof t.text === 'string' && manilaDay(t.createdAt) === day);
  const mine = turns.filter((t) => t.role === 'user' && t.text.trim().length >= 6);
  const mems = memories.filter((m) => m && manilaDay(m.createdAt) === day);
  if (mine.length < 3 && !mems.length) return '';
  const lines: string[] = [];
  for (const t of turns.slice(-80)) {
    const text = t.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    lines.push(t.role === 'user' ? `사장님: ${text.slice(0, 400)}` : `도로시: ${text.slice(0, 160)}`);
  }
  if (mems.length) lines.push('', '그날 새로 기억한 것:', ...mems.map((m) => `- [${m.category}] ${m.content}`));
  return lines.join('\n').slice(0, 14000);
}

const SYSTEM = `너는 사장님(Leo, KF LOGISTICS 대표) 업무 위키 Leo-Brain의 정리 담당이다. 하루치 대화를 보고, 위키에 오래 남길 사실만 골라 JSON 배열로 제안한다.
규칙:
- "사장님:" 줄에서 사장님이 직접 말한 사실만 쓴다. "도로시:" 줄의 내용(도로시가 찾거나 짐작한 것)은 근거로 쓰지 않는다. 숫자·이름을 지어내지 않는다.
- 남길 것: 거래처·사람(누가 누구, 담당, 지역, 관계), 단가·운임·조건, 운송·통관 절차, 회사 운영 규칙, 사장님의 일하는 방식·취향·목표. 남기지 않을 것: 잡담, 한 번 쓰고 끝날 일, 오늘 할 일, 계좌번호·비밀번호·주민번호.
- 위키 페이지 목록에 이미 있는 페이지면 {"op":"append","path":"그 경로","heading":null 또는 "## 제목 이름","text":"- YYYY-MM-DD 내용 (사장님)"}.
- 없으면 {"op":"create","folder":"사람|거래처|단가|운송|통관|프로젝트 중 목록에 있는 폴더","title":"페이지-이름","index_section":"목차 제목(사람·거래처·단가·운송·통관 등)","text":"짧은 마크다운 목록 + 끝에 - 출처: 사장님 대화 YYYY-MM-DD"}.
- 사장님 본인에 관한 것은 Leo-프로필 페이지에 append.
- 각 항목에 "reason":"왜 남기는지 한 줄"을 붙인다. 최대 5개. 남길 게 없으면 [].
- JSON 배열만 출력한다(설명·코드블록 없이).`;

/** 모델 답에서 JSON 배열만 꺼낸다(실패하면 []). */
export function parseProposals(raw: string): Record<string, unknown>[] {
  const m = /\[[\s\S]*\]/.exec(raw ?? '');
  if (!m) return [];
  try {
    const arr = JSON.parse(m[0]) as unknown;
    return Array.isArray(arr) ? (arr.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : [];
  } catch {
    return [];
  }
}

/**
 * 하루 한 번(마닐라 7시~22시, 폰에서만): 어제 대화로 위키 정리 제안을 올린다. 올릴 게 없어도 그날은 다시 안 돈다.
 * 위키가 꺼져 있으면 아무것도 안 하고 다음에 다시 본다.
 */
export async function wikiDigestIfDue(deps: DigestDeps, now = new Date()): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const hour = Number(now.toLocaleString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', hour12: false }));
  if (hour < 7 || hour >= 22) return false;
  const today = manilaDay(now);
  if ((await AsyncStorage.getItem(DAY_KEY).catch(() => null)) === today) return false;
  if (!(await brain.brainAvailable())) return false;
  const day = yesterday(now);
  const material = digestMaterial(deps.chat, deps.memories, day);
  if (!material) {
    await AsyncStorage.setItem(DAY_KEY, today).catch(() => {});
    return false;
  }
  const pages = await brain.searchBrain('').catch(() => '');
  const raw = await deps.ask(SYSTEM, `날짜: ${day}\n\n위키 페이지 목록:\n${pages.slice(0, 6000)}\n\n그날 대화:\n${material}`, 1800);
  await AsyncStorage.setItem(DAY_KEY, today).catch(() => {});
  const drafts: ChatDraft[] = [];
  const reasons: string[] = [];
  for (const p of parseProposals(raw)) {
    if (drafts.length >= MAX_CARDS) break;
    if (p.op !== 'create' && p.op !== 'append') continue; // 자동 제안은 '고치기(replace)'는 안 한다
    const built = deps.build({ ...p, find: null, resolves: null });
    if (typeof built === 'string') continue;
    const id = `wd-${today}-${drafts.length}`;
    drafts.push({ id, kind: 'brainNote', text: built.text, note: built.note });
    reasons.push(`• ${String(p.reason ?? '').trim() || noteTarget(built.note).split('\n')[0]}`);
  }
  if (!drafts.length) return false;
  deps.post({
    role: 'assistant',
    text: `🧠 어제(${day}) 대화에서 위키에 넣을 만한 것 ${drafts.length}개를 골랐어요\n${reasons.join('\n')}\n\n아래 카드에서 [저장]을 누른 것만 위키에 들어가요. 틀린 건 [고치기], 필요 없으면 [취소].`,
    drafts,
  });
  return true;
}
