import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Card, Title } from '../components/ui';
import { companyConfigured } from '../lib/company';
import { useTheme, type Theme } from '../lib/theme';
import { describeSchedule, groupWatches, listWatches, shortWhen, watchAction, watchHistory, type Watch, type WatchList } from '../lib/watches';

/**
 * 예약·감시 (wave4 PB · P1): 회사 서버에 있는 감시('바뀌면 알려줘')와 예약 실행('매주 금 9시 ~정리')을 한 번 / 반복 /
 * 감시 / 멈춤으로 나눠 보여 준다. 만들기는 대화에서 말로(도로시가 add_watch). 여기서는 멈춤·다시·지우기·지금 확인·기록.
 * 읽기·알림만 한다 — 고객에게 보내는 것은 없다.
 */
export default function Watches() {
  const t = useTheme();
  const [data, setData] = useState<WatchList | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [open, setOpen] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    if (!companyConfigured()) {
      setError('회사 서버가 연결돼 있어야 해요(설정 → 회사 현황 연결).');
      return;
    }
    setLoading(true);
    try {
      setData(await listWatches());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const act = async (w: Watch, a: 'pause' | 'resume' | 'delete' | 'check') => {
    setBusyId(w.id);
    try {
      const r = await watchAction(w.id, a);
      if (!r.ok) Alert.alert('못 했어요', r.message ?? '알 수 없는 오류');
      else if (a === 'check') {
        setOpen((o) => ({ ...o, [w.id]: r.changed ? `지금 확인: 바뀜\n${(r.lines ?? []).join('\n')}\n(알림은 서버가 다음 확인 때 보내요)` : '지금 확인: 바뀐 것 없음' }));
      } else await load();
    } catch (e) {
      Alert.alert('못 했어요', e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const history = async (w: Watch) => {
    if (open[w.id]) {
      setOpen((o) => {
        const n = { ...o };
        delete n[w.id];
        return n;
      });
      return;
    }
    setBusyId(w.id);
    try {
      const runs = await watchHistory(w.id);
      const text = runs.length ? runs.slice(0, 10).map((r) => `${shortWhen(r.ran_at)} ${r.changed ? '● ' : ''}${r.summary.split('\n')[0].slice(0, 100)}`).join('\n') : '아직 확인 기록이 없어요.';
      setOpen((o) => ({ ...o, [w.id]: text }));
    } catch (e) {
      setOpen((o) => ({ ...o, [w.id]: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = (w: Watch) =>
    Alert.alert('지울까요?', `${w.label}\n기록도 함께 지워져요.`, [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => act(w, 'delete') },
    ]);

  const g = groupWatches(data?.watches ?? []);
  const sections: { title: string; items: Watch[] }[] = [
    { title: '👀 감시 (바뀌면 알림)', items: g.watch },
    { title: '🔁 반복 예약', items: g.repeat },
    { title: '⏰ 한 번 예약', items: g.once },
    { title: '⏸ 멈춤', items: g.paused },
  ];

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <Card>
        <Title>예약·감시</Title>
        <Body muted>
          대화에서 말로 만들어요. 예: “FROZEN17 ETA 바뀌면 알려줘”, “매주 금요일 9시에 다음 주 부킹 정리해 줘”. 바뀐 것만 대화와 알림으로 알려 드리고, 고객에게는
          아무것도 보내지 않아요.
        </Body>
        <Body muted>
          서버가 약 1시간마다(서버 자동 작업이 도는 낮 시간) 확인해서 바로 알리지는 못해요. 밤 {data?.quiet ?? '22:00~07:00'}에는 텔레그램 알림을 미뤄요.
          {data && !data.runReady ? '\n예약 실행(정리해서 보내기)은 도로시 텔레그램이 연결돼 있어야 해요 — 지금은 감시만 돼요.' : ''}
        </Body>
      </Card>
      {!!error && (
        <Card>
          <Text style={{ color: t.danger, fontSize: 14 }}>{error}</Text>
        </Card>
      )}
      {!data && !error && <ActivityIndicator color={t.accent} />}
      {data && !data.watches.length && (
        <Card>
          <Body muted>아직 없어요.</Body>
        </Card>
      )}
      {sections
        .filter((s) => s.items.length)
        .map((s) => (
          <Card key={s.title}>
            <Title>
              {s.title} ({s.items.length})
            </Title>
            {s.items.map((w) => (
              <WatchRow key={w.id} t={t} w={w} busy={busyId === w.id} extra={open[w.id]} onAct={(a) => (a === 'delete' ? confirmDelete(w) : act(w, a))} onHistory={() => history(w)} />
            ))}
          </Card>
        ))}
    </ScrollView>
  );
}

function WatchRow({
  t,
  w,
  busy,
  extra,
  onAct,
  onHistory,
}: {
  t: Theme;
  w: Watch;
  busy: boolean;
  extra?: string;
  onAct: (a: 'pause' | 'resume' | 'delete' | 'check') => void;
  onHistory: () => void;
}) {
  const sub = [
    w.kind_label,
    describeSchedule(w),
    w.next_run_at && !w.paused ? `다음 ${shortWhen(w.next_run_at)}` : '',
    w.last_checked_at ? `마지막 확인 ${shortWhen(w.last_checked_at)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[styles.row, { borderColor: t.border }]}>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>{w.label}</Text>
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>{sub}</Text>
      {!!w.prompt && <Text style={{ color: t.subtext, fontSize: 12 }}>물을 말: {w.prompt}</Text>}
      {!!w.last_result && <Text style={{ color: t.text, fontSize: 13, lineHeight: 19 }}>최근 결과: {w.last_result.split('\n').slice(0, 3).join(' / ')}</Text>}
      {!!extra && (
        <Text selectable style={{ color: t.text, fontSize: 12, lineHeight: 18, marginTop: 4 }}>
          {extra}
        </Text>
      )}
      <View style={styles.btns}>
        {busy ? (
          <ActivityIndicator size="small" color={t.accent} />
        ) : (
          <>
            {w.paused ? <Small t={t} label="다시 켜기" onPress={() => onAct('resume')} /> : <Small t={t} label="멈춤" onPress={() => onAct('pause')} />}
            {w.kind !== 'run' && !w.paused && <Small t={t} label="지금 확인" onPress={() => onAct('check')} />}
            <Small t={t} label={extra ? '접기' : '기록'} onPress={onHistory} />
            <Small t={t} label="지우기" danger onPress={() => onAct('delete')} />
          </>
        )}
      </View>
    </View>
  );
}

function Small({ t, label, onPress, danger }: { t: Theme; label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} style={({ pressed }) => [styles.small, { backgroundColor: t.accentSoft, opacity: pressed ? 0.7 : 1 }]}>
      <Text style={{ color: danger ? t.danger : t.accent, fontSize: 13, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, gap: 3 },
  btns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  small: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
});
