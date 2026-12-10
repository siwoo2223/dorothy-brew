import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View, Pressable } from 'react-native';

import { Body, Card } from '../components/ui';
import { ImageBlock } from '../components/ImageBlock';
import { companyConfigured, fetchCompanyPhotos, fetchCompanyQuote, loadCompanyConfig } from '../lib/company';
import { boxLabel, money } from '../lib/homeSummary';
import { useTheme } from '../lib/theme';

type Quote = { kind: 'ok'; currency: string; total: number | null; paid: number | null; outstanding: number | null; basis: string } | { kind: 'none' | 'error'; note: string };

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** 회사 서버 mode=quote 답 → 화면에 보일 금액(한 화물은 한 통화. 다른 통화와 더하지 않는다). */
function readQuote(raw: string): Quote {
  const d = JSON.parse(raw) as Record<string, unknown>;
  if (d.ok === false) return { kind: 'error', note: String(d.error ?? '금액을 불러오지 못했어요.') };
  if (d.found !== true) return { kind: 'none', note: String(d.message ?? '금액을 계산하지 못했어요(단가 미설정일 수 있음).') };
  const currency = typeof d.currency === 'string' && d.currency ? d.currency : '';
  if (!currency) return { kind: 'none', note: '통화가 없어 금액을 보여 드릴 수 없어요.' };
  return { kind: 'ok', currency, total: num(d.total), paid: num(d.paid_amount), outstanding: num(d.outstanding), basis: typeof d.basis === 'string' ? d.basis : '' };
}

/**
 * One shipment's detail + its intake photos. Opened by tapping a row in the shipment list. Basic
 * fields come through params (instant); photos are fetched from the server (dorothy_photos.php).
 */
export default function ShipmentDetail() {
  const t = useTheme();
  const navigation = useNavigation();
  const p = useLocalSearchParams<{
    no?: string; customer?: string; voyage?: string; status?: string; days?: string;
    items?: string; boxes?: string; lines?: string; cbm?: string; weight?: string; unpaid?: string;
  }>();
  const no = p.no || '';

  const [photos, setPhotos] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: no || '화물 상세' });
  }, [navigation, no]);

  const load = useCallback(async () => {
    setLoading(true);
    setNote('');
    await loadCompanyConfig().catch(() => {});
    if (!companyConfigured() || !no) {
      setLoading(false);
      return;
    }
    // 금액(영수증 계산기와 같은 서버 계산)은 사진과 따로 — 한쪽이 실패해도 다른 쪽은 보인다.
    fetchCompanyQuote(no)
      .then((raw) => setQuote(readQuote(raw)))
      .catch((e) => setQuote({ kind: 'error', note: `금액을 불러오지 못했어요: ${e instanceof Error ? e.message : String(e)}` }));
    try {
      const d = JSON.parse(await fetchCompanyPhotos(no)) as { photos?: { url?: unknown }[]; found?: boolean };
      const urls = Array.isArray(d.photos) ? d.photos.map((x) => (typeof x.url === 'string' ? x.url : '')).filter(Boolean) : [];
      setPhotos(urls);
      if (urls.length === 0) setNote(d.found === false ? '해당 조회번호를 찾지 못했어요.' : '등록된 입고 사진이 없어요.');
    } catch {
      setNote('사진을 불러오지 못했어요. 당겨서 다시 시도해 주세요.');
    } finally {
      setLoading(false);
    }
  }, [no]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const line = (label: string, value?: string) =>
    value ? (
      <View style={styles.row}>
        <Text style={{ color: t.subtext, fontSize: 13, width: 72 }}>{label}</Text>
        <Text style={{ color: t.text, fontSize: 15, flex: 1 }}>{value}</Text>
      </View>
    ) : null;

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={t.accent} />}
    >
      <Card>
        <Text style={{ color: t.text, fontSize: 20, fontWeight: '800' }}>{no || '화물'}</Text>
        {line('고객', p.customer)}
        {/* 이 고객의 미수·다른 화물·회신·통화를 한 화면에. */}
        {p.customer ? (
          <Pressable onPress={() => router.navigate({ pathname: '/customer', params: { name: p.customer! } })} hitSlop={6} style={{ marginLeft: 72 }}>
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>거래처 한 장 ›</Text>
          </Pressable>
        ) : null}
        {line('항차', p.voyage)}
        {line('상태', p.status ? `${p.status}${p.days ? ` · ${p.days}일째` : ''}` : undefined)}
        {line('품목', p.items)}
        {line('수량', [p.boxes ? boxLabel(Number(p.boxes) || 0, p.lines && Number.isFinite(Number(p.lines)) ? Number(p.lines) : null) : '', p.cbm ? `${p.cbm} CBM` : '', p.weight ? `${p.weight} kg` : ''].filter(Boolean).join(' · ') || undefined)}
        {p.unpaid === '1' && <Text style={{ color: t.danger, fontSize: 13, fontWeight: '700', marginTop: 4 }}>💰 배송완료인데 입금 기록 0 — 미수 확인 필요</Text>}
      </Card>

      <Text style={[styles.section, { color: t.text }]}>📷 입고 사진</Text>
      {loading && photos.length === 0 ? (
        <View style={{ paddingVertical: 20 }}><ActivityIndicator color={t.accent} /></View>
      ) : photos.length > 0 ? (
        <ImageBlock urls={photos} caption={`${no} 입고 사진 ${photos.length}장`} />
      ) : (
        <Body muted>{note || '등록된 사진이 없어요.'}</Body>
      )}

      <Text style={[styles.section, { color: t.text }]}>💵 금액</Text>
      {quote == null ? (
        loading ? <View style={{ paddingVertical: 12 }}><ActivityIndicator color={t.accent} /></View> : <Body muted>{companyConfigured() ? '금액을 불러오지 못했어요.' : '회사 서버를 연결하면 금액이 보여요.'}</Body>
      ) : quote.kind === 'ok' ? (
        <Card>
          {line('청구', quote.total != null ? money({ currency: quote.currency, amount: quote.total }) : '없음')}
          {line('입금', quote.paid != null ? money({ currency: quote.currency, amount: quote.paid }) : '없음')}
          {line('미수', quote.outstanding != null ? money({ currency: quote.currency, amount: quote.outstanding }) : '없음')}
          {!!quote.basis && <Text style={{ color: t.subtext, fontSize: 12, marginTop: 6 }}>{quote.basis}</Text>}
        </Card>
      ) : (
        <Body muted>{quote.note}</Body>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 6 },
  section: { fontSize: 15, fontWeight: '800', letterSpacing: -0.2, marginTop: 4 },
});
