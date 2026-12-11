import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';

/**
 * B 화면의 오른쪽 위 메뉴(아래 탭 대신): 앱의 모든 화면을 여기서 연다. 화면 어디서든 openFeedMenu()로
 * 열고, 앱에 하나만 있는 <FeedMenuHost/>가 시트를 그린다. 숫자는 이 폰에 저장된 값만(지어내지 않음).
 */
let openNow = false;
const listeners = new Set<(open: boolean) => void>();
function setOpen(open: boolean) {
  openNow = open;
  listeners.forEach((fn) => fn(open));
}
export function openFeedMenu() {
  setOpen(true);
}
export function closeFeedMenu() {
  setOpen(false);
}

type Item = { icon: string; label: string; href: Href; count?: (s: ReturnType<typeof useStore>['state']) => number };
const GROUPS: { title: string; items: Item[] }[] = [
  {
    title: '',
    items: [
      { icon: '☀️', label: '오늘', href: '/today' },
      { icon: '💬', label: '대화', href: '/chat' },
      { icon: '🔭', label: '둘러보기', href: '/explore' },
    ],
  },
  {
    title: '회사',
    items: [
      { icon: '🏢', label: '회사', href: '/company' },
      { icon: '📦', label: '화물 목록', href: { pathname: '/shipments', params: { status: '', code: '', filter: '', title: '화물 목록' } } },
      { icon: '🧾', label: '미수금', href: '/receivables' },
      { icon: '💰', label: '자금·손익', href: '/finance' },
      { icon: '🚢', label: '출항 스케줄', href: '/schedule' },
    ],
  },
  {
    title: '내 것',
    items: [
      { icon: '✅', label: '할 일', href: '/tasks', count: (s) => s.tasks.filter((x) => !x.done).length },
      { icon: '🧠', label: '기억', href: '/memory', count: (s) => s.memories.length },
      { icon: '🎙️', label: '회의 녹음', href: '/meeting' },
      { icon: '📝', label: '회의 기록', href: '/meetings' },
      { icon: '📔', label: '여행 일지', href: '/journal' },
      { icon: '📄', label: '내 견적·인보이스', href: '/documents' },
      { icon: '🧾', label: '내 지출', href: '/expenses' },
      { icon: '🔌', label: '앱·서비스 연결', href: '/connections' },
      { icon: '⚙️', label: '설정', href: '/settings' },
    ],
  },
];

/** 머리줄 오른쪽 ☰ 버튼. */
export function FeedMenuButton({ style }: { style?: object }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={openFeedMenu}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel="메뉴 열기"
      style={({ pressed }) => [styles.iconBtn, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.75 : 1 }, style]}
    >
      <Text style={{ color: t.text, fontSize: 18, fontWeight: '700', marginTop: -1 }}>☰</Text>
    </Pressable>
  );
}

/** 앱에 하나만 둔다(B 내비게이터 안). 안드로이드 뒤로 가기·바깥 누르기로 닫힌다. */
export function FeedMenuHost() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { state } = useStore();
  const [open, setOpenState] = useState(openNow);
  useEffect(() => {
    listeners.add(setOpenState);
    return () => {
      listeners.delete(setOpenState);
    };
  }, []);

  const go = (href: Href) => {
    closeFeedMenu();
    router.navigate(href);
  };

  return (
    <Modal visible={open} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={closeFeedMenu}>
      <View style={styles.wrap}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeFeedMenu} accessibilityLabel="메뉴 닫기" />
        <View
          style={[
            styles.sheet,
            { backgroundColor: t.card, borderColor: t.border, marginTop: insets.top + 8, marginBottom: insets.bottom + 8, maxWidth: 340 },
          ]}
        >
          <View style={styles.head}>
            <Text style={{ color: t.text, fontSize: 17, fontWeight: '800', flex: 1 }}>도로시</Text>
            <Pressable onPress={closeFeedMenu} hitSlop={10} accessibilityLabel="닫기" style={[styles.close, { borderColor: t.border }]}>
              <Text style={{ color: t.subtext, fontSize: 15, fontWeight: '800' }}>✕</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 6 }}>
            {GROUPS.map((g, gi) => (
              <View key={g.title || `g${gi}`} style={gi > 0 ? { marginTop: 10 } : undefined}>
                {!!g.title && <Text style={[styles.group, { color: t.subtext }]}>{g.title}</Text>}
                {g.items.map((it) => {
                  const n = it.count ? it.count(state) : 0;
                  return (
                    <Pressable
                      key={it.label}
                      onPress={() => go(it.href)}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? t.accentSoft : 'transparent' }]}
                    >
                      <Text style={styles.icon}>{it.icon}</Text>
                      <Text style={{ color: t.text, fontSize: 15, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                        {it.label}
                      </Text>
                      {n > 0 && <Text style={{ color: t.subtext, fontSize: 13, fontWeight: '700' }}>{n}</Text>}
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'flex-end', paddingHorizontal: 12 },
  sheet: { width: '88%', flexShrink: 1, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingTop: 12, paddingBottom: 6 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, marginBottom: 6 },
  close: { width: 32, height: 32, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  group: { fontSize: 12, fontWeight: '800', paddingHorizontal: 10, paddingTop: 4, paddingBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, minHeight: 46, borderRadius: 12 },
  icon: { fontSize: 18, width: 26, textAlign: 'center' },
  iconBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
});
