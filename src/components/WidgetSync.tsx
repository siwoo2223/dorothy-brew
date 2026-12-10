import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { useSkinPref } from '../lib/skin';
import { useStore } from '../lib/store';
import { refreshWidget, syncCalendarWidget } from '../widgets/refresh';

// 앱을 앞으로 가져올 때마다 네트워크 위젯(회사·환율·일정)을 너무 자주 다시 받지 않게.
const FOREGROUND_GAP_MS = 10 * 60_000;
let lastForeground = 0;

/**
 * 홈 위젯을 앱 안의 변화에 맞춰 바로 갱신한다(30분 주기를 기다리지 않게).
 * - 할 일·회신 대기·등록 후보·문서·화면 스타일이 바뀌면 '오늘' 위젯을 메모리의 최신 값으로 다시 그린다.
 * - 앱을 열거나 앞으로 가져오면(10분에 한 번) 일정 위젯용 캘린더를 새로 받고, 회사·환율 위젯도 다시 그린다.
 * 화면에는 아무것도 그리지 않는다. 안드로이드가 아니면 아무것도 안 한다.
 */
export function WidgetSync() {
  const { loaded, state } = useStore();
  // 화면 스타일·캐릭터를 바꾸면 위젯 모양도 바로(저장이 끝난 뒤 그려지게 잠깐 늦춘다).
  const skin = useSkinPref();

  useEffect(() => {
    if (!loaded || Platform.OS !== 'android') return;
    const h = setTimeout(() => {
      refreshWidget('Today', { tasks: state.tasks, followups: state.followups, todoCandidates: state.todoCandidates });
    }, 600);
    return () => clearTimeout(h);
    // documents: 견적·인보이스를 만들면 위젯의 업무 레벨 줄이 오른다.
  }, [loaded, state.tasks, state.followups, state.todoCandidates, state.documents, skin]);

  useEffect(() => {
    if (!loaded || Platform.OS !== 'android') return;
    const run = () => {
      if (Date.now() - lastForeground < FOREGROUND_GAP_MS) return;
      lastForeground = Date.now();
      syncCalendarWidget().catch(() => {});
      refreshWidget('Company');
      refreshWidget('Fx');
    };
    run();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') run();
    });
    return () => sub.remove();
  }, [loaded]);

  return null;
}
