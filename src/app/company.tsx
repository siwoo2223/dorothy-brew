import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Card, Title } from '../components/ui';
import { Chart } from '../components/Chart';
import { companyConfigured, loadCompanyConfig } from '../lib/company';
import { companyDashboard, companyReceivables, Dashboard, money, ReceivablesResult } from '../lib/homeSummary';
import { useTheme } from '../lib/theme';

type Shortcut = { icon: string; label: string; nav: { pathname: string; params?: Record<string, string> } };

/** Quick entries — each opens a dedicated page with the server's exact numbers (none sends a chat). */
const SHORTCUTS: Shortcut[] = [
  { icon: '🚢', label: '출항 스케줄', nav: { pathname: '/schedule' } },
  { icon: '💰', label: '자금 · 손익', nav: { pathname: '/finance' } },
  { icon: '🧾', label: '미수금', nav: { pathname: '/receivables' } },
  { icon: '📅', label: '이번 달 손익', nav: { pathname: '/finance', params: { focus: 'net' } } },
];

export default function Company() {
  const t = useTheme();
  const router = useRouter();
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [rcv, setRcv] = useState<ReceivablesResult | null>(null);

  const load = useCallback(async () => {
    await loadCompanyConfig().catch(() => {});
    if (!companyConfigured()) {
      setConfigured(false);
      setLoading(false);
      return;
    }
    setConfigured(true);
    const d = await companyDashboard().catch(() => null);
    setDash(d);
    setLoading(false);
    // Exact receivables come after the dashboard (the server computes every receipt), reusing a recent answer.
    companyReceivables().then(setRcv).catch(() => setRcv({ kind: 'error' }));
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load]),
  );

  const rcvOk = rcv?.kind === 'ok' ? rcv.data : null;
  // Once exact receivables are wired, the "입금 기록 0원" count row is redundant — the card below has the amounts.
  const attention = (dash?.attention ?? []).filter((it) => !(rcvOk && it.filter === 'unpaid'));
  const over90 = rcvOk ? rcvOk.customers.filter((c) => c.byCurrency.some((x) => x.aging.b90 > 0.005)).length : 0;

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={t.accent} />}
    >
      {!configured ? (
        <Card>
          <Title>🏢 회사 현황</Title>
          <Body muted>아직 회사 서버가 연결되지 않았어요. 설정 → 회사·구글에서 주소와 키를 넣어 주세요.</Body>
          <Pressable onPress={() => router.navigate('/settings')} style={[styles.cta, { backgroundColor: t.accent }]}>
            <Text style={{ color: t.accentText, fontWeight: '700' }}>설정으로 가기</Text>
          </Pressable>
        </Card>
      ) : (
        <>
          {/* 상태별 건수 그래프 + 눌러서 상세 목록 */}
          {loading && !dash ? (
            <Card><ActivityIndicator color={t.accent} /><Body muted>회사 현황을 불러오는 중…</Body></Card>
          ) : dash && dash.statuses.length > 0 ? (
            <>
              <Chart spec={{ type: 'bar', title: '🏢 화물 상태별 건수', data: dash.statuses }} />
              <Text style={{ color: t.subtext, fontSize: 12, paddingHorizontal: 4 }}>상태를 누르면 그 화물 목록(상세)이 열려요 ›</Text>
              <View style={styles.shortcuts}>
                {dash.statuses.map((s) => (
                  <Pressable
                    key={s.label}
                    onPress={() => router.navigate({ pathname: '/shipments', params: { status: s.label, title: `${s.label} 화물 (${s.value}건)` } })}
                    style={({ pressed }) => [styles.statusChip, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.8 : 1 }]}
                  >
                    <Text style={{ color: t.text, fontSize: 13, fontWeight: '700' }}>{s.label}</Text>
                    <Text style={{ color: t.accent, fontSize: 13, fontWeight: '800' }}>{s.value}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : (
            <Card>
              <Title>🏢 화물 상태</Title>
              <Body muted>상태별 건수를 읽지 못했어요. 아래로 당겨서 다시 불러와 주세요.</Body>
            </Card>
          )}

          {/* 자금·손익은 통화(₱/₩)를 섞으면 안 되므로 전용 페이지(정확한 서버 수치)로 안내 */}
          <Pressable
            onPress={() => router.navigate('/finance')}
            style={({ pressed }) => [styles.listCard, { backgroundColor: t.accentSoft, borderColor: t.accent, opacity: pressed ? 0.85 : 1 }]}
          >
            <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 2 }}>
              <Text style={{ color: t.accent, fontSize: 15, fontWeight: '800' }}>💰 자금 · 손익 보기 ›</Text>
              <Text style={{ color: t.subtext, fontSize: 12 }}>현재 계좌별 잔액 + 이번 달 매출·입금·지출·손익 (₱·₩ 통화별, 회계 화면과 동일)</Text>
            </View>
          </Pressable>
          {/* 미수금: 고객별 정확한 금액(서버 계산) 전용 페이지 */}
          <Pressable
            onPress={() => router.navigate('/receivables')}
            style={({ pressed }) => [styles.listCard, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
          >
            <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '800' }}>🧾 미수금 (받을 돈) ›</Text>
              {rcvOk ? (
                <>
                  <Text style={{ color: t.text, fontSize: 14, fontWeight: '700' }}>
                    {rcvOk.totals.length ? rcvOk.totals.map((x) => money({ currency: x.currency, amount: x.aging.total })).join('  ·  ') : '받을 돈 없음'}
                  </Text>
                  <Text style={{ color: over90 ? t.danger : t.subtext, fontSize: 12 }}>
                    {`${rcvOk.customers.length}곳${over90 ? ` · 90일 넘은 곳 ${over90}곳` : ''}`}
                  </Text>
                </>
              ) : (
                <Text style={{ color: t.subtext, fontSize: 12 }}>
                  {rcv?.kind === 'old_server' ? '회사 서버를 업데이트하면 고객별 금액이 보여요' : '고객별 받을 돈 · 경과일 (₱·₩ 따로)'}
                </Text>
              )}
            </View>
          </Pressable>
          {dash && dash.next && (
            <Pressable
              disabled={!dash.nextCode}
              onPress={() => dash.nextCode && router.navigate({ pathname: '/shipments', params: { code: dash.nextCode, status: '', filter: '', title: `${dash.nextCode} 화물` } })}
              style={({ pressed }) => [styles.listCard, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={{ color: t.subtext, fontSize: 13, paddingHorizontal: 16, paddingVertical: 12 }}>🚢 다음 출항 · {dash.next}{dash.nextCode ? '  ›' : ''}</Text>
            </Pressable>
          )}

          {/* 오늘 챙길 화물 */}
          {attention.length > 0 && (
            <>
              <Text style={[styles.section, { color: t.text }]}>⚠️ 오늘 챙길 화물</Text>
              <View style={[styles.listCard, { backgroundColor: t.card, borderColor: t.border }]}>
                {attention.map((it, i) => (
                  <Pressable
                    key={it.title + i}
                    onPress={() => router.navigate({ pathname: '/shipments', params: { status: it.status ?? '', code: it.code ?? '', filter: it.filter ?? '', title: it.title } })}
                    style={({ pressed }) => [styles.row, { opacity: pressed ? 0.85 : 1 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{it.title}</Text>
                      {!!it.sub && <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={1}>{it.sub}</Text>}
                    </View>
                    <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>조회 ›</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}

          {/* 바로 가기 (모두 전용 페이지) */}
          <Text style={[styles.section, { color: t.text }]}>바로 가기</Text>
          <View style={styles.shortcuts}>
            {SHORTCUTS.map((s) => (
              <Pressable
                key={s.label}
                onPress={() => router.navigate(s.nav)}
                style={({ pressed }) => [styles.shortcut, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.8 : 1 }]}
              >
                <Text style={{ fontSize: 22 }}>{s.icon}</Text>
                <Text style={{ color: t.text, fontSize: 13, fontWeight: '700' }} numberOfLines={1}>{s.label}</Text>
              </Pressable>
            ))}
          </View>

          <Body muted>숫자는 회사 서버에서 바로 읽은 값이에요. 당겨서 새로고침할 수 있어요.</Body>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  cta: { borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 8 },
  metrics: { flexDirection: 'row', gap: 10 },
  metric: { flex: 1, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 4, justifyContent: 'center' },
  metricN: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  section: { fontSize: 15, fontWeight: '800', letterSpacing: -0.2, marginTop: 4, marginBottom: -4 },
  listCard: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  shortcut: { flexGrow: 1, flexBasis: '46%', borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 16, paddingHorizontal: 14, alignItems: 'center', gap: 8 },
  statusChip: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8 },
});
