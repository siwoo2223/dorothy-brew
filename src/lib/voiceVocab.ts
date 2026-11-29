// 받아쓰기 개인 단어장: 사장님이 받아쓴 글을 고쳐서 보낸 단어를 기억해, 다음부터 인식기(폰)와
// 회사 Gemini 다듬기에 "이 단어가 나올 수 있어요"라고 미리 알려 준다(예: 차량 → 출항).
// 같은 고침이 두 번 나와야 배운다: 한 번은 문장을 일부러 바꾼 것일 수도 있어서.
// 모두 이 폰(AsyncStorage)에만 저장된다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { VOICE_VOCAB } from './company';
import type { Followup, TodoCandidate } from './types';
import { correctionPairs } from './voiceGuard';

const KEY = 'dorothy.voiceVocab';
/** 인식기에 넘기는 전체 단어 수 상한(배운 단어 + 이름 + 회사 용어). */
export const VOCAB_CAP = 100;
/** 그중 배운 단어 몫. */
const LEARNED_CAP = 30;
/** 몇 번 같은 고침이 나와야 배우는지. */
const MIN_SEEN = 2;
/** 저장해 두는 고침 기록 수(배우기 전 1회짜리 포함). */
const MAX_PAIRS = 200;

export type VocabPair = { from: string; to: string; n: number; at: string };

let pairs: VocabPair[] = [];
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();

function notify() {
  subs.forEach((fn) => {
    try { fn(); } catch { /* noop */ }
  });
}

/** 단어장이 바뀔 때(배움·삭제) 알림을 받는다. 반환값을 호출하면 해제. */
export function subscribeVoiceVocab(fn: () => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

function sanitize(raw: unknown): VocabPair[] {
  if (!raw || typeof raw !== 'object') return [];
  const list = Array.isArray((raw as { pairs?: unknown }).pairs) ? (raw as { pairs: unknown[] }).pairs : [];
  return list
    .filter((p): p is VocabPair => !!p && typeof (p as VocabPair).from === 'string' && typeof (p as VocabPair).to === 'string')
    .map((p) => ({ from: p.from, to: p.to, n: Number(p.n) > 0 ? Math.floor(Number(p.n)) : 1, at: typeof p.at === 'string' ? p.at : '' }));
}

/** 저장된 단어장을 한 번 읽어 둔다(여러 번 불러도 한 번만 읽음). */
export function loadVoiceVocab(): Promise<void> {
  if (!loading) {
    loading = AsyncStorage.getItem(KEY)
      .then((raw) => {
        pairs = raw ? sanitize(JSON.parse(raw)) : [];
      })
      .catch(() => {
        pairs = [];
      })
      .then(() => notify());
  }
  return loading;
}

async function save() {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify({ v: 1, pairs }));
  } catch {
    // 저장 실패는 조용히: 다음 고침 때 다시 저장된다.
  }
}

const keyOf = (s: string) => s.toLowerCase().replace(/\s+/g, '');

/** 두 번 이상 고친 단어(많이·최근 고친 순). */
export function learnedWords(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  [...pairs]
    .filter((p) => p.n >= MIN_SEEN)
    .sort((a, b) => b.n - a.n || (b.at > a.at ? 1 : b.at < a.at ? -1 : 0))
    .forEach((p) => {
      const k = keyOf(p.to);
      if (seen.has(k)) return;
      seen.add(k);
      out.push(p.to);
    });
  return out.slice(0, LEARNED_CAP);
}

/**
 * 받아쓰기로 입력칸에 들어간 글(phone)과 실제로 보낸 글(sent)을 비교해 고친 단어를 센다.
 * 이번에 처음으로 '배운'(두 번째 고침) 단어를 돌려준다.
 */
export async function recordCorrections(phone: string, sent: string): Promise<string[]> {
  const found = correctionPairs(phone, sent);
  if (!found.length) return [];
  await loadVoiceVocab();
  const before = new Set(learnedWords().map(keyOf));
  const now = new Date().toISOString();
  for (const c of found) {
    const hit = pairs.find((p) => keyOf(p.from) === keyOf(c.from) && keyOf(p.to) === keyOf(c.to));
    if (hit) { hit.n += 1; hit.at = now; hit.to = c.to; }
    else pairs.push({ from: c.from, to: c.to, n: 1, at: now });
  }
  if (pairs.length > MAX_PAIRS) {
    pairs = [...pairs].sort((a, b) => b.n - a.n || (b.at > a.at ? 1 : b.at < a.at ? -1 : 0)).slice(0, MAX_PAIRS);
  }
  await save();
  notify();
  return learnedWords().filter((w) => !before.has(keyOf(w)));
}

/** 백업에서 되살린 단어장을 합친다(같은 고침은 더 큰 횟수·더 최근 시각으로). 새로 생긴 고침 수를 돌려준다. */
export async function mergeVoiceVocab(raw: unknown): Promise<number> {
  await loadVoiceVocab();
  let added = 0;
  let changed = false;
  for (const p of sanitize(raw)) {
    const hit = pairs.find((x) => keyOf(x.from) === keyOf(p.from) && keyOf(x.to) === keyOf(p.to));
    if (hit) {
      if (p.n > hit.n) { hit.n = p.n; changed = true; }
      if (p.at > hit.at) { hit.at = p.at; changed = true; }
    } else {
      pairs.push(p);
      added++;
      changed = true;
    }
  }
  if (!changed) return 0;
  if (pairs.length > MAX_PAIRS) {
    pairs = [...pairs].sort((a, b) => b.n - a.n || (b.at > a.at ? 1 : b.at < a.at ? -1 : 0)).slice(0, MAX_PAIRS);
  }
  await save();
  notify();
  return added;
}

/** 배운 단어를 지운다(그 단어로 고친 기록 전부). */
export async function forgetVoiceWord(word: string): Promise<void> {
  await loadVoiceVocab();
  const k = keyOf(word);
  pairs = pairs.filter((p) => keyOf(p.to) !== k);
  await save();
  notify();
}

/** 회신 대기·할 일 후보에 나온 사람·방 이름(최근 것부터). 전화번호·긴 방 이름은 뺀다. */
export function peopleNames(followups?: Followup[], candidates?: TodoCandidate[], limit = 40): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const name = (raw ?? '').replace(/\(.*?\)/g, '').trim();
    if (!name || name.length < 2 || name.length > 15 || /\d{3,}/.test(name)) return;
    const k = keyOf(name);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(name);
  };
  const recent = <T extends { createdAt?: string }>(list?: T[]) =>
    [...(Array.isArray(list) ? list : [])].sort((a, b) => ((b.createdAt ?? '') > (a.createdAt ?? '') ? 1 : -1));
  recent(followups).forEach((f) => add(f?.who));
  recent(candidates).forEach((c) => { add(c?.who); add(c?.room); });
  return out.slice(0, limit);
}

/**
 * 인식기·Gemini에 미리 알려 줄 단어 목록(최대 100개): 배운 단어 → 사장님 이름 → 도로시 →
 * 회사 용어(VOICE_VOCAB) → 거래처·사람 이름 순.
 */
export function buildVoiceVocab(input: { name?: string; people?: string[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const w = (raw ?? '').trim();
    if (!w || w.length > 30) return;
    const k = keyOf(w);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(w);
  };
  learnedWords().forEach(add);
  add(input.name);
  add('도로시');
  VOICE_VOCAB.split(',').forEach(add);
  (input.people ?? []).forEach(add);
  return out.slice(0, VOCAB_CAP);
}
