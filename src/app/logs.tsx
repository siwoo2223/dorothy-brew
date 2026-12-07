import { useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Input } from '../components/ui';
import { companyConfigured } from '../lib/company';
import { flushServerLog, pendingLogCount, searchServerLog, shortAt, type LogItem } from '../lib/serverLog';
import { useTheme } from '../lib/theme';

const KINDS: { key: string; label: string }[] = [
  { key: '', label: '전체' },
  { key: 'bookingRelay', label: '예약 자동 전달' },
  { key: 'officeSend', label: 'PC 카톡' },
  { key: 'companyWrite', label: '회사 자료 변경' },
  { key: 'bg.run', label: '백그라운드' },
];
const SOURCES: { key: string; label: string }[] = [
  { key: '', label: '모든 곳' },
  { key: 'app', label: '휴대폰' },
  { key: 'pc', label: '사무실 PC' },
  { key: 'server', label: '서버' },
];

/** 가장 최근 찾기 번호(늦게 온 옛 답이 새 답을 덮지 않게). */
let latestReq = 0;

/**
 * 기록 검색: 회사 서버 기록장(dorothy_log.php)을 낱말·종류·어디서로 찾는다(최신순, 마닐라 시각).
 * 기록은 지우지 않고 계속 쌓인다. 폰에 아직 못 올린 기록이 있으면 위에 몇 줄인지 보여 준다.
 */
export default function LogsScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [source, setSource] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [items, setItems] = useState<LogItem[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pending, setPending] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: '기록 검색' });
  }, [navigation]);

  const run = useCallback(
    async (more = false, over?: { kind?: string; source?: string; errorsOnly?: boolean }) => {
      if (!companyConfigured()) {
        setErr('회사 서버가 연결돼 있지 않아요. 설정 → 회사 현황 연결에서 주소와 토큰을 넣어 주세요.');
        return;
      }
      const id = ++latestReq;
      setBusy(true);
      setErr('');
      try {
        const k = over?.kind ?? kind;
        const s = over?.source ?? source;
        const eo = over?.errorsOnly ?? errorsOnly;
        const r = await searchServerLog({ q, kind: k, source: s, level: eo ? 'error' : '', limit: 50, beforeId: more ? next : null });
        if (id !== latestReq) return;
        setItems((old) => (more ? [...old, ...r.items] : r.items));
        setNext(r.nextBeforeId);
      } catch (e) {
        if (id === latestReq) setErr(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === latestReq) setBusy(false);
      }
    },
    [q, kind, source, errorsOnly, next],
  );

  useFocusEffect(
    useCallback(() => {
      // 폰에 쌓인 기록을 먼저 올리고 찾는다(방금 일어난 일도 보이게).
      flushServerLog()
        .then((f) => setPending(Math.max(0, f.left)))
        .catch(() => pendingLogCount().then(setPending).catch(() => {}))
        .finally(() => run(false));
      // 화면에 들어올 때 한 번만.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const chip = (active: boolean, label: string, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[styles.chip, { borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accentSoft : t.card }]}
    >
      <Text style={{ color: active ? t.accent : t.text, fontSize: 13, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Body muted>회사 서버에 지우지 않고 쌓아 둔 기록이에요(휴대폰 앱·사무실 PC·서버). 시각은 마닐라 기준이에요. 도로시에게 &quot;어제 예약 전달 왜 안 됐어?&quot;처럼 물어봐도 여기서 찾아 답해요.</Body>
      {pending > 0 && <Body muted>📤 아직 서버에 못 올린 기록 {pending}줄 — 인터넷이 되면 자동으로 올라가요.</Body>}
      <Input value={q} onChangeText={setQ} placeholder="찾을 낱말 (예: 실패, Manila office)" returnKeyType="search" onSubmitEditing={() => run(false)} />
      <View style={styles.chips}>
        {KINDS.map((k) =>
          chip(kind === k.key, k.label, () => {
            setKind(k.key);
            run(false, { kind: k.key });
          }),
        )}
      </View>
      <View style={styles.chips}>
        {SOURCES.map((s) =>
          chip(source === s.key, s.label, () => {
            setSource(s.key);
            run(false, { source: s.key });
          }),
        )}
        {chip(errorsOnly, '⚠️ 오류만', () => {
          setErrorsOnly(!errorsOnly);
          run(false, { errorsOnly: !errorsOnly });
        })}
      </View>
      <Button label={busy ? '찾는 중…' : '🔍 찾기'} onPress={() => run(false)} disabled={busy} />
      {!!err && <Text style={{ color: t.danger, fontSize: 14 }}>{err}</Text>}
      {busy && items.length === 0 ? (
        <ActivityIndicator style={{ marginTop: 16 }} />
      ) : items.length === 0 && !err ? (
        <Body muted>찾은 기록이 없어요.</Body>
      ) : (
        <View style={[styles.listCard, { backgroundColor: t.card, borderColor: t.border }]}>
          {items.map((i, n) => (
            <Pressable
              key={`${i.id}-${n}`}
              onPress={() => setOpen(open === i.id ? null : i.id)}
              style={[styles.row, n > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}
            >
              <Text style={{ color: i.level === 'error' ? t.danger : t.subtext, fontSize: 11 }}>
                {shortAt(i.at)} · {i.source === 'pc' ? '사무실 PC' : i.source === 'server' ? '서버' : '휴대폰'} · {i.kind}
                {i.level === 'error' ? ' · 오류' : i.level === 'warn' ? ' · 주의' : ''}
              </Text>
              <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }} numberOfLines={open === i.id ? undefined : 3}>
                {i.message}
              </Text>
              {open === i.id && i.data != null && (
                <Text style={{ color: t.subtext, fontSize: 12 }} selectable>
                  {JSON.stringify(i.data, null, 1)}
                </Text>
              )}
            </Pressable>
          ))}
        </View>
      )}
      {next != null && !busy && <Button label="더 오래된 기록 보기" variant="ghost" onPress={() => run(true)} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8, paddingBottom: 48 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  listCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12 },
  row: { paddingVertical: 10, gap: 2 },
});
