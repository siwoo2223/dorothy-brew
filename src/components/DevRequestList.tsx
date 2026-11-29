import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Body, Card, Title } from './ui';
import { cachedDevRequests, fetchDevRequests, retryDevRequest, STATUS_TONE, type DevRequestRow } from '../lib/devRequest';
import { useTheme } from '../lib/theme';

/** "11/29" (요청 올린 날, 기기 시간). */
function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * '내 요청': 사장님이 보낸 개발 요청과 진행 상황(접수됨 · 작업 중 · 검토 대기 · 반영됨(빌드 N)).
 * 열면 마지막으로 받아 둔 목록을 먼저 보여 주고, GitHub에서 새로 받아 바꾼다. 줄을 누르면 GitHub에서 연다.
 * refreshKey 가 바뀌면(방금 요청을 보냄) 다시 받아 온다.
 */
export function DevRequestList({ refreshKey = 0 }: { refreshKey?: number }) {
  const t = useTheme();
  const [rows, setRows] = useState<DevRequestRow[] | null>(null);
  const [at, setAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRows(await fetchDevRequests());
      setAt(new Date().toISOString());
    } catch (e) {
      setError(e instanceof Error ? e.message : '불러오지 못했어요.');
    } finally {
      setLoading(false);
    }
  }, []);

  // 마지막으로 받아 둔 목록을 먼저 보여 주고, 이어서 새로 받아 온다(상태는 기다린 뒤에만 바꾼다).
  useEffect(() => {
    let alive = true;
    (async () => {
      const c = await cachedDevRequests().catch(() => null);
      if (!alive) return;
      if (c) {
        setRows((cur) => cur ?? c.rows);
        setAt((cur) => cur || c.at);
      }
      await refresh();
    })();
    return () => {
      alive = false;
    };
  }, [refresh, refreshKey]);

  const retry = (r: DevRequestRow) => {
    Alert.alert('다시 시도할까요?', `#${r.number} 요청을 AI 개발자에게 다시 맡겨요.`, [
      { text: '취소', style: 'cancel' },
      {
        text: '다시 시도',
        onPress: async () => {
          setRetrying(r.number);
          try {
            await retryDevRequest(r.number);
            await refresh();
          } catch (e) {
            Alert.alert('다시 시도하지 못했어요', e instanceof Error ? e.message : String(e));
          } finally {
            setRetrying(null);
          }
        },
      },
    ]);
  };

  const toneColor = (key: string) => {
    const tone = STATUS_TONE[key] ?? 'plain';
    return tone === 'good' ? t.accent : tone === 'warn' ? t.warn : tone === 'busy' ? t.text : t.subtext;
  };

  return (
    <Card>
      <View style={styles.head}>
        <Title>📋 내 요청</Title>
        <Pressable onPress={refresh} disabled={loading} hitSlop={10} accessibilityRole="button" accessibilityLabel="새로고침">
          {loading ? <ActivityIndicator size="small" /> : <Text style={{ color: t.accent, fontSize: 14, fontWeight: '700' }}>새로고침</Text>}
        </Pressable>
      </View>
      {!!error && <Body muted>{error}</Body>}
      {rows && rows.length === 0 && !loading && !error && <Body muted>아직 보낸 요청이 없어요.</Body>}
      {!rows && loading && <Body muted>불러오는 중…</Body>}
      {(rows ?? []).map((r) => (
        <View key={r.number} style={[styles.row, { borderColor: t.border }]}>
          <Pressable
            onPress={() => Linking.openURL(r.prUrl ?? r.url).catch(() => {})}
            accessibilityRole="link"
            accessibilityLabel={`요청 ${r.number}, ${r.status.label}`}
            style={{ gap: 3 }}
          >
            <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }} numberOfLines={2}>
              {r.title}
            </Text>
            <Text style={{ color: toneColor(r.status.key), fontSize: 13, fontWeight: '700' }}>
              {r.status.label}
              <Text style={{ color: t.subtext, fontWeight: '400' }}>{`  ·  #${r.number}${shortDate(r.createdAt) ? ` · ${shortDate(r.createdAt)}` : ''}`}</Text>
            </Text>
          </Pressable>
          {r.status.key === 'shipped' && r.status.needsUpdate ? (
            <Pressable onPress={() => router.navigate('/settings')} hitSlop={6} accessibilityRole="button">
              <Text style={{ color: t.accent, fontSize: 13, fontWeight: '800' }}>⬇️ 업데이트 받기 (빌드 {r.status.build})</Text>
            </Pressable>
          ) : null}
          {r.status.key === 'needsKey' ? (
            <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 17 }}>
              저장소 Settings → Secrets → Actions에 ANTHROPIC_API_KEY(또는 CLAUDE_CODE_OAUTH_TOKEN)를 넣은 뒤 다시 시도해 주세요.
            </Text>
          ) : null}
          {r.status.key === 'needsKey' || r.status.key === 'failed' || r.status.key === 'noChange' ? (
            <Pressable onPress={() => retry(r)} disabled={retrying === r.number} hitSlop={6} accessibilityRole="button">
              <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700', opacity: retrying === r.number ? 0.5 : 1 }}>
                {retrying === r.number ? '맡기는 중…' : '↻ 다시 시도'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {!!at && rows && rows.length > 0 && (
        <Text style={{ color: t.subtext, fontSize: 11 }}>
          {`확인: ${new Date(at).getMonth() + 1}/${new Date(at).getDate()} ${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')} · 누르면 GitHub에서 열려요`}
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 6 },
});
