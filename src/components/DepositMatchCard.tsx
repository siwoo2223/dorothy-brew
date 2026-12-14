import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { depositMatchOn, runDepositMatch, setDepositMatchOn } from '../lib/depositMatchTask';
import { useTheme } from '../lib/theme';
import { Body, Card, Title } from './ui';

/** 설정 → 알림·자동 챙김: 입금 확인 → 미수 정리 켜기·지금 확인. */
export function DepositMatchCard() {
  const t = useTheme();
  const [on, setOn] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    depositMatchOn().then((v) => alive && setOn(v));
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (v: boolean) => {
    setOn(v);
    setNote('');
    setDepositMatchOn(v).catch(() => {});
  };

  const checkNow = () => {
    if (busy) return;
    setBusy(true);
    setNote('확인하는 중…');
    runDepositMatch({ force: true })
      .then((r) =>
        setNote(
          r == null
            ? '회사 미수를 읽지 못했어요(회사 현황 연결을 확인해 주세요).'
            : r.found === 0
              ? '최근 3일 은행 문자·알림에서 새로 들어온 돈이 없어요(이미 알린 것은 빼요).'
              : `들어온 돈 ${r.found}건 · 미수와 맞춘 ${r.matched}건${r.closed ? ` · 받을 것 ${r.closed}개 닫음` : ''}${r.unknown ? ` · 모르는 ${r.unknown}건` : ''}. 대화에 자세히 남겼어요.`,
        ),
      )
      .catch(() => setNote('확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.'))
      .finally(() => setBusy(false));
  };

  const chip = [
    { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, borderColor: t.border, alignSelf: 'flex-start' as const },
    t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: t.edge },
  ];

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Title>💵 입금 확인 → 미수 정리</Title>
        </View>
        <Switch value={on} onValueChange={toggle} trackColor={{ true: t.accent }} accessibilityLabel="입금 확인" />
      </View>
      <Body muted>
        은행 문자·은행 앱 알림에서 들어온 돈을 찾아 회사 미수와 맞춰요(30분마다). 거래처 이름이 확인되고 다 받았으면 ‘미수 입금 받기’를 닫고 독촉을 쉬게 하고,
        감사 인사 초안을 결재함에 올려요. 금액만 같거나 누가 보냈는지 모르면 묻기만 해요. 회사 장부의 수금 처리는 직접 해 주세요.
      </Body>
      {on ? (
        <Pressable onPress={checkNow} accessibilityRole="button" style={chip} disabled={busy}>
          <Text style={{ color: t.text, fontFamily: t.bodyFont }}>지금 확인</Text>
        </Pressable>
      ) : null}
      {note ? <Body muted>{note}</Body> : null}
    </Card>
  );
}
