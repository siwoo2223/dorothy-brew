/**
 * C 화면(업무별 공간) 공통 조각: 탭 머리줄(제목 · 업데이트 칩 · 프로필), '오늘' 한 줄, 구간 고르기,
 * 카드·칩·진행 단계, 선 아이콘. 색은 지금 앱 테마(theme.ts) 그대로이고, 시안의 '주의' 칩 색만 더했다.
 */
import { router } from 'expo-router';
import { ReactNode, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import { UpdateChip } from '../../components/AppStartJobs';
import { setChatScope } from '../../lib/chatScope';
import { useStore } from '../../lib/store';
import { Theme, useTheme } from '../../lib/theme';

export type CTheme = Theme & { warnSoft: string; warnInk: string };

/** 앱 테마 + 시안의 주의(노랑) 칩 색. */
export function useCTheme(): CTheme {
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  return { ...t, warnSoft: dark ? '#362D1C' : '#F7EDD9', warnInk: dark ? '#E6BC6E' : '#8A5A12' };
}

// ── 선 아이콘(시안과 같은 모양) ──
export type IconName = 'ship' | 'wallet' | 'chat' | 'cal' | 'x' | 'chev' | 'back';
export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  const sw = 1.9;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {name === 'ship' && <Path d="M3.5 14.5h17l-2.3 4.5H5.8zM6.5 14.5V9.5h11v5M10 9.5V6h4v3.5" stroke={color} strokeWidth={sw} strokeLinejoin="round" />}
      {name === 'wallet' && (
        <>
          <Rect x={3.5} y={6.5} width={17} height={12.5} rx={2.5} stroke={color} strokeWidth={sw} />
          <Path d="M15 12.8h5.5M6 6.5l8.5-2.5 1 2.5" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {name === 'chat' && (
        <Path d="M5 5.5h14a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1h-8l-4.5 3.5V16H5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1z" stroke={color} strokeWidth={sw} strokeLinejoin="round" />
      )}
      {name === 'cal' && (
        <>
          <Rect x={4} y={5.5} width={16} height={14} rx={2.5} stroke={color} strokeWidth={sw} />
          <Path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" stroke={color} strokeWidth={sw} strokeLinecap="round" />
        </>
      )}
      {name === 'x' && <Path d="m7 7 10 10M17 7 7 17" stroke={color} strokeWidth={2} strokeLinecap="round" />}
      {name === 'chev' && <Path d="m9.5 6 6 6-6 6" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
      {name === 'back' && <Path d="m14.5 6-6 6 6 6" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />}
    </Svg>
  );
}

/** 뒤로: 앞 화면이 있으면 거기로, 없으면(알림·위젯으로 바로 열림) 화물 탭으로. */
export function goBackOrHome() {
  if (router.canGoBack()) router.back();
  else router.navigate('/c-cargo');
}

/** 탭이 아닌 화면 머리줄 왼쪽의 ‹ (한 손으로 누르기 쉽게). 안드로이드 뒤로 가기와 같다. */
export function BackButton() {
  const t = useTheme();
  return (
    <Pressable onPress={goBackOrHome} hitSlop={10} accessibilityLabel="뒤로" style={{ paddingLeft: 10, paddingRight: 6, paddingVertical: 6 }}>
      <Icon name="back" size={24} color={t.text} />
    </Pressable>
  );
}

type MenuItem = { label: string; icon: string; go: () => void };
const MENU: MenuItem[] = [
  { label: '할 일 전체', icon: '✅', go: () => router.navigate('/tasks') },
  { label: '기억', icon: '🧠', go: () => router.navigate('/memory') },
  { label: '지난 대화', icon: '💬', go: () => { setChatScope(null); router.navigate('/chat'); } },
  { label: '회의 녹음', icon: '🎙️', go: () => router.navigate('/meeting') },
  { label: '회의 기록', icon: '📝', go: () => router.navigate('/meetings') },
  { label: '오늘 브리핑', icon: '☀️', go: () => router.navigate('/today') },
  { label: '회사 현황(그래프)', icon: '🏢', go: () => router.navigate('/company') },
  { label: '견적·인보이스', icon: '📄', go: () => router.navigate('/documents') },
  { label: '지출', icon: '🧾', go: () => router.navigate('/expenses') },
  { label: '일지', icon: '📔', go: () => router.navigate('/journal') },
  { label: '설정', icon: '⚙️', go: () => router.navigate('/settings') },
];

/** 오른쪽 위 프로필(동그라미 첫 글자). 누르면 기억·할 일·지난 대화·설정… 메뉴. */
function Avatar() {
  const t = useTheme();
  const { state } = useStore();
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const initial = (state.profile?.name ?? '').trim().slice(0, 1) || '사';
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={8}
        accessibilityLabel="내 메뉴 (기억·할 일·지난 대화·설정)"
        style={({ pressed }) => [styles.avatar, { backgroundColor: t.accentSoft, opacity: pressed ? 0.8 : 1 }]}
      >
        <Text style={{ color: t.accent, fontWeight: '800', fontSize: 14 }}>{initial}</Text>
      </Pressable>
      <MenuSheet visible={open} onClose={() => setOpen(false)} top={insets.top + 52} />
    </>
  );
}

function MenuSheet({ visible, onClose, top }: { visible: boolean; onClose: () => void; top: number }) {
  const t = useTheme();
  // 안드로이드 뒤로 가기로도 닫힌다(onRequestClose).
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.25)' }]} onPress={onClose} accessibilityLabel="메뉴 닫기" />
      <View style={[styles.menu, { top, backgroundColor: t.card, borderColor: t.border }]}>
        <ScrollView bounces={false}>
          {MENU.map((m, i) => (
            <Pressable
              key={m.label}
              onPress={() => {
                onClose();
                m.go();
              }}
              style={({ pressed }) => [styles.menuRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }, { opacity: pressed ? 0.7 : 1 }]}
            >
              <Text style={{ fontSize: 17, width: 26 }}>{m.icon}</Text>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '600', flex: 1 }}>{m.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** 탭 머리줄: 큰 제목 · (새 업데이트 있으면) 업데이트 칩 · 프로필. 상태바 높이만큼 내려 그린다. */
export function CHeader({ title }: { title: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.head, { paddingTop: insets.top + 6, backgroundColor: t.bg }]}>
      <Text style={[styles.headTitle, { color: t.text }]} numberOfLines={1}>{title}</Text>
      <UpdateChip />
      <Avatar />
    </View>
  );
}

/** 탭 맨 위 '오늘' 한 줄(그 일의 오늘 요약). */
export function TodayLine({ text, danger }: { text: string; danger?: boolean }) {
  const t = useTheme();
  return (
    <View style={[styles.today, { backgroundColor: t.accentSoft }]}>
      <Text style={{ color: t.accent, fontWeight: '800', fontSize: 13 }}>오늘</Text>
      <Text style={{ color: danger ? t.danger : t.text, fontSize: 13, flex: 1, lineHeight: 19 }}>{text}</Text>
    </View>
  );
}

/** 구간 고르기(전체/출항/통관…). 많으면 옆으로 밀어 본다. */
export function Segments({ items, value, onChange }: { items: { key: string; label: string; count?: number | null }[]; value: string; onChange: (k: string) => void }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={[styles.seg, { backgroundColor: t.card, borderColor: t.border }]}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable
            key={it.key}
            onPress={() => onChange(it.key)}
            accessibilityState={{ selected: on }}
            style={[styles.segBtn, on && { backgroundColor: t.text }]}
          >
            <Text style={{ color: on ? t.bg : t.subtext, fontSize: 13, fontWeight: '700' }}>
              {it.label}
              {it.count != null ? <Text style={{ fontWeight: '800' }}> {it.count}</Text> : null}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export type Tone = 'plain' | 'warn' | 'danger' | 'acc';
export function Chip({ text, tone = 'plain' }: { text: string; tone?: Tone }) {
  const t = useCTheme();
  const bg = tone === 'warn' ? t.warnSoft : tone === 'danger' ? t.dangerSoft : tone === 'acc' ? t.accentSoft : t.bg;
  const fg = tone === 'warn' ? t.warnInk : tone === 'danger' ? t.danger : tone === 'acc' ? t.accent : t.subtext;
  return (
    <View style={[styles.chip, { backgroundColor: bg, borderColor: tone === 'plain' ? t.border : 'transparent' }]}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '700' }} numberOfLines={1}>{text}</Text>
    </View>
  );
}

/** 흰 카드. onPress가 있으면 누를 수 있다. */
export function CCard({ children, onPress, style, label }: { children: ReactNode; onPress?: () => void; style?: ViewStyle; label?: string }) {
  const t = useTheme();
  const base = [styles.card, { backgroundColor: t.card, borderColor: t.border }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} style={({ pressed }) => [...base, { opacity: pressed ? 0.85 : 1 }]}>
      {children}
    </Pressable>
  );
}

/** 구역 제목 + 오른쪽 '전체 보기 ›'. */
export function SectionHead({ title, more, onMore }: { title: string; more?: string; onMore?: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.section}>
      <Text style={{ color: t.subtext, fontSize: 13, fontWeight: '800', flex: 1 }}>{title}</Text>
      {more && onMore ? (
        <Pressable onPress={onMore} hitSlop={10}>
          <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>{more} ›</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 진행 단계 막대: done개는 끝남(주황), 그다음 하나는 지금(노랑). */
export function Steps({ labels, done, current }: { labels: string[]; done: number; current: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: 3, marginTop: 4 }}>
      <View style={styles.steps}>
        {labels.map((l, i) => (
          <View key={l} style={[styles.step, { backgroundColor: i < done ? t.accent : i === done && current ? t.warn : t.border }]} />
        ))}
      </View>
      <View style={styles.steps}>
        {labels.map((l, i) => (
          <Text key={l} style={{ flex: 1, color: i === done && current ? t.text : t.subtext, fontSize: 11, fontWeight: i === done && current ? '700' : '400' }} numberOfLines={1}>
            {l}
          </Text>
        ))}
      </View>
    </View>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 19 }}>{children}</Text>;
}

export const cStyles = StyleSheet.create({
  scroll: { paddingHorizontal: 12, paddingBottom: 36, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '800', flexShrink: 1 },
});

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 16, paddingRight: 14, paddingBottom: 8 },
  headTitle: { fontSize: 24, fontWeight: '800', letterSpacing: -0.5, flex: 1 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  menu: { position: 'absolute', right: 12, width: 232, maxHeight: '75%', borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', elevation: 6 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 13 },
  today: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 12, marginBottom: 8, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  seg: { flexGrow: 1, flexDirection: 'row', gap: 3, marginHorizontal: 12, marginBottom: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 3 },
  segBtn: { flexGrow: 1, alignItems: 'center', borderRadius: 9, paddingVertical: 7, paddingHorizontal: 12 },
  chip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 2, flexShrink: 0, maxWidth: 170 },
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  section: { flexDirection: 'row', alignItems: 'center', marginTop: 8, marginBottom: 2, paddingHorizontal: 2 },
  steps: { flexDirection: 'row', gap: 4 },
  step: { flex: 1, height: 4, borderRadius: 2 },
});
