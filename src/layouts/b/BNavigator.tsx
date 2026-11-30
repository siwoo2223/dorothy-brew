import { router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Pressable, Text, View } from 'react-native';

import { UpdateChip } from '../../components/AppStartJobs';
import { ComposerDock } from '../../components/ComposerDock';
import { FeedMenuButton, FeedMenuHost } from '../../components/FeedMenu';
import { setChatScope, useChatScope } from '../../lib/chatScope';
import { useTheme } from '../../lib/theme';

/** 머리줄 왼쪽 ‹: 오늘 피드로(안드로이드 뒤로 가기와 같다). */
function BackToFeed({ label }: { label?: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => router.navigate('/today')}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel="오늘 피드로"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 12, paddingRight: 8, paddingVertical: 4 }}
    >
      <Text style={{ color: t.text, fontSize: 26, fontWeight: '400', marginTop: -3 }}>‹</Text>
      {label ? <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>{label}</Text> : null}
    </Pressable>
  );
}

/**
 * 대화 머리줄 가운데: 평소엔 '대화', 숨은 자료(예: 회의 기록의 '도로시에게 묻기')가 붙어 있으면 그 칩.
 * ✕를 누르면 자료를 빼고 일반 대화가 된다(대화 화면을 나가도 빠진다 — 아래 screenListeners).
 */
function ChatTitle() {
  const t = useTheme();
  const scope = useChatScope();
  if (!scope) return <Text style={{ color: t.text, fontWeight: '800', fontSize: 18, letterSpacing: -0.3 }}>대화</Text>;
  return (
    <Pressable
      onPress={() => setChatScope(null)}
      hitSlop={6}
      accessibilityLabel={`${scope.label} — 누르면 빼고 일반 대화`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: t.accentSoft, borderRadius: 999, paddingLeft: 12, paddingRight: 10, paddingVertical: 6, maxWidth: 190 }}
    >
      <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>{scope.label}</Text>
      <Text style={{ color: t.accent, fontSize: 13, fontWeight: '800' }}>✕</Text>
    </Pressable>
  );
}

function HeaderRight({ update }: { update?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}>
      {update ? <UpdateChip /> : null}
      <FeedMenuButton style={{ width: 36, height: 36, borderRadius: 18 }} />
    </View>
  );
}

/**
 * B 화면 구성 "오늘 피드 + 고정 입력창": 아래 탭 막대 없이, 앱을 열면 오늘 피드(/today).
 * 탭 막대 자리에 고정 입력창(ComposerDock)이 붙고(대화·카메라 화면 빼고), 모든 화면은 오른쪽 위 ☰ 메뉴에서 연다.
 * 'today'를 맨 앞에 두고 backBehavior='firstRoute'라서, 안드로이드 뒤로 가기는 어느 화면에서든 피드로 오고
 * 피드에서 누르면 평소처럼 앱을 나간다.
 */
export function BNavigator() {
  const theme = useTheme();
  return (
    <>
      <Tabs
        backBehavior="firstRoute"
        tabBar={(props) => <ComposerDock {...props} />}
        screenOptions={{
          headerStyle: { backgroundColor: theme.bg },
          headerTitleStyle: { color: theme.text, fontWeight: '800', fontSize: 18, letterSpacing: -0.3 },
          headerShadowVisible: false,
          sceneStyle: { backgroundColor: theme.bg },
          headerLeft: () => <BackToFeed />,
          headerRight: () => <HeaderRight />,
        }}
        // 대화에 붙인 숨은 자료(회의 기록 등)는 대화 화면을 나가면 뺀다(카메라는 대화 중이라 그대로).
        screenListeners={({ route }) => ({
          focus: () => {
            if (route.name !== 'chat' && route.name !== 'camera') setChatScope(null);
          },
        })}
      >
        {/* 맨 앞 = 홈(오늘 피드). 머리줄은 피드가 직접 그린다. */}
        <Tabs.Screen name="today" options={{ title: '오늘', headerShown: false }} />
        {/* index는 피드로 보내는 리다이렉트. */}
        <Tabs.Screen name="index" options={{ headerShown: false }} />
        <Tabs.Screen
          name="chat"
          options={{
            title: '대화',
            // '공유 → 도로시'는 대화 화면이 받는다(watchShares). 피드에서 시작해도 대화 화면을 처음부터 띄워 둔다.
            lazy: false,
            headerTitle: () => <ChatTitle />,
            headerLeft: () => <BackToFeed label="오늘" />,
            // 새 업데이트가 있으면 작은 칩(누르면 설정의 업데이트 칸).
            headerRight: () => <HeaderRight update />,
          }}
        />
        <Tabs.Screen name="company" options={{ title: '회사' }} />
        <Tabs.Screen name="settings" options={{ title: '설정' }} />
        <Tabs.Screen name="journal" options={{ title: '여행 일지' }} />
        <Tabs.Screen name="tasks" options={{ title: '할 일' }} />
        <Tabs.Screen name="memory" options={{ title: '기억' }} />
        {/* 전체 화면 카메라: 머리줄·입력창 없음. */}
        <Tabs.Screen name="camera" options={{ headerShown: false }} />
        {/* 회의 녹음: 전체 화면(머리줄·입력창 없음). 회의 기록은 목록+상세. */}
        <Tabs.Screen name="meeting" options={{ headerShown: false }} />
        <Tabs.Screen name="meetings" options={{ title: '회의 기록' }} />
        <Tabs.Screen name="watches" options={{ title: '예약·감시' }} />
        <Tabs.Screen name="shipments" options={{ title: '화물 목록' }} />
        <Tabs.Screen name="shipment" options={{ title: '화물 상세' }} />
        <Tabs.Screen name="finance" options={{ title: '자금 · 손익' }} />
        <Tabs.Screen name="account" options={{ title: '계좌 상세' }} />
        <Tabs.Screen name="schedule" options={{ title: '출항 스케줄' }} />
        <Tabs.Screen name="expenses" options={{ title: '내 지출 기록' }} />
        <Tabs.Screen name="documents" options={{ title: '내 견적·인보이스' }} />
        <Tabs.Screen name="feedback" options={{ title: '개발 요청 · 건의' }} />
        <Tabs.Screen name="receivables" options={{ title: '미수금' }} />
        {/* C 화면(도로시 v2) 전용 화면 — 본앱에서는 열 일이 없다. */}
        <Tabs.Screen name="c-cargo" options={{ title: '화물' }} />
        <Tabs.Screen name="c-money" options={{ title: '돈' }} />
        <Tabs.Screen name="c-contact" options={{ title: '연락' }} />
        <Tabs.Screen name="c-agenda" options={{ title: '일정' }} />
      </Tabs>
      <FeedMenuHost />
    </>
  );
}
