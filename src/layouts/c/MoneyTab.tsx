import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { financeBrief, money, receivablesBrief, type Money } from '../../lib/homeSummary';
import { CCard, CHeader, cStyles, Muted, SectionHead, TodayLine, useCTheme } from './ui';
import { overdueCustomers, publishScope, refreshC, useCData } from './data';

const CURS = [
  { code: 'PHP', title: '₱ 페소' },
  { code: 'KRW', title: '₩ 원화' },
];
const pick = (list: Money[], cur: string) => list.find((m) => m.currency === cur) ?? null;

/**
 * 돈 탭: 받을 돈(₱·₩ 따로) · 오래된 미수 · 이번 달 매출/지출(통화별). 숫자는 회사 서버(미수금 계산,
 * dorothy_finance.php)에서 온 것만 쓴다. ₱와 ₩는 절대 더하지 않는다. 못 받으면 '못 불러왔어요'.
 */
export default function MoneyTab() {
  const t = useCTheme();
  const router = useRouter();
  const { money: slice } = useCData();
  const m = slice.data;
  const rcv = m?.rcv.kind === 'ok' ? m.rcv.data : null;
  const fin = m?.fin ?? null;

  useFocusEffect(
    useCallback(() => {
      refreshC('money');
    }, []),
  );

  const oldest = useMemo(() => (rcv ? [...rcv.customers].sort((a, b) => b.oldestDays - a.oldestDays).slice(0, 6) : []), [rcv]);
  const late = overdueCustomers(m);

  const todayText =
    slice.state === 'off'
      ? '회사 서버 연결 전이에요 · 설정에서 연결해 주세요'
      : !m
        ? slice.state === 'error'
          ? '돈 숫자를 못 불러왔어요 · 당겨서 다시'
          : '불러오는 중…'
        : rcv
          ? late
            ? `30일 넘게 못 받은 곳 ${late}곳 · 가장 오래된 것 ${oldest[0]?.oldestDays ?? 0}일`
            : rcv.customers.length
              ? `받을 돈 ${rcv.customers.length}곳 · 30일 넘은 곳은 없어요`
              : '받을 돈이 없어요'
          : m.rcv.kind === 'old_server'
            ? '회사 서버를 업데이트하면 받을 돈이 보여요'
            : '받을 돈을 못 불러왔어요';

  useEffect(() => {
    if (!m) return;
    const lines = [`[오늘] ${todayText}`];
    if (rcv) lines.push(receivablesBrief(rcv, 12));
    if (fin) lines.push(financeBrief(fin, { months: false }));
    publishScope('money', rcv ? `받을 돈 ${rcv.customers.length}곳` : '', lines);
  }, [m, rcv, fin, todayText]);

  const goRcv = () => router.navigate('/receivables');
  const goFin = () => router.navigate('/finance');

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CHeader title="돈" />
      <TodayLine text={todayText} danger={!!late} />
      <ScrollView
        contentContainerStyle={cStyles.scroll}
        refreshControl={<RefreshControl refreshing={slice.loading} onRefresh={() => refreshC('money', true)} tintColor={t.accent} colors={[t.accent]} />}
      >
        {slice.state === 'off' ? (
          <CCard onPress={() => router.navigate('/settings')}>
            <Text style={[cStyles.title, { color: t.text }]}>회사 서버가 아직 연결되지 않았어요</Text>
            <Muted>설정 → 회사 현황 연결에서 주소와 키를 넣으면 받을 돈과 장부가 여기 보여요. ›</Muted>
          </CCard>
        ) : !m ? (
          slice.state === 'error' ? <Muted>돈 숫자를 못 불러왔어요. 아래로 당겨서 다시 불러와 주세요.</Muted> : <ActivityIndicator style={{ marginTop: 30 }} color={t.accent} />
        ) : (
          <>
            {slice.state === 'error' && <Muted>새로 못 불러와서 조금 전 값을 보여 드려요.</Muted>}
            <SectionHead title="받을 돈 · ₱와 ₩는 따로" more="미수금 전체" onMore={goRcv} />
            {rcv ? (
              <View style={styles.cols}>
                {CURS.map((c) => {
                  const tot = rcv.totals.find((x) => x.currency === c.code);
                  return (
                    <Pressable
                      key={c.code}
                      onPress={goRcv}
                      style={({ pressed }) => [styles.col, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
                    >
                      <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>{c.title}</Text>
                      <Text style={{ color: t.subtext, fontSize: 12 }}>받을 돈</Text>
                      <Text style={[styles.amt, { color: tot ? t.text : t.subtext }]} numberOfLines={1} adjustsFontSizeToFit>
                        {tot ? money({ currency: c.code, amount: tot.aging.total }) : '없음'}
                      </Text>
                      {tot ? <Text style={{ color: t.subtext, fontSize: 11 }}>{tot.aging.count}건</Text> : null}
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <CCard onPress={goRcv}>
                <Muted>{m.rcv.kind === 'old_server' ? '회사 서버를 업데이트하면 고객별 받을 돈이 보여요.' : '받을 돈을 못 불러왔어요. 당겨서 다시 시도해 주세요.'}</Muted>
              </CCard>
            )}

            {rcv && oldest.length > 0 && (
              <>
                <SectionHead title="오래된 순" />
                <CCard style={{ paddingVertical: 2 }}>
                  {oldest.map((c, i) => (
                    <Pressable
                      key={c.customerId}
                      onPress={goRcv}
                      style={({ pressed }) => [styles.mlRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }, { opacity: pressed ? 0.8 : 1 }]}
                    >
                      <View style={[styles.dot, { backgroundColor: c.oldestDays > 60 ? t.danger : c.oldestDays > 30 ? t.warn : t.accent }]} />
                      <Text style={{ color: t.text, fontSize: 14, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>{c.name || `고객 ${c.customerId}`}</Text>
                      <Text style={{ color: t.subtext, fontSize: 12 }}>{c.oldestDays}일</Text>
                      <View style={{ flex: 1, alignItems: 'flex-end' }}>
                        {c.byCurrency.map((x) => (
                          <Text key={x.currency} style={{ color: t.text, fontSize: 14, fontWeight: '800' }}>{money({ currency: x.currency, amount: x.aging.total })}</Text>
                        ))}
                      </View>
                    </Pressable>
                  ))}
                </CCard>
              </>
            )}

            <SectionHead title={`이번 달 매출 · 지출${fin?.month ? ` (${fin.month})` : ''}`} more="자금 · 손익" onMore={goFin} />
            {fin ? (
              <View style={styles.cols}>
                {CURS.map((c) => {
                  const rev = pick(fin.revenue, c.code);
                  const exp = pick(fin.expense, c.code);
                  return (
                    <Pressable
                      key={c.code}
                      onPress={goFin}
                      style={({ pressed }) => [styles.col, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
                    >
                      <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>{c.title}</Text>
                      <Text style={{ color: t.subtext, fontSize: 12 }}>매출</Text>
                      <Text style={[styles.amtSm, { color: rev ? t.text : t.subtext }]} numberOfLines={1} adjustsFontSizeToFit>{rev ? money(rev) : '없음'}</Text>
                      <Text style={{ color: t.subtext, fontSize: 12, marginTop: 4 }}>지출</Text>
                      <Text style={[styles.amtSm, { color: exp ? t.text : t.subtext }]} numberOfLines={1} adjustsFontSizeToFit>{exp ? money(exp) : '없음'}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <CCard onPress={goFin}>
                <Muted>이번 달 장부 숫자를 못 불러왔어요. 당겨서 다시 시도해 주세요.</Muted>
              </CCard>
            )}
            <Muted>숫자는 회사 서버에서 바로 읽은 값이에요. 누르면 자세한 화면이 열려요.</Muted>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  cols: { flexDirection: 'row', gap: 8 },
  col: { flex: 1, minWidth: 0, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10 },
  amt: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3, marginTop: 2 },
  amtSm: { fontSize: 15, fontWeight: '800', letterSpacing: -0.2 },
  mlRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
