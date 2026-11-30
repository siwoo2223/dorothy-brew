// '도로시가 한 일' 기록: 보낸 것·안 보낸 것(취소)·만든 것·지운 것·전화 앱 연 것 등을 이 폰에 최근 500건까지 적는다.
// 화면: src/app/activity.tsx. 드라이브 백업에도 들어간다(backup.ts). 비밀은 적기 전에 가린다(secretMask).
import AsyncStorage from '@react-native-async-storage/async-storage';

import { maskText } from './secretMask';

export const ACTIVITY_KEY = 'dorothy.activity';
export const ACTIVITY_MAX = 500;

export type ActivityKind = 'sent' | 'cancelled' | 'calendar' | 'task' | 'memory' | 'devRequest' | 'bg' | 'telegram' | 'call' | 'other';
export type ActivityEntry = { id: string; kind: ActivityKind; what: string; to?: string; turnId?: string; at: string };
export type ActivityFilter = 'all' | 'sent' | 'made' | 'bg';

/** 화면의 거르기: 보낸 것(보냄·취소·전화) / 만든 것·지운 것 / 백그라운드. */
export function filterOf(kind: ActivityKind): Exclude<ActivityFilter, 'all'> {
  if (kind === 'sent' || kind === 'cancelled' || kind === 'call' || kind === 'telegram') return 'sent';
  if (kind === 'bg') return 'bg';
  return 'made';
}

/** 도구 이름 → 기록 종류(기록하지 않는 도구는 null). */
export function kindForTool(tool: string): ActivityKind | null {
  if (/^(add_task|complete_task|update_task|delete_task|add_routine|delete_routine|add_followup|complete_followup|set_briefing_time|add_watch|pause_watch|delete_watch)$/.test(tool)) return 'task';
  if (/^(remember|update_memory|forget)$/.test(tool)) return 'memory';
  if (tool === 'calendar_create_event') return 'calendar';
  if (tool === 'call_phone' || tool === 'sms_draft' || tool === 'share_message') return 'call';
  if (/^(add_sailing|add_expense|create_file|generate_image|add_journal|sync_sailing_schedule|gmail_create_draft)$/.test(tool)) return 'other';
  return null;
}

/** 새 항목을 맨 앞에 넣고 max 건만 남긴다(순수). */
export function pushEntry(list: readonly ActivityEntry[], e: ActivityEntry, max = ACTIVITY_MAX): ActivityEntry[] {
  return [e, ...list.filter((x) => x && x.id !== e.id)].slice(0, max);
}

/** 마닐라 날짜(YYYY-MM-DD)별로 묶는다(최근 날짜 먼저, 같은 날은 최근 것 먼저). */
export function groupByManilaDay(list: readonly ActivityEntry[]): { day: string; items: ActivityEntry[] }[] {
  const byDay = new Map<string, ActivityEntry[]>();
  const sorted = [...list].filter((x) => x && !Number.isNaN(Date.parse(x.at))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  for (const e of sorted) {
    const day = new Date(Date.parse(e.at) + 8 * 3600_000).toISOString().slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  return [...byDay.entries()].map(([day, items]) => ({ day, items }));
}

/** 저장된 값을 안전하게 목록으로(깨진 줄은 버린다). */
export function parseActivity(raw: string | null): ActivityEntry[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is ActivityEntry => !!x && typeof x === 'object' && typeof (x as ActivityEntry).id === 'string' && typeof (x as ActivityEntry).what === 'string' && typeof (x as ActivityEntry).at === 'string');
  } catch {
    return [];
  }
}

export async function readActivity(): Promise<ActivityEntry[]> {
  return parseActivity(await AsyncStorage.getItem(ACTIVITY_KEY).catch(() => null));
}

// 여러 곳에서 동시에 적어도 서로 덮어쓰지 않게 한 줄로 세운다.
let chain: Promise<void> = Promise.resolve();

/** 한 건 적는다. 실패해도 조용히 넘어간다(기록 때문에 보내기·저장이 실패하면 안 됨). */
export function logActivity(e: Omit<ActivityEntry, 'id' | 'at'> & { at?: string }): Promise<void> {
  const entry: ActivityEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind: e.kind,
    what: maskText(String(e.what ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), { otp: true }),
    ...(e.to ? { to: String(e.to).slice(0, 120) } : {}),
    ...(e.turnId ? { turnId: e.turnId } : {}),
    at: e.at ?? new Date().toISOString(),
  };
  chain = chain
    .then(async () => {
      const list = await readActivity();
      await AsyncStorage.setItem(ACTIVITY_KEY, JSON.stringify(pushEntry(list, entry)));
    })
    .catch(() => {});
  return chain;
}

export async function clearActivity(): Promise<void> {
  await AsyncStorage.removeItem(ACTIVITY_KEY).catch(() => {});
}
