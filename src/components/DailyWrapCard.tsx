import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';

import { dailyWrapOn, setDailyWrapOn, wrapNow } from '../lib/dailyWrapStore';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Title } from './ui';

/** 설정 → 알림·자동 챙김: 저녁 하루 결산 켜기 + 지금 보기. */
export function DailyWrapCard() {
  const t = useTheme();
  const { getState, actions } = useStore();
  const [on, setOn] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    dailyWrapOn().then((v) => alive && setOn(v));
    return () => {
      alive = false;
    };
  }, []);

  const showNow = () => {
    if (busy) return;
    setBusy(true);
    wrapNow(getState())
      .then((w) => {
        actions.appendChat({ role: 'assistant', text: w.empty ? '🌙 오늘은 기록된 일이 없어요(대신 보낸 것·남은 것 모두 없음).' : w.text });
        router.navigate('/chat');
      })
      .finally(() => setBusy(false));
  };

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Title>🌙 하루 결산</Title>
        </View>
        <Switch
          value={on}
          onValueChange={(v) => {
            setOn(v);
            setDailyWrapOn(v).catch(() => {});
          }}
          trackColor={{ true: t.accent }}
          accessibilityLabel="하루 결산"
        />
      </View>
      <Body muted>
        저녁 8~10시에 오늘 도로시가 한 일, 사장님이 고친 초안, 남은 것, 확신 없는 것을 대화에 한 글로 올려요. 숫자는 이 폰 기록 그대로예요. 끄면 예전처럼 &lsquo;놓친 것&rsquo; 알림만
        와요.
      </Body>
      <Button label={busy ? '세는 중…' : '🌙 지금 결산 보기'} variant="ghost" onPress={showNow} />
    </Card>
  );
}
