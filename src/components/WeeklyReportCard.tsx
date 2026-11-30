import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { cancelReceivablesWeekly, cancelWeeklyReport, receivablesWeekday, scheduleReceivablesWeekly, scheduleWeeklyReport } from '../lib/notifications';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Title } from './ui';

// expo weekday: 1=Sunday … 7=Saturday.
const DAYS: { label: string; value: number }[] = [
  { label: '월요일', value: 2 },
  { label: '금요일', value: 6 },
  { label: '일요일', value: 1 },
];

/** Weekly business review: pick a weekday for the 9am reminder, or generate it on demand. */
export function WeeklyReportCard() {
  const t = useTheme();
  const { state, actions } = useStore();
  // 주간 미수금 알림(기본 꺼짐): 요일은 이 폰에 따로 저장(notifications.ts).
  const [recvDay, setRecvDay] = useState<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      receivablesWeekday().then(setRecvDay).catch(() => {});
    }, []),
  );

  const setReceivablesDay = async (day: number | null) => {
    if (day === null) {
      await cancelReceivablesWeekly();
      setRecvDay(null);
      return;
    }
    if (await scheduleReceivablesWeekly(day, 9)) setRecvDay(day);
    else Alert.alert('알림 권한 필요', '휴대폰 설정에서 도로시의 알림을 허용해 주세요.');
  };

  const setDay = async (day: number | null) => {
    if (day === null) {
      await cancelWeeklyReport();
      actions.setWeeklyReportDay(null);
      return;
    }
    if (await scheduleWeeklyReport(day, 9)) actions.setWeeklyReportDay(day);
    else Alert.alert('알림 권한 필요', '휴대폰 설정에서 도로시의 알림을 허용해 주세요.');
  };

  return (
    <Card>
      <Title>주간 사업 리포트</Title>
      <Body muted>
        매주 지정한 요일 아침 9시에, 지난주 대비 변화(화물·고객 증감), 이번 달 매출·손익(₱·₩ 따로), 오래된 미수금, 다음 주 챙길 것을 정리해 알려줘요. 아래 버튼으로 지금 바로 볼 수도 있어요.
      </Body>
      <View style={styles.row}>
        {[{ label: '끄기', value: null as number | null }, ...DAYS].map((d) => {
          const active = state.weeklyReportDay === d.value;
          return (
            <Pressable
              key={String(d.value)}
              onPress={() => setDay(d.value)}
              style={[styles.pill, { borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' }]}
            >
              <Text style={{ color: active ? t.accentText : t.text }}>{d.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Button label="지금 리포트 보기" variant="ghost" onPress={() => router.navigate('/chat?weekly=1')} />
      <Body muted>주간 미수금 알림: 지정한 요일 아침 9시에 &apos;미수금 확인할 때예요&apos; 알림을 보내요. 누르면 미수금 화면이 오래된 순으로 열려요(알림 글에는 금액을 넣지 않아요 — 최신 금액은 화면에서).</Body>
      <View style={styles.row}>
        {[{ label: '끄기', value: null as number | null }, ...DAYS].map((d) => {
          const active = recvDay === d.value;
          return (
            <Pressable
              key={`r${String(d.value)}`}
              onPress={() => setReceivablesDay(d.value)}
              style={[styles.pill, { borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' }]}
            >
              <Text style={{ color: active ? t.accentText : t.text }}>{d.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
});
