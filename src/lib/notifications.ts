import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { splitHour } from './briefItems';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Notification channels by kind, so the owner can mute or quiet one kind in Android settings without
 * losing the others. A channel's importance can't change once it exists, so these are new ids; the
 * old single 'reminders' channel stays for notifications that were already scheduled on it.
 */
export const CHANNELS = {
  /** Customers and urgent things (e.g. the background check's alerts). */
  urgent: 'dorothy-urgent',
  /** Task / deadline / sailing reminders. */
  todo: 'dorothy-todo',
  /** Morning briefing, evening digest, weekly report. */
  daily: 'dorothy-daily',
  /** Quiet ones: "last year today", things Dorothy learned. */
  memory: 'dorothy-memory',
} as const;
export type ChannelKind = keyof typeof CHANNELS;

/** Put in front of notification text an AI wrote (a summary, not the original message). */
export const AI_LABEL = 'AI 요약 · ';

/** Notification category whose buttons are 완료 / 1시간 뒤 (handled in NotificationRouter). */
export const TASK_CATEGORY = 'dorothyTask';
export const TASK_ACTION_DONE = 'taskDone';
export const TASK_ACTION_SNOOZE = 'taskSnooze';

/**
 * Category for alerts that Dorothy also posted into the chat with reply drafts. Its one button '답장 쓰기' only opens
 * that chat turn (data.turnId / data.url = /chat?turn=<id>, handled in NotificationRouter); it never sends anything.
 */
export const ALERT_CATEGORY = 'dorothyAlert';
export const ALERT_ACTION_REPLY = 'alertReply';

let channelsReady = false;

async function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android' || channelsReady) return;
  const { HIGH, DEFAULT, LOW } = Notifications.AndroidImportance;
  await Notifications.setNotificationChannelAsync('reminders', { name: '리마인더', importance: HIGH });
  await Notifications.setNotificationChannelAsync(CHANNELS.urgent, { name: '거래처·긴급', importance: HIGH, description: '거래처 메시지나 급한 일을 바로 알려요.' });
  await Notifications.setNotificationChannelAsync(CHANNELS.todo, { name: '할 일 알림', importance: HIGH, description: '할 일 시간, 서류·화물 마감, 출항 하루 전을 알려요.' });
  await Notifications.setNotificationChannelAsync(CHANNELS.daily, { name: '하루 정리', importance: DEFAULT, description: '아침 브리핑, 저녁 정리, 주간 리포트.' });
  await Notifications.setNotificationChannelAsync(CHANNELS.memory, { name: '추억·학습', importance: LOW, description: '작년 이맘때, 새로 알게 된 것 같은 조용한 알림.' });
  await Notifications.setNotificationCategoryAsync(TASK_CATEGORY, [
    { identifier: TASK_ACTION_DONE, buttonTitle: '완료', options: { opensAppToForeground: true } },
    { identifier: TASK_ACTION_SNOOZE, buttonTitle: '1시간 뒤', options: { opensAppToForeground: true } },
  ]).catch(() => null);
  await Notifications.setNotificationCategoryAsync(ALERT_CATEGORY, [
    { identifier: ALERT_ACTION_REPLY, buttonTitle: '답장 쓰기', options: { opensAppToForeground: true } },
  ]).catch(() => null);
  channelsReady = true;
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') await ensureChannels().catch(() => {});
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

/** A reminder time that can actually be scheduled: a real Date with a finite time (not 'Invalid Date'). */
export function validReminderDate(at: unknown): at is Date {
  return at instanceof Date && Number.isFinite(at.getTime());
}

/**
 * Schedules a one-off reminder. Returns undefined when the time is invalid or in the past, or permission is denied.
 * With `taskId` the notification carries 완료 / 1시간 뒤 buttons and opens the task list when tapped.
 */
export async function scheduleReminder(
  title: string,
  body: string,
  at: Date,
  opts: { taskId?: string; channel?: ChannelKind; url?: string } = {},
): Promise<string | undefined> {
  if (Platform.OS === 'web' || !validReminderDate(at) || at.getTime() <= Date.now()) return undefined;
  if (!(await ensureNotificationPermission())) return undefined;
  // url: 누르면 열 화면(할 일 알림이 아닌 예약 알림 — 예: 약속 전 브리핑 /chat?meet=…).
  const task = opts.taskId ? { data: { taskId: opts.taskId, url: '/tasks' }, categoryIdentifier: TASK_CATEGORY } : opts.url ? { data: { url: opts.url } } : {};
  return Notifications.scheduleNotificationAsync({
    content: { title, body, ...task },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNELS[opts.channel ?? 'todo'] },
  });
}

/**
 * Shows a notification right away on the channel for its kind. `url` is the screen a tap opens.
 * `ai` marks text an AI wrote (prefixed with "AI 요약 · ").
 */
export async function notifyNow(
  kind: ChannelKind,
  content: { title: string; body: string; url?: string; ai?: boolean; categoryIdentifier?: string; data?: Record<string, string> },
): Promise<string | undefined> {
  if (Platform.OS === 'web') return undefined;
  if (!(await ensureNotificationPermission())) return undefined;
  const data = { ...(content.data ?? {}), ...(content.url ? { url: content.url } : {}) };
  return Notifications.scheduleNotificationAsync({
    content: {
      title: content.title,
      body: content.ai ? AI_LABEL + content.body : content.body,
      ...(Object.keys(data).length ? { data } : {}),
      ...(content.categoryIdentifier ? { categoryIdentifier: content.categoryIdentifier } : {}),
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1, channelId: CHANNELS[kind] },
  });
}

export async function cancelReminder(id?: string): Promise<void> {
  if (!id || Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(id);
}

/**
 * Schedules a repeating reminder. weekday (expo: 1=Sun … 7=Sat) makes it weekly; omit it for daily.
 * Returns the scheduled id (cancel it with cancelReminder), or undefined if denied / on web.
 */
export async function scheduleRepeatingReminder(
  title: string,
  body: string,
  hour: number,
  minute: number,
  weekday?: number,
): Promise<string | undefined> {
  if (Platform.OS === 'web') return undefined;
  if (!(await ensureNotificationPermission())) return undefined;
  const trigger = weekday
    ? { type: Notifications.SchedulableTriggerInputTypes.WEEKLY as const, weekday, hour, minute, channelId: CHANNELS.todo }
    : { type: Notifications.SchedulableTriggerInputTypes.DAILY as const, hour, minute, channelId: CHANNELS.todo };
  return Notifications.scheduleNotificationAsync({ content: { title, body }, trigger });
}

/** 예전 방식: 매일 반복 알림 하나(글이 늘 같았다). 보이면 지우고 아래 날짜별 알림으로 바꾼다. */
const BRIEFING_ID = 'daily-briefing';
/**
 * 아침 브리핑 알림은 날짜별 한 번짜리로 2주치를 예약한다('daily-brief-YYYYMMDD-HHMM'). 그래야 그날 미리 만든
 * 브리핑의 실제 항목을 그날 알림에만 넣을 수 있다(매일 반복 하나로는 하루만 글을 바꿀 수 없어, 다음 날 어제 항목이
 * 뜰 수 있다). 앱을 열 때·백그라운드 작업마다 keepBriefingArmed가 2주치를 다시 채운다.
 */
const BRIEF_PREFIX = 'daily-brief-';
const BRIEF_DAYS = 14;
const BRIEF_TITLE = '좋은 아침이에요 ☀️';
const BRIEF_BODY = '눌러서 밤사이 온 것과 오늘 일정·회사 현황 정리를 보세요.';

/** 새로 예약하지 않는 여유(곧 울릴 것은 다시 예약하지 않는다). */
const BRIEF_RESCHEDULE_MARGIN_MS = 30_000;

/**
 * 이미 예약된 브리핑 알림 중 그대로 둘 것: 지금 시각 설정의 날짜별 알림 가운데 아직 안 울린 것(시각이 미래).
 * 곧(30초 안) 울릴 오늘 알림은 다시 예약하지는 않지만 지우지도 않는다 — 지우면 오늘 알림이 안 울린다.
 */
export function briefKeepSet(now: number, times: readonly { id: string; at: number }[]): Set<string> {
  return new Set(times.filter((t) => Number.isFinite(t.at) && t.at > now).map((t) => t.id));
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const briefId = (d: Date) => `${BRIEF_PREFIX}${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;

/**
 * 브리핑 알림 2주치를 맞춘다: 시각이 바뀐 것·지난 것은 지우고, 빠진 날은 채운다. todayBody가 있으면 아직 안 울린
 * 오늘 알림 글을 그것으로(AI가 쓴 글이라 'AI 요약 · ' 표시). 권한을 새로 묻지는 않는다(설정에서 켤 때만 묻는다).
 * hour는 소수로 분을 담는다(7.5 = 7시 30분). 예약했으면 true.
 */
export async function armDailyBriefing(hour: number, opts: { todayBody?: string } = {}): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'android') await ensureChannels().catch(() => {});
  if (!(await Notifications.getPermissionsAsync()).granted) return false;
  const { hour: h, minute } = splitHour(hour);
  const all = await Notifications.getAllScheduledNotificationsAsync();
  if (all.some((r) => r.identifier === BRIEFING_ID)) await Notifications.cancelScheduledNotificationAsync(BRIEFING_ID).catch(() => {});
  const have = new Map(all.filter((r) => r.identifier.startsWith(BRIEF_PREFIX)).map((r) => [r.identifier, r] as const));
  const now = Date.now();
  const want = new Map<string, Date>();
  const slots: { id: string; at: number }[] = [];
  for (let i = 0; i < BRIEF_DAYS; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    d.setHours(h, minute, 0, 0);
    slots.push({ id: briefId(d), at: d.getTime() });
    if (d.getTime() > now + BRIEF_RESCHEDULE_MARGIN_MS) want.set(briefId(d), d);
  }
  const keep = briefKeepSet(now, slots);
  for (const id of have.keys()) if (!want.has(id) && !keep.has(id)) await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  const today = new Date();
  today.setHours(h, minute, 0, 0);
  const todayId = briefId(today);
  for (const [id, at] of want) {
    const body = id === todayId && opts.todayBody ? AI_LABEL + opts.todayBody : BRIEF_BODY;
    const cur = have.get(id);
    if (cur && cur.content.body === body) continue;
    if (cur) await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title: BRIEF_TITLE, body, data: { url: '/today?brief=1' } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNELS.daily },
    });
  }
  return true;
}

/** 매일 그 시각(소수 = 분, 7.5 = 7시 30분)에 아침 브리핑을 확인하라고 알린다. 권한이 없으면 묻는다. */
export async function scheduleDailyBriefing(hour: number): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (!(await ensureNotificationPermission())) return false;
  await cancelDailyBriefing();
  return armDailyBriefing(hour);
}

export async function cancelDailyBriefing(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(BRIEFING_ID).catch(() => {});
  const all = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
  for (const r of all) if (r.identifier.startsWith(BRIEF_PREFIX)) await Notifications.cancelScheduledNotificationAsync(r.identifier).catch(() => {});
}

const PLAN_ID = 'nightly-plan';

/** Every evening: tomorrow at a glance. Tapping it opens the chat, which posts a short local summary (no API call, nothing sent on the owner's behalf). */
export async function scheduleNightlyPlan(hour: number): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (!(await ensureNotificationPermission())) return false;
  await Notifications.cancelScheduledNotificationAsync(PLAN_ID).catch(() => {});
  await Notifications.scheduleNotificationAsync({
    identifier: PLAN_ID,
    content: { title: '🌙 내일 준비', body: '누르면 내일 할 일·답장할 곳·받을 것을 대화에 짧게 모아 드려요.', data: { url: '/chat?plan=1' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute: 0, channelId: CHANNELS.daily },
  });
  return true;
}

export async function cancelNightlyPlan(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(PLAN_ID).catch(() => {});
}

const WEEKLY_ID = 'weekly-report';

/**
 * Repeats every week on the given weekday (expo weekday: 1=Sunday … 7=Saturday) at 9am. Tapping it
 * opens the chat and generates the weekly business report (see NotificationRouter + chat ?weekly=1).
 */
export async function scheduleWeeklyReport(weekday: number, hour = 9): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (!(await ensureNotificationPermission())) return false;
  await Notifications.cancelScheduledNotificationAsync(WEEKLY_ID).catch(() => {});
  await Notifications.scheduleNotificationAsync({
    identifier: WEEKLY_ID,
    content: { title: '📊 주간 사업 리포트', body: '지난주 어땠는지 도로시가 정리해 드릴게요.', data: { url: '/chat?weekly=1' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday, hour, minute: 0, channelId: CHANNELS.daily },
  });
  return true;
}

export async function cancelWeeklyReport(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(WEEKLY_ID).catch(() => {});
}

// ── 주간 미수금 알림(기본 꺼짐) ──
const RECEIVABLES_ID = 'receivables-weekly';
/** 미수금 알림 요일(expo weekday 1=일 … 7=토). 저장소 목록(store.tsx KEYS)과 따로 둔 작은 칸. 백업에 포함된다. */
export const RECEIVABLES_WEEKDAY_KEY = 'dorothy.receivablesWeekly';
const RECEIVABLES_BODY = '이번 주 미수금을 확인할 때예요. 눌러서 오래된 순으로 보세요.';

/** 저장해 둔 미수금 알림 요일(없거나 못 읽으면 null = 꺼짐). */
export async function receivablesWeekday(): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(RECEIVABLES_WEEKDAY_KEY);
    const n = raw == null ? NaN : Number(JSON.parse(raw));
    return Number.isInteger(n) && n >= 1 && n <= 7 ? n : null;
  } catch {
    return null;
  }
}

/**
 * 매주 그 요일(expo weekday 1=일 … 7=토) 아침 hour시에 미수금 확인 알림. 누르면 미수금 화면이 오래된 순으로 열린다.
 * 알림 글은 숫자 없이 고정이다(예약할 때의 숫자는 울릴 때 이미 옛 숫자라서) — 최신 숫자는 화면에서 본다.
 */
export async function scheduleReceivablesWeekly(weekday: number, hour = 9): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (!(await ensureNotificationPermission())) return false;
  await Notifications.cancelScheduledNotificationAsync(RECEIVABLES_ID).catch(() => {});
  await Notifications.scheduleNotificationAsync({
    identifier: RECEIVABLES_ID,
    content: { title: '💰 주간 미수금 확인', body: RECEIVABLES_BODY, data: { url: '/receivables?sort=oldest' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday, hour, minute: 0, channelId: CHANNELS.daily },
  });
  await AsyncStorage.setItem(RECEIVABLES_WEEKDAY_KEY, JSON.stringify(weekday)).catch(() => {});
  return true;
}

export async function cancelReceivablesWeekly(): Promise<void> {
  await AsyncStorage.removeItem(RECEIVABLES_WEEKDAY_KEY).catch(() => {});
  if (Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(RECEIVABLES_ID).catch(() => {});
}

const STANDBY_SHORTCUT_ID = 'standby-shortcut';

/**
 * Shows a persistent ("sticky") lock-screen notification. One tap opens Dorothy straight into
 * standby ("대기 모드"). Android forbids a third-party app from keeping the mic open while the
 * screen is off, so this is the reliable one-tap way back in from a locked phone. It sits on a
 * silent, low-importance channel (a shortcut, not an alert) and does not auto-dismiss.
 * Re-called on every app start (so it survives reboots/updates); the fixed id replaces, never stacks.
 */
export async function showStandbyShortcut(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  if (!(await ensureNotificationPermission())) return false;
  await Notifications.setNotificationChannelAsync('standby', {
    name: '대기 바로가기',
    importance: Notifications.AndroidImportance.LOW, // no sound, no heads-up pop
  });
  await Notifications.scheduleNotificationAsync({
    identifier: STANDBY_SHORTCUT_ID,
    content: {
      title: '👂 도로시 대기',
      body: '여기를 누르면 바로 "도로시야"를 들을 준비를 해요.',
      data: { url: '/chat?voice=standby' },
      sticky: true, // Android ongoing: stays put, can't be swiped away
      autoDismiss: false,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1, channelId: 'standby' },
  });
  return true;
}

export async function hideStandbyShortcut(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.dismissNotificationAsync(STANDBY_SHORTCUT_ID).catch(() => {});
  await Notifications.cancelScheduledNotificationAsync(STANDBY_SHORTCUT_ID).catch(() => {});
}
