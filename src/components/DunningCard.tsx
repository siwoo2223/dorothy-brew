import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { DUNNING_DAY_OPTIONS } from '../lib/dunning';
import { dunningSettings, runDunningCheck, setDunningSettings } from '../lib/dunningTask';
import { useTheme } from '../lib/theme';
import { Body, Card, Title } from './ui';

/** 설정 → 알림·자동 챙김: 미수 자동 독촉 켜기·며칠 지난 미수부터·지금 확인. */
export function DunningCard() {
  const t = useTheme();
  const [on, setOn] = useState(false);
  const [minDays, setMinDays] = useState(30);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    dunningSettings().then((s) => {
      if (!alive) return;
      setOn(s.on);
      setMinDays(s.minDays);
    });
    return () => {
      alive = false;
    };
  }, []);

  const apply = (next: { on?: boolean; minDays?: number }) => {
    if (next.on !== undefined) setOn(next.on);
    if (next.minDays !== undefined) setMinDays(next.minDays);
    setNote('');
    setDunningSettings(next).catch(() => {});
  };

  const checkNow = () => {
    if (busy) return;
    setBusy(true);
    setNote('확인하는 중…');
    runDunningCheck({ force: true })
      .then((n) =>
        setNote(
          n == null
            ? '회사 서버를 읽지 못했어요(회사 현황 연결을 확인해 주세요).'
            : n > 0
              ? `초안 ${n}건을 결재함에 올렸어요.`
              : '지금은 새로 독촉할 곳이 없어요(이번 주에 이미 썼거나, 카톡 방을 못 찾았어요).',
        ),
      )
      .catch(() => setNote('확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.'))
      .finally(() => setBusy(false));
  };

  const chip = (active: boolean) => [
    { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' },
    t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: active ? t.accent : t.edge },
  ];

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Title>💰 미수 자동 독촉</Title>
        </View>
        <Switch value={on} onValueChange={(v) => apply({ on: v })} trackColor={{ true: t.accent }} accessibilityLabel="미수 자동 독촉" />
      </View>
      <Body muted>
        하루 한 번(월~토 낮), 오래된 미수가 있는 거래처의 카톡 방을 찾아 정중한 입금 요청 초안을 결재함에 올려요. 금액은 회사 서버 숫자 그대로이고, 한 거래처는 일주일에 한
        번만. 보내기는 늘 사장님이 눌러야 나가요.
      </Body>
      {on ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {DUNNING_DAY_OPTIONS.map((d) => (
            <Pressable key={d} onPress={() => apply({ minDays: d })} accessibilityRole="radio" accessibilityState={{ selected: minDays === d }} style={chip(minDays === d)}>
              <Text style={{ color: minDays === d ? t.accentText : t.text, fontFamily: t.bodyFont }}>{d}일 지난 미수부터</Text>
            </Pressable>
          ))}
          <Pressable onPress={checkNow} accessibilityRole="button" style={chip(false)} disabled={busy}>
            <Text style={{ color: t.text, fontFamily: t.bodyFont }}>지금 확인</Text>
          </Pressable>
        </View>
      ) : null}
      {note ? <Body muted>{note}</Body> : null}
      <Pressable onPress={() => router.navigate('/links')} accessibilityRole="link" hitSlop={6}>
        <Text style={{ color: t.accent, fontSize: 13, fontFamily: t.bodyFont }}>🔗 거래처마다 보낼 카톡 방 확정하기(거래처 연결) ›</Text>
      </Pressable>
    </Card>
  );
}
