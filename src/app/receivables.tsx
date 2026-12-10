import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Card, Title } from '../components/ui';
import { companyConfigured, loadCompanyConfig } from '../lib/company';
import {
  AGING_LABELS,
  companyReceivables,
  CurrencyAging,
  CustomerReceivable,
  money,
  Money,
  ReceivableItem,
  Receivables,
  ReceivablesResult,
} from '../lib/homeSummary';
import { Theme, useTheme } from '../lib/theme';

type Sort = 'amount' | 'oldest';
type Detail = { loading: boolean; items: ReceivableItem[]; failed: boolean };

const md = (iso: string) => (iso && iso.length >= 10 ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : iso);
const m = (currency: string, amount: number) => money({ currency, amount });
/** A storage/FCL/total line: '못 불러왔어요' when the server could not compute it, '없음' only for a real zero. */
const extraText = (list: Money[], failed: boolean) => (failed ? '못 불러왔어요' : list.length ? list.map(money).join(' · ') : '없음');

/** Bucket colors: older debt reads warmer. */
function bucketColor(t: Theme, key: 'b0' | 'b30' | 'b60' | 'b90'): string {
  return key === 'b90' ? t.danger : key === 'b60' ? t.warn : key === 'b30' ? t.accent : t.subtext;
}

/** Days → a color for "가장 오래된 것 N일". */
function ageColor(t: Theme, days: number): string {
  return days > 90 ? t.danger : days > 60 ? t.warn : t.subtext;
}

/**
 * 미수금(받을 돈): per currency totals with aging, then every customer who owes money, biggest first.
 * Tapping a customer opens their unpaid shipments right below; tapping a shipment opens its detail.
 * All amounts come from the company server (dorothy_finance.php?mode=receivables, the same rules as
 * the balance sheet). ₱ and ₩ are never added together. Refreshes every time the page opens.
 */
export default function ReceivablesScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const router = useRouter();
  const [res, setRes] = useState<ReceivablesResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [sort, setSort] = useState<Sort>('amount');
  const [open, setOpen] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, Detail>>({});
  const loadSeq = useRef(0);
  const openRef = useRef<number | null>(null);
  const loadedAt = useRef(0);

  useLayoutEffect(() => {
    navigation.setOptions({ title: '미수금' });
  }, [navigation]);

  /** Loads one customer's unpaid shipments into `details`. */
  const fetchDetail = useCallback(async (id: number) => {
    setDetails((d) => ({ ...d, [id]: { loading: true, items: [], failed: false } }));
    const r = await companyReceivables({ customerId: id });
    setDetails((d) => ({
      ...d,
      [id]: r.kind === 'ok' ? { loading: false, items: r.data.items, failed: false } : { loading: false, items: [], failed: true },
    }));
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    await loadCompanyConfig().catch(() => {});
    if (!companyConfigured()) {
      setConfigured(false);
      setLoading(false);
      return;
    }
    setConfigured(true);
    const r = await companyReceivables({ fresh: true });
    if (seq !== loadSeq.current) return; // a newer refresh already started
    setRes(r);
    setLoading(false);
    if (r.kind === 'ok') loadedAt.current = Date.now();
    // The numbers may have moved: drop old drill-downs and refresh the one that is open.
    setDetails({});
    if (openRef.current !== null) fetchDetail(openRef.current);
  }, [fetchDetail]);

  useFocusEffect(
    useCallback(() => {
      // Fresh numbers each time the page opens — but not again when coming straight back from a
      // shipment detail (under a minute), since the server recomputes every receipt.
      if (Date.now() - loadedAt.current > 60_000) load();
    }, [load]),
  );

  // 오늘 피드에서 고객 한 곳을 눌러 들어오면(?customer=id&sort=oldest) 그 고객을 펼쳐 둔다.
  const params = useLocalSearchParams<{ customer?: string; sort?: string }>();
  useFocusEffect(
    useCallback(() => {
      if (!params.customer && !params.sort) return;
      const id = Number(params.customer);
      if (params.sort === 'oldest' || params.sort === 'amount') setSort(params.sort);
      router.setParams({ customer: undefined, sort: undefined });
      if (!Number.isFinite(id) || id <= 0) return;
      openRef.current = id;
      setOpen(id);
      fetchDetail(id);
    }, [params.customer, params.sort, router, fetchDetail]),
  );

  const toggle = useCallback(
    (c: CustomerReceivable) => {
      if (open === c.customerId) {
        openRef.current = null;
        setOpen(null);
        return;
      }
      openRef.current = c.customerId;
      setOpen(c.customerId);
      const d = details[c.customerId];
      if (!d || d.failed) fetchDetail(c.customerId);
    },
    [open, details, fetchDetail],
  );

  const data: Receivables | null = res?.kind === 'ok' ? res.data : null;
  const customers = data
    ? sort === 'oldest'
      ? [...data.customers].sort((a, b) => b.oldestDays - a.oldestDays)
      : data.customers
    : [];

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={t.accent} />}
    >
      {!configured ? (
        <Card>
          <Title>🧾 미수금</Title>
          <Body muted>회사 서버가 아직 연결되지 않았어요. 설정 → 회사·구글에서 주소와 토큰을 넣어 주세요.</Body>
        </Card>
      ) : loading && !res ? (
        <Card>
          <ActivityIndicator color={t.accent} />
          <Body muted>영수증을 하나씩 계산하는 중이라 조금 걸려요…</Body>
        </Card>
      ) : res?.kind === 'old_server' ? (
        <Card>
          <Title>🧾 미수금</Title>
          <Body muted>회사 서버가 아직 고객별 미수금을 몰라요. 서버 업데이트가 끝나면 여기에 고객별 금액이 나와요.</Body>
          <Button
            label="입금 기록 0원인 배송완료 화물 보기"
            variant="ghost"
            onPress={() => router.navigate({ pathname: '/shipments', params: { status: '배송완료', filter: 'unpaid', title: '배송완료 · 입금 기록 0원' } })}
          />
        </Card>
      ) : !data ? (
        <Card>
          <Body muted>미수금을 불러오지 못했어요. 당겨서 다시 시도해 주세요.</Body>
        </Card>
      ) : (
        <>
          {/* 통화별 합계 + 경과일 구간 */}
          {data.totals.length === 0 ? (
            <Card>
              <Title>받을 돈이 없어요</Title>
              <Body muted>지금 서버 기준으로 남은 미수금이 없어요.</Body>
            </Card>
          ) : (
            data.totals.map((c) => <TotalCard key={c.currency} c={c} t={t} />)
          )}

          {customers.length > 0 && (
            <>
              <View style={styles.listHead}>
                <Text style={[styles.section, { color: t.text }]}>고객별 ({customers.length}곳)</Text>
                <View style={styles.sortRow}>
                  {(['amount', 'oldest'] as Sort[]).map((k) => (
                    <Pressable
                      key={k}
                      onPress={() => setSort(k)}
                      style={[styles.sortPill, { borderColor: sort === k ? t.accent : t.border, backgroundColor: sort === k ? t.accentSoft : 'transparent' }]}
                    >
                      <Text style={{ color: sort === k ? t.accent : t.subtext, fontSize: 12, fontWeight: '700' }}>{k === 'amount' ? '큰 순' : '오래된 순'}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <View style={[styles.listCard, { backgroundColor: t.card, borderColor: t.border }]}>
                {customers.map((c, i) => (
                  <View key={c.customerId} style={i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }}>
                    <Pressable onPress={() => toggle(c)} style={({ pressed }) => [styles.custRow, { opacity: pressed ? 0.85 : 1 }]}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>{c.name || `고객 ${c.customerId}`}</Text>
                        <Text style={{ color: ageColor(t, c.oldestDays), fontSize: 12 }}>
                          {c.oldestDays > 0 ? `가장 오래된 것 ${c.oldestDays}일` : '최근 건'}
                          {c.byCurrency.some((x) => x.aging.notArrived > 0.005) ? ' · 도착 전 포함' : ''}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 2 }}>
                        {c.byCurrency.map((x) => (
                          <Text key={x.currency} style={{ color: t.text, fontSize: 15, fontWeight: '800' }}>{m(x.currency, x.aging.total)}</Text>
                        ))}
                      </View>
                      <Text style={{ color: t.accent, fontSize: 14 }}>{open === c.customerId ? '˄' : '˅'}</Text>
                    </Pressable>
                    {open === c.customerId && c.name ? (
                      <Pressable onPress={() => router.navigate({ pathname: '/customer', params: { name: c.name } })} hitSlop={6} style={{ paddingHorizontal: 14, paddingBottom: 4 }}>
                        <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>거래처 한 장 (화물·회신·통화까지) ›</Text>
                      </Pressable>
                    ) : null}
                    {open === c.customerId && (
                      <CustomerDetail
                        c={c}
                        detail={details[c.customerId]}
                        t={t}
                        onShipment={(it) =>
                          router.navigate({
                            pathname: '/shipment',
                            params: { no: it.trackingNo, customer: c.name, voyage: it.voyageCode, status: it.status },
                          })
                        }
                      />
                    )}
                  </View>
                ))}
              </View>
            </>
          )}

          <Body muted>
            {`회사 서버가 실제 영수증 계산으로 낸 화물 미수금이에요. 경과일은 창고 도착일부터 세고, 아직 도착 전인 건은 0일로 쳐요. ₱와 ₩는 따로 보여드려요.`}
            {data.extra
              ? `\n보관료 미수 ${extraText(data.extra.storage, data.extra.storageMissing)} · FCL 미수 ${extraText(data.extra.fcl, data.extra.fclMissing)}\n전체(화물+보관료+FCL, 재무상태표 미수금과 같은 기준): ${extraText(data.extra.grandTotal, data.extra.grandTotalMissing)}`
              : ''}
            {data.unpriced > 0 ? `\n단가가 안 정해진 화물 ${data.unpriced}건은 금액을 못 내서 빠져 있어요.` : ''}
            {data.asOf ? `\n서버 기준 ${data.asOf.slice(5, 16).replace('-', '/')}` : ''}
          </Body>
        </>
      )}
    </ScrollView>
  );
}

/** One currency's total and its aging split (a bar plus one line per bucket). */
function TotalCard({ c, t }: { c: CurrencyAging; t: Theme }) {
  const total = c.aging.total > 0 ? c.aging.total : 1;
  const label = c.currency === 'PHP' ? '페소' : c.currency === 'KRW' ? '원화' : c.currency;
  return (
    <View style={[styles.totalCard, { backgroundColor: t.card, borderColor: t.border }]}>
      <Text style={{ color: t.subtext, fontSize: 13 }}>{label} 미수 합계 · {c.aging.count}건</Text>
      <Text style={[styles.totalN, { color: t.text }]}>{m(c.currency, c.aging.total)}</Text>
      <View style={[styles.bar, { backgroundColor: t.border }]}>
        {AGING_LABELS.map((b) =>
          c.aging[b.key] > 0.005 ? (
            <View key={b.key} style={{ flex: c.aging[b.key] / total, backgroundColor: bucketColor(t, b.key) }} />
          ) : null,
        )}
      </View>
      {AGING_LABELS.map((b) => (
        <View key={b.key} style={styles.bucketRow}>
          <View style={[styles.dot, { backgroundColor: bucketColor(t, b.key) }]} />
          <Text style={{ color: t.subtext, fontSize: 13, flex: 1 }}>{b.label}</Text>
          <Text style={{ color: b.key === 'b90' && c.aging.b90 > 0.005 ? t.danger : t.text, fontSize: 14, fontWeight: '700' }}>
            {c.aging[b.key] > 0.005 ? m(c.currency, c.aging[b.key]) : '—'}
          </Text>
        </View>
      ))}
      {c.aging.notArrived > 0.005 && (
        <Text style={{ color: t.subtext, fontSize: 12 }}>그중 아직 창고 도착 전 {m(c.currency, c.aging.notArrived)}</Text>
      )}
    </View>
  );
}

/** A customer's unpaid shipments, shown under their row. */
function CustomerDetail({ c, detail, t, onShipment }: { c: CustomerReceivable; detail?: Detail; t: Theme; onShipment: (it: ReceivableItem) => void }) {
  return (
    <View style={[styles.detail, { backgroundColor: t.bg, borderTopColor: t.border }]}>
      {c.byCurrency.map((x) => (
        <Text key={x.currency} style={{ color: t.subtext, fontSize: 12 }}>
          {AGING_LABELS.filter((b) => x.aging[b.key] > 0.005)
            .map((b) => `${b.label} ${m(x.currency, x.aging[b.key])}`)
            .join(' · ')}
        </Text>
      ))}
      {!detail || detail.loading ? (
        <ActivityIndicator color={t.accent} style={{ paddingVertical: 8 }} />
      ) : detail.failed ? (
        <Text style={{ color: t.subtext, fontSize: 13 }}>화물 내역을 불러오지 못했어요. 다시 눌러 주세요.</Text>
      ) : detail.items.length === 0 ? (
        <Text style={{ color: t.subtext, fontSize: 13 }}>남은 미수 화물이 없어요.</Text>
      ) : (
        detail.items.map((it) => (
          <Pressable
            key={it.shipmentId || it.trackingNo}
            onPress={() => onShipment(it)}
            style={({ pressed }) => [styles.itemRow, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 14, fontWeight: '700' }} numberOfLines={1}>{it.trackingNo}</Text>
              <Text style={{ color: it.arrived ? ageColor(t, it.ageDays) : t.subtext, fontSize: 12 }} numberOfLines={1}>
                {[it.voyageCode, it.status, it.arrived ? `도착 ${md(it.arrivalDate)} · ${it.ageDays}일` : '창고 도착 전'].filter(Boolean).join(' · ')}
              </Text>
              <Text style={{ color: t.subtext, fontSize: 11 }}>
                청구 {m(it.currency, it.total)} · 입금 {m(it.currency, it.paid)}
              </Text>
            </View>
            <Text style={{ color: t.text, fontSize: 14, fontWeight: '800' }}>{m(it.currency, it.outstanding)}</Text>
            <Text style={{ color: t.accent, fontSize: 13 }}> ›</Text>
          </Pressable>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  section: { fontSize: 15, fontWeight: '800', letterSpacing: -0.2 },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  sortRow: { flexDirection: 'row', gap: 6 },
  sortPill: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  totalCard: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 6 },
  totalN: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  bar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', marginVertical: 4 },
  bucketRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  listCard: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  custRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  detail: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
});
