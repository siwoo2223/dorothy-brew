import { dismissNotificationAsync, useLastNotificationResponse, DEFAULT_ACTION_IDENTIFIER } from 'expo-notifications';
import { router, useRootNavigationState, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { LAYOUT } from '../lib/layout';
import { ALERT_ACTION_REPLY, TASK_ACTION_DONE, TASK_ACTION_SNOOZE } from '../lib/notifications';
import { requestMorningTurn } from '../layouts/a/state';
import { useStore } from '../lib/store';

/**
 * Opens the screen a tapped notification points to (its data.url, query kept: /chat?turn=<id> lands on the chat turn
 * the alert posted), and runs the buttons on a task reminder: 완료 marks the task done, 1시간 뒤 moves it (and its
 * reminder) an hour on. An alert's '답장 쓰기' only opens that chat turn (its reply drafts sit behind confirm cards);
 * it never sends anything.
 * Not on web (dev preview only): expo-notifications has no notification responses there.
 */
export function NotificationRouter() {
  return Platform.OS === 'web' ? null : <NotificationResponses />;
}

/** '/chat?turn=a&x=1' → { pathname: '/chat', params: { turn: 'a', x: '1' } } so the query always reaches the screen. */
export function hrefFromUrl(url: string): Href {
  const q = url.indexOf('?');
  if (q < 0) return url as Href;
  const params: Record<string, string> = {};
  for (const part of url.slice(q + 1).split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const k = decodeURIComponent(eq < 0 ? part : part.slice(0, eq));
    const v = eq < 0 ? '' : part.slice(eq + 1);
    try {
      params[k] = decodeURIComponent(v);
    } catch {
      params[k] = v;
    }
  }
  return { pathname: url.slice(0, q), params } as Href;
}

function NotificationResponses() {
  const response = useLastNotificationResponse();
  const navReady = !!useRootNavigationState()?.key;
  const { loaded, actions } = useStore();
  const handled = useRef<string | null>(null);
  const handledAction = useRef<string | null>(null);

  useEffect(() => {
    if (!navReady || !response || response.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER) return;
    const url = response.notification.request.content.data?.url;
    const id = `${response.notification.request.identifier}@${response.notification.date}`;
    if (typeof url !== 'string' || handled.current === id) return;
    handled.current = id;
    // A 화면: 아침 정리 알림(/today?brief=1)은 대화를 열고 아침 인사로 간다(없으면 지금 만들어 올림).
    if (LAYOUT === 'a' && /^\/today\?(?:.*&)?brief=1(?:&|$)/.test(url)) {
      requestMorningTurn();
      router.navigate('/chat');
      return;
    }
    router.navigate(hrefFromUrl(url));
  }, [navReady, response]);

  // '답장 쓰기' on an alert: open the chat turn it posted (drafts there go out only through their confirm card).
  useEffect(() => {
    if (!navReady || !response || response.actionIdentifier !== ALERT_ACTION_REPLY) return;
    const id = `${response.notification.request.identifier}@${response.notification.date}@reply`;
    if (handledAction.current === id) return;
    handledAction.current = id;
    dismissNotificationAsync(response.notification.request.identifier).catch(() => {});
    const data = response.notification.request.content.data ?? {};
    const turnId = typeof data.turnId === 'string' ? data.turnId : '';
    const url = typeof data.url === 'string' ? data.url : '';
    router.navigate(turnId ? { pathname: '/chat', params: { turn: turnId } } : hrefFromUrl(url || '/chat'));
  }, [navReady, response]);

  // Task buttons wait for the saved tasks to load (the button may have cold-started the app), then
  // show the task list so the change is visible.
  useEffect(() => {
    if (!loaded || !navReady || !response) return;
    const action = response.actionIdentifier;
    if (action !== TASK_ACTION_DONE && action !== TASK_ACTION_SNOOZE) return;
    const id = `${response.notification.request.identifier}@${response.notification.date}@${action}`;
    if (handledAction.current === id) return;
    handledAction.current = id;
    const taskId = response.notification.request.content.data?.taskId;
    dismissNotificationAsync(response.notification.request.identifier).catch(() => {});
    if (typeof taskId !== 'string') return;
    if (action === TASK_ACTION_DONE) actions.setTaskDone(taskId, true).catch(() => {});
    else actions.updateTask(taskId, { dueAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() }).catch(() => {});
    router.navigate('/tasks');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, navReady, response]);

  return null;
}
