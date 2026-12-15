import { useNavigation } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Card, Input, Title } from '../components/ui';
import { amountText, dayText, man, reconText, statusText, type FixedGroup, type FixedItem, type FixedOverrides } from '../lib/fixedCost';
import { loadFixedCost, readOverrides, saveOverrides, type FixedView } from '../lib/fixedCostTask';
import { useTheme } from '../lib/theme';

const digits = (s: string) => Number(s.replace(/[^\d]/g, '')) || 0;

/** 월 고정지출: 한국 통장에서 매달 나가는 항목(이름·나가는 날·매달 금액·상태)과 이번 달 대조. 장부는 읽기만 한다. */
export default function FixedCostsScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const [view, setView] = useState<FixedView | null>(null);
  const [ov, setOv] = useState<FixedOverrides | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'fail'>('loading');
  const [open, setOpen] = useState('');
  const [amount, setAmount] = useState('');
  const [g, setG] = useState({ label: '', names: '', amount: '', day: '' });

  useLayoutEffect(() => { navigation.setOptions({ title: '월 고정지출' }); }, [navigation]);

  const show = useCallback((v: FixedView | null, o: FixedOverrides) => {
    setOv(o);
    setView(v);
    setState(v ? 'ok' : 'fail');
  }, []);
  const read = () => Promise.all([loadFixedCost().catch(() => null), readOverrides()]);
  const load = () => read().then(([v, o]) => show(v, o));

  useEffect(() => {
    let alive = true;
    Promise.all([loadFixedCost().catch(() => null), readOverrides()]).then(([v, o]) => {
      if (alive) show(v, o);
    });
    return () => {
      alive = false;
    };
  }, [show]);

  const apply = async (next: FixedOverrides) => {
    setOv(next);
    await saveOverrides(next).catch(() => {});
    await load();
  };

  const setOff = (item: FixedItem, v: 'excluded' | 'left' | null) => {
    if (!ov) return;
    const off = { ...ov.off };
    if (v) off[item.key] = v;
    else delete off[item.key];
    apply({ ...ov, off });
  };

  const saveAmount = (item: FixedItem) => {
    if (!ov) return;
    const n = digits(amount);
    const amounts = { ...ov.amounts };
    if (n > 0) amounts[item.key] = n;
    else delete amounts[item.key];
    // 묶음은 묶음에 적힌 금액이 기준이라 같이 고친다.
    const groups = ov.groups.map((x) => (`g:${x.id}` === item.key ? { ...x, amount: n > 0 ? n : undefined } : x));
    setAmount('');
    apply({ ...ov, amounts, groups });
  };

  const addGroup = () => {
    if (!ov) return;
    const names = g.names.split(/[,，\n]/).map((x) => x.trim()).filter((x) => x.length >= 2);
    const label = g.label.trim();
    if (!label || !names.length) return;
    const day = digits(g.day);
    const group: FixedGroup = { id: Date.now().toString(36), label, names, ...(digits(g.amount) ? { amount: digits(g.amount) } : {}), ...(day >= 1 && day <= 31 ? { day } : {}) };
    setG({ label: '', names: '', amount: '', day: '' });
    apply({ ...ov, groups: [...ov.groups, group] });
  };

  const removeGroup = (id: string) => {
    if (!ov) return;
    const amounts = { ...ov.amounts };
    const off = { ...ov.off };
    delete amounts[`g:${id}`];
    delete off[`g:${id}`];
    apply({ off, amounts, groups: ov.groups.filter((x) => x.id !== id) });
  };

  const r = view?.recon;
  const paidOf = (key: string) => r?.paid.find((p) => p.item.key === key);
  const mark = (i: FixedItem) => {
    if (!r || i.status !== 'active') return '';
    if (paidOf(i.key)) return r.changed.some((c) => c.item.key === i.key) ? '⚠️' : '✅';
    if (r.missing.includes(i)) return '❌';
    if (r.waiting.includes(i)) return '⏳';
    return '·';
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {state === 'loading' ? <ActivityIndicator color={t.accent} /> : null}
      {state === 'fail' ? <Body muted>회사 장부(원화 통장)를 읽지 못했어요. 설정의 회사 현황 연결과 인터넷을 확인해 주세요.</Body> : null}
      {r && view ? (
        <>
          <View style={[styles.total, { backgroundColor: t.accentSoft, borderColor: t.accent }]}>
            <Text style={{ color: t.subtext, fontSize: 13 }}>이번 달 고정지출 예상 ({r.activeCount}건{r.pendingCount ? ` · 금액 미정 ${r.pendingCount}건 제외` : ''})</Text>
            <Text style={{ color: t.accent, fontSize: 24, fontWeight: '800' }}>약 {man(r.totalExpected)}</Text>
            <Text style={{ color: t.subtext, fontSize: 12 }}>
              아직 안 나간 몫 약 {man(r.remaining)}
              {view.balance != null ? ` · 한국 통장 잔액 합 ₩${Math.round(view.balance).toLocaleString('en-US')}` : ''}
            </Text>
          </View>
          <Card>
            <Text selectable style={{ color: t.text, fontSize: 14, lineHeight: 21, fontFamily: t.bodyFont }}>{reconText(r)}</Text>
            {view.truncated ? <Body muted>장부가 길어 오래된 달은 다 못 읽었어요.</Body> : null}
          </Card>

          <Text style={[styles.section, { color: t.text }]}>항목 (눌러서 고치기)</Text>
          {r.items.length === 0 ? <Body muted>아직 찾은 고정지출이 없어요(3개월 넘게 매달 나간 것만 잡아요).</Body> : null}
          <View style={[styles.list, { backgroundColor: t.card, borderColor: t.border }]}>
            {r.items.map((i, idx) => {
              const paid = paidOf(i.key);
              const dim = i.status !== 'active';
              return (
                <View key={i.key} style={idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }}>
                  <Pressable onPress={() => { setOpen(open === i.key ? '' : i.key); setAmount(''); }} style={styles.row} accessibilityRole="button">
                    <Text style={{ width: 22, fontSize: 14 }}>{mark(i)}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: dim ? t.subtext : t.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>{i.label}</Text>
                      <Text style={{ color: t.subtext, fontSize: 11 }} numberOfLines={1}>
                        {dayText(i)} · {statusText(i)}
                        {paid ? ` · 이번 달 ${Number(paid.date.slice(8, 10))}일 ${man(paid.amount)}` : ''}
                        {i.step ? ` · ${Number(i.step.ym.slice(5, 7))}월부터 금액 바뀜` : ''}
                      </Text>
                    </View>
                    <Text style={{ color: dim ? t.subtext : t.text, fontSize: 13, fontWeight: '700' }}>{amountText(i)}</Text>
                  </Pressable>
                  {open === i.key ? (
                    <View style={styles.edit}>
                      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                        <Input value={amount} onChangeText={setAmount} keyboardType="number-pad" placeholder="매달 금액(원) — 비우면 자동" style={{ flex: 1 }} />
                        <Button label="금액 저장" variant="ghost" onPress={() => saveAmount(i)} />
                      </View>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {i.status === 'excluded' || i.status === 'left' ? (
                          <Button label="다시 넣기" variant="ghost" onPress={() => setOff(i, null)} />
                        ) : (
                          <>
                            <Button label="목록에서 빼기" variant="ghost" onPress={() => setOff(i, 'excluded')} />
                            {i.kind === 'salary' ? <Button label="퇴사" variant="danger" onPress={() => setOff(i, 'left')} /> : null}
                          </>
                        )}
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
          <Body muted>✅ 나감 · ⚠️ 금액 다름 · ❌ 장부에 안 보임 · ⏳ 통장 내역 기다리는 중 · 두 달 연속 안 나가면 끝난 것으로 봐요.</Body>
        </>
      ) : null}

      {ov ? (
        <Card>
          <Title>👥 나눠 보내는 급여 묶기</Title>
          <Body muted>급여를 여러 통장·다른 이름으로 나눠 보내면 장부 적요에 &apos;급여-이름&apos;이 안 찍혀요. 장부에 찍히는 이름들을 적어 두면 한 사람 급여로 합쳐서 맞춰 봐요.</Body>
          {ov.groups.map((x) => (
            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: '600' }}>{x.label}</Text>
                <Text style={{ color: t.subtext, fontSize: 12 }}>{x.names.join(', ')}{x.amount ? ` · ${man(x.amount)}` : ' · 금액 미정'}{x.day ? ` · ${x.day}일` : ''}</Text>
              </View>
              <Button label="지우기" variant="danger" onPress={() => removeGroup(x.id)} />
            </View>
          ))}
          <Input value={g.label} onChangeText={(v) => setG({ ...g, label: v })} placeholder="보일 이름 (예: 김주임 급여)" />
          <Input value={g.names} onChangeText={(v) => setG({ ...g, names: v })} placeholder="장부에 찍히는 이름들, 쉼표로 (예: 김철수, 김영희)" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Input value={g.amount} onChangeText={(v) => setG({ ...g, amount: v })} keyboardType="number-pad" placeholder="매달 금액(원)" style={{ flex: 2 }} />
            <Input value={g.day} onChangeText={(v) => setG({ ...g, day: v })} keyboardType="number-pad" placeholder="나가는 날" style={{ flex: 1 }} />
          </View>
          <Button label="묶음 추가" onPress={addGroup} disabled={!g.label.trim() || !g.names.trim()} />
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  total: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 2, alignItems: 'flex-start' },
  section: { fontSize: 15, fontWeight: '700', marginTop: 4 },
  list: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 11 },
  edit: { paddingHorizontal: 14, paddingBottom: 12, gap: 8 },
});
