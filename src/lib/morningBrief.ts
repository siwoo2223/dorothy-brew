// 아침 브리핑을 알림 전에 미리 만들어 두기 + 항목별 평가(👍 / 그만) 보관.
// 백그라운드 작업(화면 없이)에서도 돌아서, 여기서 바로 부르는 건 가벼운 것만(AsyncStorage·SecureStore·순수 함수).
// 무거운 모듈(assistant·company·notifications)은 일할 때 안에서 불러온다.
//
// 저장 칸(앱 상태 store가 쓰지 않는 이 모듈만의 칸):
//  - 'dorothy.briefCache'    {day(마닐라 날짜), text, items[], builtAt, by} — 오늘 만든 브리핑 하나.
//  - 'dorothy.briefFeedback' BriefFeedback[] — 사장님이 항목에 남긴 평가(최근 40개). 브리핑·챙김 프롬프트에 들어간다.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { applyVote, briefItems, feedbackNote, isPrebuildWindow, notifyBody, withScheduleChanges, type BriefFeedback, type BriefItem, type BriefVote } from './briefItems';
import { logError } from './errorLog';
import { manilaDayKey } from './manilaTime';
import type { AppState } from './store';

export const BRIEF_CACHE_KEY = 'dorothy.briefCache';
export const BRIEF_FEEDBACK_KEY = 'dorothy.briefFeedback';
/** 오늘 미리 만들기를 몇 번 해 봤는지 'YYYY-MM-DD:n'(실패해도 하루 2번까지만 — 비용). */
const TRY_KEY = 'dorothy.briefPrebuildTry';
const HOUR_KEY = 'dorothy.briefingHour';
const API_KEY = 'dorothy.anthropicApiKey';

export type BriefCache = { day: string; text: string; items: BriefItem[]; builtAt: string; by: 'bg' | 'app' };

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** 저장된 브리핑(날짜 상관없이). 모양이 이상하면 null. */
export async function getBriefCache(): Promise<BriefCache | null> {
  const c = await readJson<Partial<BriefCache> | null>(BRIEF_CACHE_KEY, null);
  if (!c || typeof c !== 'object' || typeof c.day !== 'string' || typeof c.text !== 'string' || !c.text.trim()) return null;
  return {
    day: c.day,
    text: c.text,
    // 예전에 저장된 항목이 깨졌어도 글에서 다시 뽑는다.
    items: Array.isArray(c.items) && c.items.every((i) => i && typeof i.id === 'string' && typeof i.text === 'string') ? c.items : briefItems(c.text),
    builtAt: typeof c.builtAt === 'string' ? c.builtAt : '',
    by: c.by === 'bg' ? 'bg' : 'app',
  };
}

/** 오늘(마닐라 날짜) 만든 브리핑이 있으면 그것. */
export async function todaysBrief(now = new Date()): Promise<BriefCache | null> {
  const c = await getBriefCache();
  return c && c.day === manilaDayKey(now) ? c : null;
}

async function saveCache(raw: string, by: BriefCache['by'], now = new Date()): Promise<BriefCache> {
  // 도로시가 회사 서버에서 본 최근 24시간 배 일정 변경을 끝에 붙인다(모델이 쓴 글이 아니라 저장된 줄 그대로).
  let text = raw;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sched: typeof import('./scheduleChanges') = require('./scheduleChanges');
    text = withScheduleChanges(raw, await sched.recentChangeLines(now.getTime()));
  } catch {
    text = raw;
  }
  const cache: BriefCache = { day: manilaDayKey(now), text, items: briefItems(text), builtAt: now.toISOString(), by };
  await AsyncStorage.setItem(BRIEF_CACHE_KEY, JSON.stringify(cache)).catch((e) => logError('brief.cache', e));
  return cache;
}

export async function getBriefFeedback(): Promise<BriefFeedback[]> {
  const v = await readJson<unknown>(BRIEF_FEEDBACK_KEY, []);
  return Array.isArray(v) ? v.filter((f): f is BriefFeedback => !!f && typeof f === 'object' && typeof f.id === 'string' && (f.vote === 'up' || f.vote === 'stop')) : [];
}

/** 항목 하나에 👍 / 그만을 남긴다(vote=null이면 취소). 새 목록을 돌려준다. */
export async function voteBriefItem(item: Pick<BriefItem, 'id' | 'text' | 'section'>, vote: BriefVote | null): Promise<BriefFeedback[]> {
  const next = applyVote(await getBriefFeedback(), item, vote, new Date().toISOString());
  await AsyncStorage.setItem(BRIEF_FEEDBACK_KEY, JSON.stringify(next));
  return next;
}

/** 브리핑('brief')·챙김 알림('alert') 프롬프트에 넣을 평가 메모. 없으면 ''. 절대 throw하지 않는다. */
export async function briefFeedbackNote(purpose: 'brief' | 'alert'): Promise<string> {
  try {
    return feedbackNote(await getBriefFeedback(), purpose);
  } catch {
    return '';
  }
}

/**
 * 화면에서 지금 만든다(도로시 정리 받기 / 알림을 눌렀는데 미리 만든 게 없을 때). 잘 만들어졌으면 오늘 것으로
 * 저장하고, 오늘 알림이 아직 안 울렸으면 알림 글도 그 항목으로 바꾼다. 오류는 그대로 던진다(화면이 안내).
 */
export async function buildAndCache(state: AppState): Promise<{ text: string; cache: BriefCache | null }> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const assistant: typeof import('./assistant') = require('./assistant');
  const text = await assistant.briefing(state);
  if (!text.trim() || assistant.isBriefFailure(text)) return { text, cache: null };
  const cache = await saveCache(text, 'app');
  keepBriefingArmed().catch((e) => logError('brief.arm', e));
  return { text: cache.text, cache };
}

/** 백그라운드에서 브리핑에 쓸 상태를 저장소에서 직접 읽는다(React store 없이). 못 읽은 칸은 빈 값. */
async function loadBriefState(): Promise<AppState> {
  const keys = [
    'dorothy.model', 'dorothy.workspaceId', 'dorothy.profile', 'dorothy.tasks', 'dorothy.followups', 'dorothy.memories',
    'dorothy.routines', 'dorothy.journal', 'dorothy.chatSummary', 'dorothy.styleProfile', 'dorothy.pricing', 'dorothy.sailings',
    'dorothy.todoCandidates',
  ];
  const raw = new Map<string, string | null>(await AsyncStorage.multiGet(keys).catch(() => keys.map((k) => [k, null] as [string, string | null])));
  const val = <T,>(k: string, fallback: T): T => {
    try {
      const r = raw.get(k);
      return r ? (JSON.parse(r) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  const list = (k: string) => {
    const v = val<unknown>(k, []);
    return Array.isArray(v) ? v.filter((x) => x != null) : [];
  };
  const obj = <T extends object>(k: string): T | undefined => {
    const v = val<unknown>(k, undefined);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as T) : undefined;
  };
  const apiKey = Platform.OS === 'web' ? '' : ((await SecureStore.getItemAsync(API_KEY).catch(() => null)) ?? '');
  const profile = obj<{ name?: string; about?: string }>('dorothy.profile') ?? {};
  const chatSummary = val<unknown>('dorothy.chatSummary', '');
  return {
    apiKey,
    model: val<string>('dorothy.model', 'haiku'),
    workspaceId: String(val<unknown>('dorothy.workspaceId', '') ?? ''),
    profile: { name: String(profile.name ?? ''), about: String(profile.about ?? '') },
    tasks: list('dorothy.tasks'),
    followups: list('dorothy.followups'),
    memories: list('dorothy.memories'),
    routines: list('dorothy.routines'),
    journal: list('dorothy.journal'),
    sailings: list('dorothy.sailings'),
    todoCandidates: list('dorothy.todoCandidates'),
    chatSummary: typeof chatSummary === 'string' ? chatSummary : '',
    styleProfile: obj('dorothy.styleProfile') ?? { guide: '', mirror: true, learnedAt: '' },
    pricing: obj('dorothy.pricing'),
    chat: [],
  } as unknown as AppState;
}

/** 저장된 브리핑 시각(꺼져 있거나 못 읽으면 null). */
async function storedBriefHour(): Promise<number | null> {
  const raw = await AsyncStorage.getItem(HOUR_KEY);
  if (raw == null || raw === '') return null;
  const h = Number(raw);
  return Number.isFinite(h) && h >= 0 && h < 24 ? h : null;
}

/**
 * 백그라운드: 오늘 알림 한 시간 전부터 알림 직전 사이에, 오늘 브리핑이 아직 없으면 읽기 전용으로 만들어
 * 저장하고 오늘 알림 글을 실제 항목(2~3개)으로 바꾼다. Claude 두뇌일 때만(폰·내 서버 두뇌는 화면 없이 안 돌림).
 * 위치는 읽지 않는다(필요할 때만 — 날씨는 기억 속 주소로).
 */
export async function prebuildIfDue(now = new Date()): Promise<void> {
  const h = await storedBriefHour();
  if (h == null || !isPrebuildWindow(now, h)) return;
  if (await todaysBrief(now)) return;
  const day = manilaDayKey(now);
  const tried = (await AsyncStorage.getItem(TRY_KEY).catch(() => null)) ?? '';
  const n = tried.startsWith(`${day}:`) ? Number(tried.slice(day.length + 1)) || 0 : 0;
  if (n >= 2) return;
  const state = await loadBriefState();
  if (!state.apiKey || state.model === 'local' || state.model === 'server') return;
  await AsyncStorage.setItem(TRY_KEY, `${day}:${n + 1}`).catch(() => {});
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const company: typeof import('./company') = require('./company');
  // 화면 없이 깨어났을 땐 회사 서버 설정이 아직 안 올라와 있다.
  await company.loadCompanyConfig().catch(() => false);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const assistant: typeof import('./assistant') = require('./assistant');
  const text = await assistant.briefing(state, { background: true });
  if (!text.trim() || assistant.isBriefFailure(text)) return;
  // 그 사이 화면에서 만들었으면 그걸 둔다(더 최신).
  if (await todaysBrief(new Date())) return;
  await saveCache(text, 'bg', new Date());
  await keepBriefingArmed();
}

/**
 * 브리핑 알림 예약을 2주치로 유지한다(앱을 열 때·백그라운드마다). 오늘 브리핑이 있으면 아직 안 울린 오늘 알림 글을
 * 그 항목으로 바꾼다. 꺼져 있으면 아무것도 안 한다(끄기는 설정·도구가 직접 지운다).
 */
export async function keepBriefingArmed(): Promise<void> {
  if (Platform.OS === 'web') return;
  const h = await storedBriefHour();
  if (h == null) return;
  const today = await todaysBrief();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const notifications: typeof import('./notifications') = require('./notifications');
  await notifications.armDailyBriefing(h, { todayBody: today ? notifyBody(today.items) : '' });
}
