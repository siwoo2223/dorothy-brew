import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Card, Input, Title } from './ui';
import { companyConfigured, fetchCompanyQuotePreview } from '../lib/company';
import { compareServerTable, type ServerTable } from '../lib/quickQuote';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import type { PricingProfile } from '../lib/types';

type RowText = { customer: string; cbm: string; kg: string; fcl: string };

const toText = (p: PricingProfile) => ({
  cbmOnce: String(p.cbmOnce || ''), kgOnce: String(p.kgOnce || ''),
  cbmRegular: String(p.cbmRegular || ''), kgRegular: String(p.kgRegular || ''),
  exportDecl: String(p.exportDecl || ''), koreaPickup: String(p.koreaPickup || ''),
  phDelivery: String(p.phDelivery || ''), fclKrw: String(p.fclKrw || ''),
  vatKoreaPct: String(p.vatKoreaPct), vatPhPct: String(p.vatPhPct),
  note: p.note,
});
const rowsText = (p: PricingProfile): RowText[] =>
  (p.customerRates ?? []).map((r) => ({ customer: r.customer, cbm: String(r.cbm || ''), kg: String(r.kg || ''), fcl: String(r.fcl || '') }));

/**
 * 즉석 견적용 단가. 기본값은 전부 0(미설정 — 공개 저장소라 실제 단가는 코드에 없다). 여기서 넣거나, 도로시에게
 * 말하면(set_quote_rates → 확인 카드) 이 폰에만 저장된다. 회사 서버가 연결돼 있으면 KF 기본 요금표를 옆에 보여
 * 주고 다른 값을 표시한다(읽기 전용).
 */
export function PricingCard() {
  const { state } = useStore();
  // 말로 바꾼 단가(확인 카드 저장)가 들어오면 칸도 새 값으로(저장값이 바뀌면 폼을 새로 그림).
  return <PricingForm key={JSON.stringify(state.pricing)} p={state.pricing} />;
}

function PricingForm({ p }: { p: PricingProfile }) {
  const t = useTheme();
  const { actions } = useStore();
  const [v, setV] = useState(() => toText(p));
  const [fclVat, setFclVat] = useState(!!p.fclVatIncluded);
  const [rows, setRows] = useState<RowText[]>(() => rowsText(p));
  const [server, setServer] = useState<ServerTable | null>(null);
  const [serverNote, setServerNote] = useState('');

  useEffect(() => {
    if (!companyConfigured()) return;
    let alive = true;
    (async () => {
      try {
        // 거래처 없이 물으면 서버는 기본 요금표로 계산하고 쓴 단가를 돌려준다.
        const [dry, frozen, air] = await Promise.all([
          fetchCompanyQuotePreview({ kind: 'dry', cbm: 1, kg: 1 }),
          fetchCompanyQuotePreview({ kind: 'frozen', kg: 1 }).catch(() => null),
          fetchCompanyQuotePreview({ kind: 'air', kg: 1 }).catch(() => null),
        ]);
        if (!alive) return;
        setServer({
          dryKg: dry.rates?.per_kg ?? null,
          dryCbm: dry.rates?.per_cbm ?? null,
          dryCurrency: dry.rates?.currency ?? 'KRW',
          frozenKg: frozen?.rates?.per_kg ?? null,
          airKg: air?.rates?.per_kg ?? null,
          asOf: dry.as_of ?? '',
        });
      } catch (e) {
        if (alive) setServerNote(`회사 서버 요금표를 못 불러왔어요 — ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const num = (s: string) => Math.max(0, Math.round(Number(s.replace(/[^0-9.]/g, '')) || 0));
  const set = (k: keyof typeof v) => (text: string) => setV((prev) => ({ ...prev, [k]: text }));
  const setRow = (i: number, k: keyof RowText) => (text: string) => setRows((l) => l.map((r, j) => (j === i ? { ...r, [k]: text } : r)));

  const save = () => {
    const next: PricingProfile = {
      cbmOnce: num(v.cbmOnce), kgOnce: num(v.kgOnce),
      cbmRegular: num(v.cbmRegular), kgRegular: num(v.kgRegular),
      exportDecl: num(v.exportDecl), koreaPickup: num(v.koreaPickup),
      phDelivery: num(v.phDelivery),
      vatKoreaPct: num(v.vatKoreaPct), vatPhPct: num(v.vatPhPct),
      note: v.note.trim(),
      fclKrw: num(v.fclKrw),
      fclVatIncluded: fclVat,
      customerRates: rows
        .map((r) => ({ customer: r.customer.trim(), cbm: num(r.cbm), kg: num(r.kg), fcl: num(r.fcl) }))
        .filter((r) => r.customer && (r.cbm || r.kg || r.fcl)),
    };
    actions.setPricing(next);
    Alert.alert('저장됨', '이 폰에 저장했어요. 이제 "세부 20CBM 화장품 견적"처럼 말하면 도로시가 계산해요.');
  };

  const unset = !p.cbmOnce && !p.kgOnce && !p.cbmRegular && !p.kgRegular && !p.fclKrw && !(p.customerRates ?? []).length;

  const field = (label: string, k: keyof typeof v, unit: string) => (
    <View key={k} style={styles.field}>
      <Text style={[styles.lab, { color: t.subtext }]}>{label}</Text>
      <View style={styles.inRow}>
        <Input value={v[k]} onChangeText={set(k)} keyboardType="numeric" placeholder="미설정" style={{ flex: 1, paddingVertical: 9 }} />
        <Text style={{ color: t.subtext, fontSize: 13, width: 34 }}>{unit}</Text>
      </View>
    </View>
  );

  const cmp = server ? compareServerTable(p, server) : [];

  return (
    <Card>
      <Title>⚡ 즉석 견적 단가</Title>
      {unset ? (
        <Text style={{ color: t.danger, fontSize: 14, lineHeight: 20, fontWeight: '700' }}>
          아직 단가가 없어요. 아래에 넣거나, 도로시에게 &quot;일회성 CBM당 ○○원, kg당 ○○원으로 저장해&quot;처럼 말해 주세요(확인 카드에서 저장을 눌러야 바뀌어요). 넣기 전까지 폰 단가 견적은 &apos;단가 미설정&apos;으로 나와요.
        </Text>
      ) : (
        <Body muted>도로시에게 &quot;세부 20CBM 화장품 견적&quot;처럼 말하면 계산해 줘요. 회사 서버가 연결돼 있으면 KF 요금표(고객 계약단가)를 먼저 써요. 단가는 이 폰에만 저장돼요.</Body>
      )}

      {(server || serverNote) && (
        <View style={[styles.box, { borderColor: t.border, backgroundColor: t.bg }]}>
          <Text style={[styles.group, { color: t.text, marginTop: 0 }]}>KF 서버 기본 요금표 (읽기 전용)</Text>
          {serverNote ? (
            <Text style={{ color: t.subtext, fontSize: 12 }}>{serverNote}</Text>
          ) : (
            <>
              {cmp.map((r) => (
                <Text key={r.label} style={{ color: r.differs ? t.danger : t.text, fontSize: 13, lineHeight: 19 }}>
                  {r.label}: 서버 {r.server}
                  {r.phone != null ? ` · 폰 ${r.phone}` : ''}
                  {r.differs ? '  ← 다름' : ''}
                </Text>
              ))}
              <Text style={{ color: t.subtext, fontSize: 11 }}>
                거래처를 말하면 서버는 그 거래처 계약단가로 계산해요. 어느 값이 맞는지 정해 주세요.{server?.asOf ? ` (${server.asOf} 기준)` : ''}
              </Text>
            </>
          )}
        </View>
      )}

      <Text style={[styles.group, { color: t.text }]}>해상운임 (W/M — CBM·kg 중 큰 값)</Text>
      <View style={styles.grid}>
        {field('일회성 · CBM당', 'cbmOnce', '원')}
        {field('일회성 · kg당', 'kgOnce', '원')}
        {field('정기 · CBM당', 'cbmRegular', '원')}
        {field('정기 · kg당', 'kgRegular', '원')}
      </View>

      <Text style={[styles.group, { color: t.text }]}>FCL (컨테이너 통째)</Text>
      <View style={styles.grid}>
        {field('FCL 1대', 'fclKrw', '원')}
        <View style={styles.field}>
          <Text style={[styles.lab, { color: t.subtext }]}>부가세</Text>
          <View style={styles.inRow}>
            {([false, true] as const).map((inc) => (
              <Pressable
                key={String(inc)}
                onPress={() => setFclVat(inc)}
                accessibilityRole="button"
                style={[styles.chip, { borderColor: fclVat === inc ? t.accent : t.border, backgroundColor: fclVat === inc ? t.accentSoft : t.bg }]}
              >
                <Text style={{ color: fclVat === inc ? t.accent : t.subtext, fontSize: 13, fontWeight: '700' }}>{inc ? '포함' : '별도'}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>

      <Text style={[styles.group, { color: t.text }]}>부대비용</Text>
      <View style={styles.grid}>
        {field('면장(수출신고)', 'exportDecl', '원')}
        {field('한국 픽업비', 'koreaPickup', '원')}
        {field('현지 배송비(기본)', 'phDelivery', '페소')}
      </View>

      <Text style={[styles.group, { color: t.text }]}>부가세율</Text>
      <View style={styles.grid}>
        {field('한국', 'vatKoreaPct', '%')}
        {field('필리핀', 'vatPhPct', '%')}
      </View>

      <Text style={[styles.group, { color: t.text }]}>거래처별 단가 (비운 칸은 표준 단가)</Text>
      {rows.map((r, i) => (
        <View key={i} style={[styles.box, { borderColor: t.border }]}>
          <View style={styles.inRow}>
            <Input value={r.customer} onChangeText={setRow(i, 'customer')} placeholder="거래처 이름" style={{ flex: 1, paddingVertical: 8 }} />
            <Pressable onPress={() => setRows((l) => l.filter((_, j) => j !== i))} hitSlop={8} accessibilityRole="button" accessibilityLabel="이 거래처 단가 지우기">
              <Text style={{ color: t.danger, fontSize: 13, fontWeight: '700' }}>지우기</Text>
            </Pressable>
          </View>
          <View style={styles.inRow}>
            <Input value={r.cbm} onChangeText={setRow(i, 'cbm')} keyboardType="numeric" placeholder="CBM당 원" style={styles.small} />
            <Input value={r.kg} onChangeText={setRow(i, 'kg')} keyboardType="numeric" placeholder="kg당 원" style={styles.small} />
            <Input value={r.fcl} onChangeText={setRow(i, 'fcl')} keyboardType="numeric" placeholder="FCL 원" style={styles.small} />
          </View>
        </View>
      ))}
      <Pressable onPress={() => setRows((l) => [...l, { customer: '', cbm: '', kg: '', fcl: '' }])} hitSlop={6} accessibilityRole="button">
        <Text style={{ color: t.accent, fontSize: 14, fontWeight: '700' }}>＋ 거래처 단가 추가</Text>
      </Pressable>

      <Text style={[styles.lab, { color: t.subtext, marginTop: 6 }]}>메모(유의사항 등)</Text>
      <Input value={v.note} onChangeText={set('note')} placeholder="예: 상·하차 인부 별도, 관세·세금 실비" multiline style={{ minHeight: 54, textAlignVertical: 'top' }} />

      <Button label="단가 저장" onPress={save} />
    </Card>
  );
}

const styles = StyleSheet.create({
  group: { fontSize: 13, fontWeight: '800', marginTop: 10, marginBottom: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  field: { width: '47%', gap: 2 },
  inRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  lab: { fontSize: 12, fontWeight: '600' },
  box: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 10, gap: 6 },
  chip: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  small: { flex: 1, paddingVertical: 8, fontSize: 13 },
});
