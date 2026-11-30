/**
 * C 화면(도로시 v2 · 업무별 공간)의 내비게이터. 아래 탭: 화물 · 돈 · [도] · 연락 · 일정 (빨간 숫자 = 처리할 건수).
 * 가운데 '도'를 누르면 지금 탭 기준으로 대화창(진짜 /chat 화면, 시트처럼 위에 '닫기'와 기준 칩)이 열리고,
 * 길게 누르면 바로 말하기(받아쓴 말은 입력칸에만 — 보내지 않음). 다른 화면(화물 상세·미수금·설정…)은
 * 지금 그대로 쓰고, 머리줄 ‹ 와 안드로이드 뒤로 가기는 방금 보던 곳으로 돌아간다(backBehavior=history).
 */
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useMemo, useState } from 'react';
import { AppState as RNAppState, Keyboard, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UpdateChip } from '../../components/AppStartJobs';
import { setChatScope, useChatScope } from '../../lib/chatScope';
import { useStore } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { badgeCounts, refreshAllC, refreshC, scopeFor, useCData, type TabKey } from './data';
import { BackButton, goBackOrHome, Icon, type IconName } from './ui';

const TABS: { key: TabKey; route: string; label: string; icon: IconName }[] = [
  { key: 'cargo', route: 'c-cargo', label: '화물', icon: 'ship' },
  { key: 'money', route: 'c-money', label: '돈', icon: 'wallet' },
  { key: 'contact', route: 'c-contact', label: '연락', icon: 'chat' },
  { key: 'agenda', route: 'c-agenda', label: '일정', icon: 'cal' },
];
const TAB_OF_ROUTE: Record<string, TabKey> = { 'c-cargo': 'cargo', 'c-money': 'money', 'c-contact': 'contact', 'c-agenda': 'agenda' };
/** 탭이 아닌 화면은 어느 탭에 속하는지(아래 탭 불 켜기용). */
const OWNER: Record<string, TabKey> = {
  ...TAB_OF_ROUTE,
  shipments: 'cargo',
  shipment: 'cargo',
  company: 'cargo',
  finance: 'money',
  account: 'money',
  receivables: 'money',
  schedule: 'agenda',
};
/** 아래 탭을 숨기는 화면: 대화(시트처럼 전체), 카메라, 회의 녹음(전체 화면). */
const NO_TABBAR = new Set(['chat', 'camera', 'meeting']);
const tap = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

function CTabBar({ state }: BottomTabBarProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const store = useStore();
  const data = useCData();
  const [kb, setKb] = useState(false);
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKb(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKb(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  const focused = state.routes[state.index]?.name ?? '';
  if (NO_TABBAR.has(focused) || kb) return null;
  const active = OWNER[focused];
  const badges = store.loaded ? badgeCounts(store.state, data) : null;

  /** '도': 지금 탭 기준으로 대화창을 연다(탭 화면일 때만 기준을 붙이고, 다른 화면에선 일반 대화). */
  const openDo = (voice: boolean) => {
    tap();
    const tab = TAB_OF_ROUTE[focused];
    setChatScope(tab ? scopeFor(tab) : null);
    router.navigate(voice ? { pathname: '/chat', params: { voice: '1' } } : '/chat');
  };

  const item = (tb: (typeof TABS)[number]) => {
    const on = active === tb.key;
    const n = badges?.[tb.key] ?? 0;
    const color = on ? t.accent : t.subtext;
    return (
      <Pressable
        key={tb.key}
        onPress={() => {
          if (focused === tb.route) refreshC(tb.key === 'contact' ? 'calls' : tb.key);
          else router.navigate(`/${tb.route}`);
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        accessibilityLabel={`${tb.label}${n ? `, 처리할 것 ${n}건` : ''}`}
        style={styles.tab}
      >
        <View>
          <Icon name={tb.icon} size={23} color={color} />
          {n > 0 && (
            <View style={[styles.badge, { backgroundColor: t.danger, borderColor: t.card }]}>
              <Text style={[styles.badgeText, { color: t.accentText }]}>{n > 99 ? '99+' : n}</Text>
            </View>
          )}
        </View>
        <Text style={{ color, fontSize: 11, fontWeight: '700', marginTop: 1 }} numberOfLines={1}>{tb.label}</Text>
      </Pressable>
    );
  };

  return (
    <View style={[styles.bar, { backgroundColor: t.card, borderTopColor: t.border, paddingBottom: Math.max(insets.bottom, 6) }]}>
      {item(TABS[0])}
      {item(TABS[1])}
      <View style={styles.tab}>
        <Pressable
          onPress={() => openDo(false)}
          onLongPress={() => openDo(true)}
          delayLongPress={350}
          accessibilityRole="button"
          accessibilityLabel="도로시에게 묻기 · 길게 누르면 바로 말하기"
          style={({ pressed }) => [styles.dbtn, { backgroundColor: t.accent, borderColor: t.card, transform: [{ scale: pressed ? 0.95 : 1 }] }]}
        >
          <Text style={{ color: t.accentText, fontSize: 20, fontWeight: '800' }}>도</Text>
        </Pressable>
      </View>
      {item(TABS[2])}
      {item(TABS[3])}
    </View>
  );
}

/** 대화창 머리줄: 시트 손잡이 · 화면 기준 칩(✕로 일반 대화) · 업데이트 칩 · 닫기. 아래로 끌어도 닫힌다. */
function ChatSheetHeader() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const scope = useChatScope();
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dy > 10 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
        onPanResponderRelease: (_, g) => {
          if (g.dy > 60) goBackOrHome();
        },
      }),
    [],
  );
  return (
    <View {...pan.panHandlers} style={[styles.sheetHead, { paddingTop: insets.top + 6, backgroundColor: t.bg, borderBottomColor: t.border }]}>
      <View style={[styles.grab, { backgroundColor: t.border }]} />
      <View style={styles.sheetRow}>
        {scope ? (
          <Pressable
            onPress={() => {
              tap();
              setChatScope(null);
            }}
            accessibilityLabel={`${scope.label} — 누르면 화면 기준을 빼고 일반 대화`}
            style={[styles.scopeChip, { backgroundColor: t.accentSoft }]}
          >
            <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>{scope.label}</Text>
            <Icon name="x" size={14} color={t.accent} />
          </Pressable>
        ) : (
          <View style={styles.titleRow}>
            <View style={[styles.dmark, { backgroundColor: t.accent }]}>
              <Text style={{ color: t.accentText, fontSize: 11, fontWeight: '800' }}>도</Text>
            </View>
            <Text style={{ color: t.text, fontSize: 17, fontWeight: '800' }}>도로시</Text>
          </View>
        )}
        <View style={{ flex: 1 }} />
        <UpdateChip />
        <Pressable onPress={goBackOrHome} hitSlop={10} accessibilityLabel="대화창 닫기" style={[styles.close, { borderColor: t.border }]}>
          <Text style={{ color: t.text, fontSize: 13, fontWeight: '700' }}>닫기 ⌄</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function CNavigator() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  // 탭 바의 빨간 숫자가 탭을 열기 전에도 맞게: 앱을 열 때와 다시 앞으로 올 때 받아 둔다(자주는 안 받음).
  useEffect(() => {
    refreshAllC();
    const sub = RNAppState.addEventListener('change', (s) => {
      if (s === 'active') refreshAllC();
    });
    return () => sub.remove();
  }, []);

  return (
    <Tabs
      backBehavior="history"
      tabBar={(props) => <CTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: theme.bg },
        headerTitleStyle: { color: theme.text, fontWeight: '800', fontSize: 18, letterSpacing: -0.3 },
        headerShadowVisible: false,
        headerLeft: () => <BackButton />,
        sceneStyle: { backgroundColor: theme.bg },
      }}
      // 대화창을 닫고 다른 화면으로 오면 '화면 기준'을 지운다(카메라는 대화 중이라 그대로).
      screenListeners={({ route }) => ({
        focus: () => {
          if (!NO_TABBAR.has(route.name)) setChatScope(null);
        },
      })}
    >
      {/* index는 화물 탭으로 보내는 리다이렉트. 반드시 첫 번째, 화물 탭은 두 번째(뒤로 가기에 index가 안 남게). */}
      <Tabs.Screen name="index" options={{ headerShown: false }} />
      <Tabs.Screen name="c-cargo" options={{ title: '화물', headerShown: false }} />
      <Tabs.Screen name="c-money" options={{ title: '돈', headerShown: false }} />
      <Tabs.Screen name="c-contact" options={{ title: '연락', headerShown: false }} />
      <Tabs.Screen name="c-agenda" options={{ title: '일정', headerShown: false }} />
      {/* 대화창엔 아래 탭이 없으니, 입력창이 안드로이드 내비게이션 바에 안 가리게 그만큼 띄운다.
          lazy: false — 대화 화면이 앱을 열 때부터 떠 있어야 '공유 → 도로시'(chat.tsx의 watchShares)가 바로 받아 대화창을 연다. */}
      <Tabs.Screen
        name="chat"
        options={{ title: '도로시', lazy: false, header: () => <ChatSheetHeader />, sceneStyle: { backgroundColor: theme.bg, paddingBottom: insets.bottom } }}
      />
      <Tabs.Screen name="camera" options={{ headerShown: false }} />
      <Tabs.Screen name="meeting" options={{ headerShown: false }} />
      <Tabs.Screen name="meetings" options={{ title: '회의 기록' }} />
      <Tabs.Screen name="watches" options={{ title: '예약·감시' }} />
      <Tabs.Screen name="shipments" options={{ title: '화물 목록' }} />
      <Tabs.Screen name="shipment" options={{ title: '화물 상세' }} />
      <Tabs.Screen name="finance" options={{ title: '자금 · 손익' }} />
      <Tabs.Screen name="account" options={{ title: '계좌 상세' }} />
      <Tabs.Screen name="receivables" options={{ title: '미수금' }} />
      <Tabs.Screen name="schedule" options={{ title: '출항 스케줄' }} />
      <Tabs.Screen name="tasks" options={{ title: '할 일' }} />
      <Tabs.Screen name="memory" options={{ title: '기억' }} />
      <Tabs.Screen name="journal" options={{ title: '여행 일지' }} />
      <Tabs.Screen name="today" options={{ title: '오늘' }} />
      <Tabs.Screen name="company" options={{ title: '회사 현황' }} />
      <Tabs.Screen name="settings" options={{ title: '설정' }} />
      <Tabs.Screen name="expenses" options={{ title: '내 지출 기록' }} />
      <Tabs.Screen name="documents" options={{ title: '내 견적·인보이스' }} />
      <Tabs.Screen name="feedback" options={{ title: '개발 요청 · 건의' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'flex-end', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', minHeight: 48 },
  badge: { position: 'absolute', top: -5, left: 15, minWidth: 18, height: 18, borderRadius: 9, borderWidth: 1.5, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 10, fontWeight: '800' },
  dbtn: { width: 58, height: 58, borderRadius: 29, borderWidth: 4, alignItems: 'center', justifyContent: 'center', marginTop: -26, marginBottom: 2, elevation: 4 },
  sheetHead: { borderBottomWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: 0 },
  grab: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 4 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 8, paddingTop: 2 },
  scopeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingLeft: 12, paddingRight: 9, paddingVertical: 6, flexShrink: 1, maxWidth: '68%' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dmark: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  close: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 11, paddingVertical: 6 },
});
