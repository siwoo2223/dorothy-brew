import { useEffect, useState } from 'react';
import { Alert, Pressable, Switch, Text, View } from 'react-native';

import { quickHaiku, quickVision } from '../lib/assistant';
import { WEEKDAY, type OrderRelay } from '../lib/orderRelay';
import { readRelays, runOrderRelays, saveRelays } from '../lib/orderRelayTask';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Input, Title } from './ui';

/** 설정 → 알림·자동 챙김: 정기 주문 전달(예: 월요일 킹스푸드 우유 주문 → 서울우유 김포대리점). */
export function OrderRelayCard() {
  const t = useTheme();
  const { state } = useStore();
  const [list, setList] = useState<OrderRelay[] | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let alive = true;
    readRelays().then((l) => alive && setList(l));
    return () => {
      alive = false;
    };
  }, []);

  const commit = (next: OrderRelay[]) => {
    setList(next);
    saveRelays(next).catch(() => {});
  };
  const patch = (id: string, p: Partial<OrderRelay>) => commit((list ?? []).map((r) => (r.id === id ? { ...r, ...p } : r)));
  const remove = (r: OrderRelay) =>
    Alert.alert('주문 전달 지우기', `${r.from} → ${r.to} 전달을 지울까요?`, [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => commit((list ?? []).filter((x) => x.id !== r.id)) },
    ]);
  const add = () => commit([...(list ?? []), { id: `r${Math.random().toString(36).slice(2, 8)}`, on: false, from: '', to: '', weekday: 1, label: '주문', mode: 'confirm' }]);

  const checkNow = (r: OrderRelay) => {
    if (busy) return;
    if (!state.apiKey) return setNote((n) => ({ ...n, [r.id]: 'Claude 키가 있어야 정리할 수 있어요(설정 맨 위).' }));
    setBusy(r.id);
    setNote((n) => ({ ...n, [r.id]: '오늘 올라온 글을 정리하는 중…' }));
    saveRelays(list ?? [])
      .then(() => runOrderRelays(
          {
            ask: (s, u, m) => quickHaiku({ ...state, model: 'haiku' }, s, u, m),
            see: (s, c, m) => quickVision({ ...state, model: 'haiku' }, s, c as never, m),
          },
          { force: true, only: r.id },
        ))
      .then((res) => setNote((n) => ({ ...n, [r.id]: res[0]?.result ?? '켜져 있고 방 이름이 두 글자 이상이어야 확인할 수 있어요.' })))
      .catch(() => setNote((n) => ({ ...n, [r.id]: '확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.' })))
      .finally(() => setBusy(''));
  };

  const chip = (active: boolean) => [
    { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' },
    t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: active ? t.accent : t.edge },
  ];
  const chipText = (active: boolean) => ({ color: active ? t.accentText : t.text, fontSize: 13, fontFamily: t.bodyFont });

  return (
    <Card>
      <Title>🥛 정기 주문 전달</Title>
      <Body muted>
        정해진 요일에 한 방에 올라오는 주문 글을 품목·수량만 정리해 다른 방으로 보내요. 주문 글이 다 올라오고 20분 뒤에 정리하고, 원문에 없는 수량이 나오면 바로 보내지 않고
        &lsquo;확인 필요&rsquo;로 결재함에 올려요. 주문표가 사진(거래처별 칸 + TOTAL)으로 오면 사진을 읽어 품목별 총수량만 보내고, 칸 합이 TOTAL과 다르면 확인 필요로 올려요. 휴대폰 알림으로 받은 글·사진을 읽고, 알림이 없으면 사무실 PC 도우미가 서랍에서 받아 둔 사진(Leo-Brain raw/카카오톡/_방사진)을 읽어요.
      </Body>
      {(list ?? []).map((r) => (
        <View key={r.id} style={{ gap: 8, borderTopWidth: 1, borderTopColor: t.border, paddingTop: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ flex: 1, color: t.text, fontWeight: '700', fontFamily: t.font }} numberOfLines={2}>
              {WEEKDAY[r.weekday]}요일 · {r.from || '(주문 방)'} → {r.to || '(받는 방)'}
            </Text>
            <Switch value={r.on} onValueChange={(v) => patch(r.id, { on: v })} trackColor={{ true: t.accent }} accessibilityLabel="주문 전달 켜기" />
          </View>
          <Input value={r.from} onChangeText={(v) => patch(r.id, { from: v })} placeholder="주문 글이 올라오는 방 (예: 킹스푸드)" />
          <Input value={r.to} onChangeText={(v) => patch(r.id, { to: v })} placeholder="정리해 보낼 방 (예: 서울우유 김포대리점)" />
          <Input value={r.label} onChangeText={(v) => patch(r.id, { label: v })} placeholder="무슨 주문 (예: 우유 주문)" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {WEEKDAY.map((w, i) => (
              <Pressable key={w} onPress={() => patch(r.id, { weekday: i })} accessibilityRole="radio" accessibilityState={{ selected: r.weekday === i }} style={chip(r.weekday === i)}>
                <Text style={chipText(r.weekday === i)}>{w}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {(
              [
                ['confirm', '결재함에서 확인 후 보내기'],
                ['auto', '수량이 원문과 맞으면 바로 보내기'],
              ] as const
            ).map(([m, label]) => (
              <Pressable key={m} onPress={() => patch(r.id, { mode: m })} accessibilityRole="radio" accessibilityState={{ selected: r.mode === m }} style={chip(r.mode === m)}>
                <Text style={chipText(r.mode === m)}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {r.mode === 'auto' ? <Body muted>바로 보내기는 사무실 PC 카톡으로 먼저, 안 되면 휴대폰 알림 답장으로 보내요. 둘 다 안 되면 결재함에 남겨요.</Body> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button label={busy === r.id ? '확인 중…' : '지금 확인'} variant="ghost" onPress={() => checkNow(r)} disabled={!!busy} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="지우기" variant="danger" onPress={() => remove(r)} />
            </View>
          </View>
          {note[r.id] ? <Body muted>{note[r.id]}</Body> : null}
        </View>
      ))}
      <Button label="+ 주문 전달 추가" variant="ghost" onPress={add} />
    </Card>
  );
}
