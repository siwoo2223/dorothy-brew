import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body } from '../components/ui';
import { CompanyChangeLog } from '../components/CompanyChangeLog';
import { clearActivity, filterOf, groupByManilaDay, readActivity, type ActivityEntry, type ActivityFilter, type ActivityKind } from '../lib/activityLog';
import { openTurn } from '../lib/citeLink';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';

const FILTERS: { key: ActivityFilter; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'sent', label: '보낸 것' },
  { key: 'made', label: '만든 것·지운 것' },
  { key: 'bg', label: '백그라운드' },
];

const ICON: Record<ActivityKind, string> = {
  sent: '📤',
  cancelled: '✋',
  calendar: '📅',
  task: '✅',
  memory: '🧠',
  devRequest: '🛠️',
  bg: '🌙',
  telegram: '✈️',
  call: '📞',
  other: '📝',
};

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
function dayLabel(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00+08:00`);
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const yest = new Date(Date.now() - 86_400_000 + 8 * 3600_000).toISOString().slice(0, 10);
  const base = `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))} (${WEEK[new Date(d.getTime() + 8 * 3600_000).getUTCDay()]})`;
  return ymd === today ? `오늘 · ${base}` : ymd === yest ? `어제 · ${base}` : base;
}
const hm = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(11, 16);

/**
 * 도로시가 한 일: 확인 카드로 보낸 것·안 보낸 것, 만든·지운 할 일·기억·일정, 전화·문자 앱을 연 것.
 * 이 폰에 최근 500건(드라이브 백업에도 들어감). 대화에서 한 일이면 눌러서 그 대화로 간다.
 */
export default function ActivityScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const router = useRouter();
  const { state } = useStore();
  const [list, setList] = useState<ActivityEntry[]>([]);
  const [filter, setFilter] = useState<ActivityFilter>('all');

  useLayoutEffect(() => {
    navigation.setOptions({ title: '도로시가 한 일' });
  }, [navigation]);

  useFocusEffect(
    useCallback(() => {
      readActivity().then(setList).catch(() => setList([]));
    }, []),
  );

  const shown = filter === 'all' ? list : list.filter((e) => filterOf(e.kind) === filter);
  const groups = groupByManilaDay(shown);

  const clear = () =>
    Alert.alert('기록을 지울까요?', '이 폰의 \'도로시가 한 일\' 기록만 지워요. 보낸 메시지·할 일은 그대로예요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '지우기',
        style: 'destructive',
        onPress: () => {
          clearActivity().then(() => setList([])).catch(() => {});
        },
      },
    ]);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Body muted>
        도로시가 이 폰에서 한 일을 적어 둬요(최근 500건). 남에게 보내는 건 늘 사장님이 카드에서 눌렀을 때만이에요. 백그라운드 일(알림·백업)은 설정 → 비서 준비 상태에서 볼 수 있어요.
      </Body>
      <View style={styles.chips}>
        {FILTERS.map((f) => (
          <Pressable
            key={f.key}
            onPress={() => setFilter(f.key)}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === f.key }}
            style={[styles.chip, { borderColor: filter === f.key ? t.accent : t.border, backgroundColor: filter === f.key ? t.accentSoft : t.card }]}
          >
            <Text style={{ color: filter === f.key ? t.accent : t.text, fontSize: 13, fontWeight: '700' }}>{f.label}</Text>
          </Pressable>
        ))}
      </View>
      {groups.length === 0 ? (
        <Body muted>{list.length ? '이 종류의 기록이 없어요.' : '아직 기록이 없어요. 도로시가 보내거나 저장하면 여기에 남아요.'}</Body>
      ) : (
        groups.map((g) => (
          <View key={g.day} style={{ gap: 6 }}>
            <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700', marginTop: 8 }}>{dayLabel(g.day)}</Text>
            <View style={[styles.listCard, { backgroundColor: t.card, borderColor: t.border }]}>
              {g.items.map((e, i) => (
                <Pressable
                  key={e.id}
                  disabled={!e.turnId}
                  onPress={() => e.turnId && openTurn(e.turnId, state.chat, () => router.navigate('/chat'))}
                  style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}
                >
                  <Text style={{ fontSize: 15, width: 24 }}>{ICON[e.kind] ?? '•'}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }} numberOfLines={3}>{e.what}</Text>
                    <Text style={{ color: t.subtext, fontSize: 11 }}>
                      {hm(e.at)}
                      {e.to ? ` · ${e.to}` : ''}
                      {e.turnId ? ' · 눌러서 대화 보기' : ''}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        ))
      )}
      <CompanyChangeLog />
      {list.length > 0 && (
        <Pressable onPress={clear} hitSlop={8} style={{ alignSelf: 'center', marginTop: 16 }}>
          <Text style={{ color: t.subtext, fontSize: 12 }}>기록 지우기</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8, paddingBottom: 48 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  listCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12 },
  row: { flexDirection: 'row', gap: 8, paddingVertical: 10, alignItems: 'flex-start' },
});
