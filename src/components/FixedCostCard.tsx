import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { fixedCostOn, runFixedCostCheck, setFixedCostOn } from '../lib/fixedCostTask';
import { useTheme } from '../lib/theme';
import { Body, Card, Title } from './ui';

/** 설정 → 알림·자동 챙김: 월 고정지출 알림·대조 켜기·지금 맞춰 보기. */
export function FixedCostCard() {
  const t = useTheme();
  const [on, setOn] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fixedCostOn().then((v) => {
      if (alive) setOn(v);
    });
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (v: boolean) => {
    setOn(v);
    setNote('');
    setFixedCostOn(v).catch(() => {});
  };

  const checkNow = () => {
    if (busy) return;
    setBusy(true);
    setNote('맞춰 보는 중…');
    runFixedCostCheck({ force: true })
      .then((n) => setNote(n == null ? '회사 장부를 읽지 못했어요(회사 현황 연결을 확인해 주세요).' : n > 0 ? '대화에 올렸어요.' : '장부에 아직 볼 고정지출이 없어요.'))
      .catch(() => setNote('맞춰 보지 못했어요. 잠시 뒤 다시 눌러 주세요.'))
      .finally(() => setBusy(false));
  };

  const chip = [
    { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, borderColor: t.border },
    t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: t.edge },
  ];

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Title>💸 월 고정지출 알림·대조</Title>
        </View>
        <Switch value={on} onValueChange={toggle} trackColor={{ true: t.accent }} accessibilityLabel="월 고정지출 알림" />
      </View>
      <Body muted>
        한국 통장에서 매달 나가는 돈(급여·4대보험·임대료·전기료…)을 장부에서 찾아 둬요. 9일에 이번 달 나갈 돈을, 12일과 말일에 빠진 것·금액 다른 것을 알려 드려요. 장부는 읽기만
        하고 아무것도 적지 않아요.
      </Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Pressable onPress={checkNow} accessibilityRole="button" style={chip} disabled={busy}>
          <Text style={{ color: t.text, fontFamily: t.bodyFont }}>지금 맞춰 보기</Text>
        </Pressable>
        <Pressable onPress={() => router.navigate('/fixedcosts')} accessibilityRole="link" style={chip}>
          <Text style={{ color: t.accent, fontFamily: t.bodyFont }}>항목 보기·고치기 ›</Text>
        </Pressable>
      </View>
      {note ? <Body muted>{note}</Body> : null}
    </Card>
  );
}
