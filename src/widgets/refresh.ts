/**
 * 앱 안에서 홈 위젯을 바로 다시 그린다(안드로이드 기본 30분 주기를 기다리지 않게).
 * - 할 일·회신·후보가 바뀌면 '오늘' 위젯(WidgetSync가 부름)
 * - 일정을 받아 오거나 만들면 '일정' 위젯(캐시 dorothy.widgetCalendar에 합친 뒤)
 * 위젯이 홈 화면에 없으면 라이브러리가 아무것도 그리지 않는다. 실패해도 앱은 그대로(조용히 넘어감).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getWidgetInfo, requestWidgetUpdate } from 'react-native-android-widget';

import * as google from '../lib/google';
import { renderWidgetByName, type WidgetName } from '../widget-task-handler';
import { CALENDAR_CACHE_KEY, manilaYmd, mergeCalendarCache, type CalendarCache, type TodayData } from './lines';

export async function refreshWidget(name: WidgetName, today?: TodayData): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await requestWidgetUpdate({ widgetName: name, renderWidget: () => renderWidgetByName(name, today) });
  } catch {
    // 위젯 갱신은 덤: 실패해도 30분 주기 갱신이 남아 있다.
  }
}

async function hasWidget(name: WidgetName): Promise<boolean> {
  try {
    return (await getWidgetInfo(name)).length > 0;
  } catch {
    return false;
  }
}

async function readCache(): Promise<CalendarCache | null> {
  try {
    const raw = await AsyncStorage.getItem(CALENDAR_CACHE_KEY);
    return raw ? (JSON.parse(raw) as CalendarCache) : null;
  } catch {
    return null;
  }
}

// 캐시 쓰기를 한 줄로 세워, 동시에 두 번 받아도 서로 덮지 않게 한다.
let queue: Promise<void> = Promise.resolve();

/**
 * 캘린더 일정을 받아 온 곳(도로시 도구·위젯 동기화)에서 부른다. [timeMin, timeMax) 구간의 캐시를
 * 받은 일정으로 갈아 끼우고 '일정' 위젯을 다시 그린다. 받은 events를 그대로 돌려준다(감싸 쓰기 쉽게).
 */
export function rememberCalendarEvents<T>(timeMin: Date, timeMax: Date, events: T): T {
  if (Platform.OS !== 'android' || !Array.isArray(events)) return events;
  const min = timeMin.getTime();
  const max = timeMax.getTime();
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return events;
  queue = queue
    .then(async () => {
      const next = mergeCalendarCache(await readCache(), min, max, events as unknown[], Date.now());
      await AsyncStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify(next));
      await refreshWidget('Calendar');
    })
    .catch(() => {});
  return events;
}

/**
 * '일정' 위젯이 홈 화면에 있을 때만, 오늘(필리핀)부터 8일치 일정을 구글에서 새로 받아 캐시한다.
 * 앱이 앞에 있을 때만 부른다(백그라운드에서 로그인 갱신을 하지 않게).
 */
export async function syncCalendarWidget(): Promise<void> {
  if (Platform.OS !== 'android' || !(await hasWidget('Calendar'))) return;
  const emails = await google.connectedEmails().catch(() => [] as string[]);
  if (!emails.length) {
    queue = queue
      .then(async () => {
        const off: CalendarCache = { savedAt: Date.now(), connected: false, events: [] };
        await AsyncStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify(off));
        await refreshWidget('Calendar');
      })
      .catch(() => {});
    return;
  }
  const start = new Date(Date.parse(`${manilaYmd(Date.now())}T00:00:00+08:00`));
  const end = new Date(start.getTime() + 8 * 86_400_000);
  // 실패하면(모든 계정 실패 = throw) 예전 캐시를 그대로 둔다. 위젯에 '몇 시 기준'이 같이 보인다.
  // 일부 계정만 실패해도 그 기간을 '일정 없음'으로 덮어쓰지 않게 이번엔 캐시하지 않는다.
  const r = await google.listEventsDetailed(start, end);
  if (!r.failed.length) rememberCalendarEvents(start, end, r.events);
}

/** 일정을 만들거나 바꾼 직후: 잠깐 뒤 위젯용 일정을 다시 받는다(구글 반영 시간). */
export function refreshCalendarSoon(): void {
  if (Platform.OS !== 'android') return;
  setTimeout(() => {
    syncCalendarWidget().catch(() => {});
  }, 1500);
}
