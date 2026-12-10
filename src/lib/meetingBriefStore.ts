/**
 * 약속 전 브리핑 알림 예약(앱을 앞으로 가져올 때·백그라운드 작업이 돌 때). Claude를 부르지 않는다 — 이 폰의 기록만.
 *
 * 1) 앞으로 36시간 구글 캘린더 일정을 받고(연결된 계정만), 2) 일정 글에 나온 사람마다 '전화 전에'와 같은 브리핑을 만들고,
 * 3) 할 말이 있는 일정만 N분 전 알림을 예약한다. 이미 같은 내용으로 예약돼 있으면 건드리지 않고, 일정이 지워지거나
 * 바뀌었으면 예전 알림을 취소한다. 알림을 누르면 /chat?meet=<id> → 대화 화면이 takeMeetingBrief로 자료를 꺼내 도로시에게 묻는다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { buildCallBrief } from './callBrief';
import { callTimeOf } from './callStore';
import * as company from './company';
import * as google from './google';
import { companyReceivables, type ReceivablesResult } from './homeSummary';
import * as inbox from './inbox';
import { DEFAULT_MEET_LEAD, meetingNotice, peopleInEvent, type MeetPlan } from './meetingBrief';
import { cancelReminder, scheduleReminder } from './notifications';
import * as recordings from './recordings';
import type { Followup, Task } from './types';

const PLANS_KEY = 'dorothy.meetingBriefs';
export const MEET_ON_KEY = 'dorothy.meetingBriefOn';
export const MEET_LEAD_KEY = 'dorothy.meetingBriefLead';
const HORIZON_MS = 36 * 3600_000;

type Stored = Record<string, MeetPlan & { notif?: string }>;

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** 설정: 켜짐(기본) · 몇 분 전(기본 15). */
export async function meetingBriefSettings(): Promise<{ on: boolean; lead: number }> {
  const [on, lead] = await Promise.all([readJson<boolean>(MEET_ON_KEY, true), readJson<number>(MEET_LEAD_KEY, DEFAULT_MEET_LEAD)]);
  return { on: on !== false, lead: typeof lead === 'number' && lead > 0 && lead <= 120 ? lead : DEFAULT_MEET_LEAD };
}

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

// 동시에 두 번 돌면(앱 복귀 + 백그라운드) 같은 알림을 두 번 예약할 수 있어 한 줄로 세운다.
let queue: Promise<number> = Promise.resolve(0);

/**
 * 알림을 다시 맞춘다. 돌려주는 값 = 예약돼 있는 브리핑 수. followups·tasks를 주면 그 값(앱 메모리)을, 없으면 저장소 값을 쓴다.
 */
export function armMeetingBriefs(mem?: { followups: readonly Followup[]; tasks: readonly Task[] }): Promise<number> {
  queue = queue.then(() => arm(mem)).catch(() => 0);
  return queue;
}

async function arm(mem?: { followups: readonly Followup[]; tasks: readonly Task[] }): Promise<number> {
  if (Platform.OS === 'web') return 0;
  const stored = await readJson<Stored>(PLANS_KEY, {});
  const { on, lead } = await meetingBriefSettings();
  const now = Date.now();

  let plans: MeetPlan[] = [];
  let calendarOk = false;
  if (on && (await google.connectedEmails().catch(() => [] as string[])).length) {
    const got = await within(google.listEventsDetailed(new Date(now), new Date(now + HORIZON_MS), 30), 8000, null);
    // 받아 오지 못했으면(일부 계정 실패 포함) 이미 예약해 둔 알림은 그대로 둔다 — 일정이 사라진 걸로 오해하지 않게.
    if (got && !got.failed.length) {
      calendarOk = true;
      const followups = mem?.followups ?? (await readJson<Followup[]>('dorothy.followups', []));
      const tasks = mem?.tasks ?? (await readJson<Task[]>('dorothy.tasks', []));
      const [sums, msgs, recv] = await Promise.all([
        within(recordings.getCallSummaries(), 3000, [] as recordings.CallSummary[]),
        within(inbox.getMessages(now - 14 * 86_400_000, 300), 3000, [] as inbox.InboxMessage[]),
        company.companyConfigured() ? within(companyReceivables(), 5000, { kind: 'error' } as ReceivablesResult) : Promise.resolve({ kind: 'error' } as ReceivablesResult),
      ]);
      const customers = recv.kind === 'ok' ? recv.data.customers : [];
      const open = followups.filter((f) => f && !f.done);
      const names = [...open.map((f) => f.who), ...open.map((f) => f.via?.to ?? ''), ...customers.flatMap((c) => [c.name, c.nameEn])].filter(Boolean);
      const summaries = sums.map((x) => ({ name: x.name, summary: x.summary, at: callTimeOf(x) }));
      for (const ev of got.events) {
        const people = peopleInEvent(ev, names);
        if (!people.length) continue;
        const briefs = people.map((who) => buildCallBrief({ who, number: '', followups, tasks, summaries, messages: msgs, customers, now }));
        const plan = meetingNotice(ev, briefs, now, lead);
        if (plan) plans.push(plan);
      }
    }
  }
  if (!on) plans = [];
  // 캘린더를 못 읽었으면 지난 것만 정리하고 나머지는 그대로.
  if (on && !calendarOk) {
    const keep: Stored = {};
    for (const [id, p] of Object.entries(stored)) if (p.at > now - 6 * 3600_000) keep[id] = p;
    await AsyncStorage.setItem(PLANS_KEY, JSON.stringify(keep)).catch(() => {});
    return Object.values(keep).filter((p) => p.at > now).length;
  }

  const next: Stored = {};
  const wanted = new Map(plans.map((p) => [p.id, p]));
  for (const [id, old] of Object.entries(stored)) {
    const p = wanted.get(id);
    if (p && p.hash === old.hash && old.notif) {
      next[id] = old; // 같은 내용으로 이미 예약됨
      wanted.delete(id);
    } else if (old.at > now) {
      await cancelReminder(old.notif); // 바뀌었거나 없어진 일정
    } else if (old.at > now - 6 * 3600_000) {
      next[id] = old; // 이미 울린 알림: 누르면 자료를 꺼낼 수 있게 잠시 남겨 둔다
    }
  }
  for (const p of wanted.values()) {
    const notif = await scheduleReminder(p.title, p.body, new Date(p.at), { channel: 'todo', url: `/chat?meet=${encodeURIComponent(p.id)}` }).catch(() => undefined);
    next[p.id] = { ...p, notif };
  }
  await AsyncStorage.setItem(PLANS_KEY, JSON.stringify(next)).catch(() => {});
  return Object.values(next).filter((p) => p.at > now && p.notif).length;
}

/** 알림을 누른 뒤 대화 화면이 부른다: 그 일정의 브리핑 자료(없으면 null). */
export async function takeMeetingBrief(id: string): Promise<Pick<MeetPlan, 'ask' | 'extra'> | null> {
  const stored = await readJson<Stored>(PLANS_KEY, {});
  const p = stored[id];
  return p ? { ask: p.ask, extra: p.extra } : null;
}

/** 설정에서 끄면 예약해 둔 알림을 모두 취소한다(켜면 다음 arm에서 다시 예약). */
export async function setMeetingBriefSettings(next: { on?: boolean; lead?: number }): Promise<void> {
  if (next.on !== undefined) await AsyncStorage.setItem(MEET_ON_KEY, JSON.stringify(next.on)).catch(() => {});
  if (next.lead !== undefined) await AsyncStorage.setItem(MEET_LEAD_KEY, JSON.stringify(next.lead)).catch(() => {});
  await armMeetingBriefs();
}
