import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { runShipNotice, setShipNoticeOn, shipNoticeOn } from '../lib/shipNoticeTask';
import { useTheme } from '../lib/theme';
import { Body, Card, Title } from './ui';

/** 설정 → 알림·자동 챙김: 화물 진행 안내 켜기·지금 확인. */
export function ShipNoticeCard() {
  const t = useTheme();
  const [on, setOn] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    shipNoticeOn().then((v) => alive && setOn(v));
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (v: boolean) => {
    setOn(v);
    setNote('');
    setShipNoticeOn(v).catch(() => {});
  };

  const checkNow = () => {
    if (busy) return;
    setBusy(true);
    setNote('확인하는 중…');
    runShipNotice({ force: true })
      .then((r) =>
        setNote(
          r == null
            ? '회사 서버를 읽지 못했어요(회사 현황 연결을 확인해 주세요).'
            : r.drafts > 0
              ? `안내 초안 ${r.drafts}건을 결재함에 올렸어요.${r.unlinked.length ? ` 카톡 방이 없는 거래처 ${r.unlinked.length}곳은 건너뛰었어요.` : ''}`
              : r.unlinked.length
                ? `상태가 바뀐 거래처 ${r.unlinked.length}곳이 있지만 카톡 방이 확정 안 돼 초안을 못 썼어요. 거래처 연결에서 방을 정해 주세요.`
                : '지금은 하루 안에 상태가 바뀐 화물이 없어요(이미 안내한 것도 빼요).',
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
          <Title>🚢 화물 진행 안내</Title>
        </View>
        <Switch value={on} onValueChange={toggle} trackColor={{ true: t.accent }} accessibilityLabel="화물 진행 안내" />
      </View>
      <Body muted>
        회사 서버에서 화물이 입고·출항·도착·통관·배송·배송완료로 바뀌면, 그 거래처에 보낼 안내 초안을 결재함에 올려요(3시간에 한 번, 월~토 낮). 조회번호·상태는 서버
        그대로이고 금액은 넣지 않아요. 카톡 방을 확정한 거래처만 써요.
      </Body>
      {on ? (
        <Pressable onPress={checkNow} accessibilityRole="button" style={chip} disabled={busy}>
          <Text style={{ color: t.text, fontFamily: t.bodyFont }}>지금 확인</Text>
        </Pressable>
      ) : null}
      {note ? <Body muted>{note}</Body> : null}
      <Pressable onPress={() => router.navigate('/links')} accessibilityRole="link" hitSlop={6}>
        <Text style={{ color: t.accent, fontSize: 13, fontFamily: t.bodyFont }}>🔗 거래처마다 보낼 카톡 방 확정하기(거래처 연결) ›</Text>
      </Pressable>
    </Card>
  );
}
