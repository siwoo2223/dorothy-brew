import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { armMeetingBriefs } from '../lib/meetingBriefStore';
import { useStore } from '../lib/store';

// 앱을 앞으로 가져올 때 캘린더를 너무 자주 다시 받지 않게(백그라운드 작업도 따로 맞춘다).
const GAP_MS = 10 * 60_000;

/**
 * 약속 전 브리핑 알림을 맞춘다: 앱을 열거나 앞으로 가져올 때(10분에 한 번), 그리고 회신·할 일이 바뀌면(30초 모아서)
 * — 브리핑 내용(열린 일)이 바뀌었을 수 있으니까. 화면에는 아무것도 그리지 않는다.
 */
export function MeetingBriefSync() {
  const { loaded, state } = useStore();
  const last = useRef(0);
  const mem = useRef({ followups: state.followups, tasks: state.tasks });
  useEffect(() => {
    mem.current = { followups: state.followups, tasks: state.tasks };
  }, [state.followups, state.tasks]);

  useEffect(() => {
    if (!loaded || Platform.OS === 'web') return;
    const run = () => {
      if (Date.now() - last.current < GAP_MS) return;
      last.current = Date.now();
      armMeetingBriefs(mem.current).catch(() => {});
    };
    run();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') run();
    });
    return () => sub.remove();
  }, [loaded]);

  useEffect(() => {
    if (!loaded || Platform.OS === 'web' || !last.current) return;
    const h = setTimeout(() => {
      last.current = Date.now();
      armMeetingBriefs(mem.current).catch(() => {});
    }, 30_000);
    return () => clearTimeout(h);
  }, [loaded, state.followups, state.tasks]);

  return null;
}
