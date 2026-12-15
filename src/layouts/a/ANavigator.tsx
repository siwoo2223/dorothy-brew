/**
 * A 화면 구성 "대화가 홈"(본앱 기본): 아래 탭도, 아래 고정 입력창도 없다. 앱을 열면 도로시와의 대화(/chat) 하나 —
 * 그 화면의 입력창(길게 눌러 말하기)이 곧 입력이다. 나머지는 왼쪽 서랍(☰ · 화면 왼쪽 끝 밀기 · '확인 N')에서 연다.
 * 'chat'을 맨 앞에 두고 backBehavior='firstRoute'라서, 안드로이드 뒤로 가기는 어느 화면에서든 대화로 오고
 * 대화에서 누르면 평소처럼 앱을 나간다(서랍이 열려 있으면 먼저 서랍을 닫는다).
 */
import { router, usePathname } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useMemo } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UpdateChip } from '../../components/AppStartJobs';
import { setChatScope, useChatScope } from '../../lib/chatScope';
import { manilaDateLabel } from '../../lib/feedData';
import { totalUnread } from '../../lib/rooms';
import { useStore } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { ADrawerHost } from './ADrawer';
import { AThreadJobs } from './AThreadJobs';
import { AIcon } from './icons';
import { waitingItems } from './logic';
import { openADrawer, useMorningBusy } from './state';

function MenuButton() {
  const t = useTheme();
  return (
    <Pressable onPress={() => openADrawer()} hitSlop={10} accessibilityRole="button" accessibilityLabel="서랍 열기" style={({ pressed }) => [styles.icon, { opacity: pressed ? 0.6 : 1 }]}>
      <AIcon name="menu" size={24} color={t.text} />
    </Pressable>
  );
}

/** 대화 머리줄: ☰ · '도로시' + 오늘(마닐라) 날짜 · 업데이트 칩 · '확인 N'(누르면 서랍의 '확인 기다리는 것'). */
function ChatHeader() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { state, loaded } = useStore();
  const busy = useMorningBusy();
  const scope = useChatScope();
  const n = loaded ? waitingItems(state).length : 0;
  return (
    <View style={[styles.head, { paddingTop: insets.top + 4, backgroundColor: t.bg }]}>
      <MenuButton />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '800', letterSpacing: -0.3, fontFamily: t.font }} numberOfLines={1}>
          도로시
        </Text>
        {scope ? (
          // 회의록 등 '이 자료 기준' 대화: 칩을 누르면 자료를 빼고 일반 대화로(다른 화면으로 가도 빠진다).
          <Pressable onPress={() => setChatScope(null)} hitSlop={6} accessibilityLabel={`${scope.label} — 누르면 빼고 일반 대화`}>
            <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }} numberOfLines={1}>
              {scope.label} ✕
            </Text>
          </Pressable>
        ) : (
          <Text style={{ color: busy ? t.accent : t.subtext, fontSize: 12 }} numberOfLines={1}>
            {busy ? '☀️ 아침 정리를 만드는 중…' : `오늘 · ${manilaDateLabel()}`}
          </Text>
        )}
      </View>
      <UpdateChip />
      <RoomsButton />
      {n > 0 && (
        <Pressable
          onPress={() => openADrawer('pending')}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`확인 기다리는 것 ${n}개 — 서랍 열기`}
          style={({ pressed }) => [styles.pill, { backgroundColor: t.accentSoft, opacity: pressed ? 0.75 : 1 }]}
        >
          <Text style={{ color: t.accent, fontSize: 13, fontWeight: '800' }}>확인 {n > 99 ? '99+' : n}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** 대화방 목록(도로시 + 팀 대화방). 팀 방에 안 읽은 말이 있으면 수를 붙인다. */
function RoomsButton() {
  const t = useTheme();
  const { state, loaded } = useStore();
  const unread = loaded ? totalUnread(state.rooms) : 0;
  return (
    <Pressable
      onPress={() => router.navigate('/rooms')}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`대화 목록(새 대화·팀 대화방)${unread ? `, 안 읽은 말 ${unread}개` : ''}`}
      style={({ pressed }) => [styles.pill, { backgroundColor: unread ? t.accentSoft : 'transparent', opacity: pressed ? 0.75 : 1, marginRight: 2 }]}
    >
      <Text style={{ color: unread ? t.accent : t.subtext, fontSize: 13, fontWeight: '800' }}>💬{unread ? ` ${unread > 99 ? '99+' : unread}` : ' 대화'}</Text>
    </Pressable>
  );
}

/** 다른 화면 머리줄 왼쪽 ‹: 대화로(안드로이드 뒤로 가기와 같다). */
function BackToChat() {
  return <BackTo href="/chat" label="대화" />;
}

/** 머리줄 왼쪽 '‹ 이름' 버튼: 그 화면으로 돌아간다(팀원 화면 → 비서 팀). */
function BackTo({ href, label }: { href: '/chat' | '/team' | '/rooms'; label: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => router.navigate(href)}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={`${label}로`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 8, paddingRight: 6, paddingVertical: 4 }}
    >
      <AIcon name="back" size={24} color={t.text} />
      <Text style={{ color: t.text, fontSize: 15, fontWeight: '700', fontFamily: t.font }}>{label}</Text>
    </Pressable>
  );
}

/**
 * 대화 화면 왼쪽 끝을 오른쪽으로 밀면 서랍이 열린다(머리줄 아래 ~ 입력창 위의 좁은 띠라 말풍선·＋는 그대로 눌린다).
 * 휴대폰이 '제스처 탐색'이면 화면 끝 밀기는 휴대폰의 뒤로 가기가 먼저 받는다 — 그땐 ☰를 누르면 된다.
 */
function EdgeSwipe() {
  const insets = useSafeAreaInsets();
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) => g.dx > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_, g) => {
          if (g.dx > 40 || g.vx > 0.5) openADrawer();
        },
      }),
    [],
  );
  return <View {...pan.panHandlers} style={[styles.edge, { top: insets.top + 64, bottom: insets.bottom + 150 }]} />;
}

export function ANavigator() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  // 아래 탭이 없으니, 화면 아래가 안드로이드 내비게이션 바에 가리지 않게 그만큼 띄운다(카메라는 전체 화면).
  const scene = { backgroundColor: theme.bg, paddingBottom: insets.bottom };
  return (
    <>
      {/* detachInactiveScreens=false: 다른 화면에 갔다 오면 대화 화면을 안드로이드 화면 트리에서 떼었다 다시 붙였는데,
          그 뒤로 새 말·스크롤이 화면을 눌러야만 그려졌다(사장님 영상, 추정 원인). 떼지 않고 숨기기만 한다. */}
      <Tabs
        detachInactiveScreens={false}
        backBehavior="firstRoute"
        tabBar={() => null}
        screenListeners={({ route }) => ({
          focus: () => {
            if (route.name !== 'chat' && route.name !== 'camera') setChatScope(null);
          },
        })}
        screenOptions={{
          headerStyle: { backgroundColor: theme.bg },
          headerTitleStyle: { color: theme.text, fontWeight: '800', fontSize: 18, letterSpacing: -0.3, fontFamily: theme.font },
          headerShadowVisible: false,
          sceneStyle: scene,
          headerLeft: () => <BackToChat />,
          headerRight: () => (
            <View style={{ marginRight: 6 }}>
              <MenuButton />
            </View>
          ),
        }}
      >
        {/* 맨 앞 = 홈(대화). lazy: false — 앱을 열 때부터 떠 있어야 '공유 → 도로시'·출처 링크가 바로 받는다. */}
        <Tabs.Screen name="chat" options={{ title: '도로시', lazy: false, header: () => <ChatHeader /> }} />
        {/* index는 대화로 보내는 리다이렉트. */}
        <Tabs.Screen name="index" options={{ headerShown: false }} />
        <Tabs.Screen name="today" options={{ title: '오늘 한눈에' }} />
        <Tabs.Screen name="company" options={{ title: '회사 현황' }} />
        <Tabs.Screen name="settings" options={{ title: '설정' }} />
        <Tabs.Screen name="journal" options={{ title: '여행 일지' }} />
        <Tabs.Screen name="tasks" options={{ title: '할 일' }} />
        <Tabs.Screen name="topics" options={{ title: '주제별 대화' }} />
        <Tabs.Screen name="memory" options={{ title: '기억' }} />
        {/* 전체 화면 카메라: 머리줄 없음. */}
        <Tabs.Screen name="camera" options={{ headerShown: false, sceneStyle: { backgroundColor: theme.bg } }} />
        <Tabs.Screen name="shipments" options={{ title: '화물 목록' }} />
        <Tabs.Screen name="shipment" options={{ title: '화물 상세' }} />
        <Tabs.Screen name="finance" options={{ title: '자금 · 손익' }} />
        <Tabs.Screen name="account" options={{ title: '계좌 상세' }} />
        <Tabs.Screen name="schedule" options={{ title: '출항 스케줄' }} />
        <Tabs.Screen name="expenses" options={{ title: '내 지출 기록' }} />
        <Tabs.Screen name="documents" options={{ title: '내 견적·인보이스' }} />
        <Tabs.Screen name="feedback" options={{ title: '개발 요청 · 건의' }} />
        {/* 회의 녹음은 전체 화면(머리줄 없음), 회의 기록은 목록·상세. */}
        <Tabs.Screen name="meeting" options={{ headerShown: false, sceneStyle: { backgroundColor: theme.bg } }} />
        <Tabs.Screen name="meetings" options={{ title: '회의 기록' }} />
        <Tabs.Screen name="watches" options={{ title: '예약·감시' }} />
        <Tabs.Screen name="approvals" options={{ title: '결재함' }} />
        <Tabs.Screen name="trust" options={{ title: '신뢰 계기판' }} />
        <Tabs.Screen name="links" options={{ title: '거래처 연결' }} />
        <Tabs.Screen name="rules" options={{ title: '회사 규칙집' }} />
        <Tabs.Screen name="team" options={{ title: '비서 팀' }} />
        <Tabs.Screen name="team-member" options={{ title: '팀원', headerLeft: () => <BackTo href="/team" label="비서 팀" /> }} />
        <Tabs.Screen name="rooms" options={{ title: '대화 목록' }} />
        <Tabs.Screen name="room" options={{ title: '팀 대화방', headerLeft: () => <BackTo href="/rooms" label="대화 목록" /> }} />
        <Tabs.Screen name="customer" options={{ title: '거래처' }} />
        <Tabs.Screen name="receivables" options={{ title: '미수금' }} />
        {/* C 화면(도로시 v2) 전용 화면 — 본앱에서는 열 일이 없다. */}
        <Tabs.Screen name="c-cargo" options={{ title: '화물' }} />
        <Tabs.Screen name="c-money" options={{ title: '돈' }} />
        <Tabs.Screen name="c-contact" options={{ title: '연락' }} />
        <Tabs.Screen name="c-agenda" options={{ title: '일정' }} />
      </Tabs>
      {path === '/chat' && <EdgeSwipe />}
      <ADrawerHost />
      <AThreadJobs />
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 6, paddingRight: 4, paddingBottom: 8 },
  icon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 21 },
  pill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginRight: 6 },
  edge: { position: 'absolute', left: 0, width: 16 },
});
