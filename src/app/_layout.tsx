import { router, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Pressable, Text, useColorScheme, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import '../lib/notifications';
import { loadEleven } from '../lib/elevenlabs';
import { ensureProactiveRegistered } from '../lib/proactive';
import { NotificationRouter } from '../components/NotificationRouter';
import { VoiceLauncher } from '../components/VoiceLauncher';
import { FollowupSync } from '../components/FollowupSync';
import { TaskReconciler } from '../components/TaskReconciler';
import { WidgetSync } from '../components/WidgetSync';
import { MeetingBriefSync } from '../components/MeetingBriefSync';
import { XpWatcher } from '../components/XpWatcher';
import { AppStartJobs } from '../components/AppStartJobs';
import { SyncRunner } from '../components/SyncRunner';
import { ANavigator } from '../layouts/a/ANavigator';
import { BNavigator } from '../layouts/b/BNavigator';
import { StoreProvider } from '../lib/store';
import { LAYOUT } from '../lib/layout';
import { CNavigator } from '../layouts/c/CNavigator';
import { useTheme } from '../lib/theme';

/**
 * App-wide safety net: Expo Router uses a route's exported `ErrorBoundary` to catch render errors in
 * that route's subtree. Exported from the root layout, it catches an error from any screen so the app
 * shows a friendly "다시 시도" instead of a white crash. Uses plain colors (no app context) so it keeps
 * working even if the failure is in the theme/store. The user's data is untouched.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const dark = useColorScheme() === 'dark';
  const bg = dark ? '#111214' : '#ffffff';
  const fg = dark ? '#f2f2f2' : '#111111';
  const sub = dark ? '#9aa0a6' : '#666666';
  return (
    <View style={{ flex: 1, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 }}>
      <Text style={{ fontSize: 34 }}>😵‍💫</Text>
      <Text style={{ color: fg, fontSize: 18, fontWeight: '800', textAlign: 'center' }}>이 화면에서 문제가 생겼어요</Text>
      <Text style={{ color: sub, fontSize: 13, textAlign: 'center', lineHeight: 19 }}>
        잠깐 멈췄어요. 아래 버튼으로 다시 시도하거나, 설정을 열어 주세요(대화 기록 지우기는 설정 → 데이터에 있어요). 저장된 데이터(기억·할 일·대화)는 안전해요.
      </Text>
      <Pressable onPress={retry} style={{ backgroundColor: '#6C8EF5', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 }}>
        <Text style={{ color: '#ffffff', fontWeight: '800' }}>다시 시도</Text>
      </Pressable>
      {/* 대화 화면이 계속 멈추면 다시 시도해도 같은 화면이 열린다: 설정으로 바로 간다(A 화면엔 다른 탭이 없다). */}
      <Pressable
        onPress={() => {
          try {
            router.navigate('/settings');
          } catch {
            // 내비게이터가 아직 없으면 아래 retry가 다시 그린다.
          }
          retry();
        }}
        style={{ borderWidth: 1, borderColor: '#6C8EF5', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 11 }}
      >
        <Text style={{ color: '#6C8EF5', fontWeight: '800' }}>설정 열기</Text>
      </Pressable>
      <Text style={{ color: sub, fontSize: 11, textAlign: 'center' }} numberOfLines={3}>
        {String(error?.message || error || '알 수 없는 오류')}
      </Text>
    </View>
  );
}

export default function RootLayout() {
  // 상태 표시줄 글씨색은 시스템이 아니라 고른 스킨의 밝기를 따른다(RPG 남색 화면 위 검은 글씨 방지).
  const theme = useTheme();
  useEffect(() => {
    ensureProactiveRegistered();
    loadEleven(); // ElevenLabs 고급 목소리 키를 캐시에 올려 둔다(설정돼 있으면 speak이 바로 씀)
  }, []);
  return (
    <SafeAreaProvider>
      {/* 키보드는 안드로이드 기본 신호로 따라간다(components/ChatKeyboardFrame). 예전 KeyboardProvider(Reanimated)는
          대화 화면이 눌러야만 새로 그려지는 문제 때문에 뺐다. */}
        <StoreProvider>
          <StatusBar style={theme.dark ? 'light' : 'dark'} />
          <VoiceLauncher />
          <NotificationRouter />
          <FollowupSync />
          <TaskReconciler />
          <WidgetSync />
          {/* 캘린더 약속 N분 전: 그 사람과 열린 일(회신·받을 것·미수·지난 통화)을 알림으로. */}
          <MeetingBriefSync />
          {/* 앱을 열 때 통화 녹음·백업·통화 기록·업데이트 확인(30분에 한 번). */}
          <AppStartJobs />
          {/* 폰 ↔ 컴퓨터 동기화(회사 서버 연결 시에만): 열 때·돌아올 때 받아 맞추고, 바뀌면 30초 모아 올린다. */}
          <SyncRunner />
          {/* 화면 구성은 빌드 때 정해진다(src/lib/layout.ts의 LAYOUT). A = 대화가 홈 + 왼쪽 서랍(본앱 기본), B = 오늘 피드 + 아래 고정 입력창, C = 업무별 공간(도로시 v2). */}
          {LAYOUT === 'c' ? <CNavigator /> : LAYOUT === 'b' ? <BNavigator /> : <ANavigator />}
          {/* 할 일·회신을 끝내면 효과음, 레벨이 오르면 위쪽에 LEVEL UP 배너(화면 위에 겹쳐 그림). */}
          <XpWatcher />
        </StoreProvider>
    </SafeAreaProvider>
  );
}
