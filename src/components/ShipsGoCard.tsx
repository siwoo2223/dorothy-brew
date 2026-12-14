import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, Pressable, Text } from 'react-native';

import { Body, Button, Card, Input, Title } from './ui';
import { checkShipsGoToken, loadShipsGoToken, saveShipsGoToken, ShipsGoError, shipsGoTokenHint, tokenProblem } from '../lib/shipsgo';
import { useTheme } from '../lib/theme';

/** 선사 추적(ShipsGo) 연결: "FROZEN24 출항했어?"에 실제·예정 출항을 회사 기록과 나란히 보여 주려고. 토큰은 이 기기에만 저장되고 조회에만 쓴다. */
export function ShipsGoCard() {
  const t = useTheme();
  const [token, setToken] = useState('');
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  // 결과는 카드 안 글로 보여 준다 — 컴퓨터(웹) 화면에서는 Alert.alert가 아무것도 띄우지 않는다.
  const [note, setNote] = useState('');

  useEffect(() => { shipsGoTokenHint().then(setHint).catch(() => {}); }, []);

  const save = async () => {
    const problem = tokenProblem(token);
    if (problem) {
      setNote(`저장하지 않았어요 — ${problem}`);
      return;
    }
    try {
      await saveShipsGoToken(token);
      setToken('');
      setHint(await shipsGoTokenHint());
      setNote('저장됨 — 토큰은 이 기기에만 저장돼요. 이제 "FROZEN24 출항했어?"처럼 물어보세요.');
    } catch (e) {
      setNote(`저장하지 못했어요 — ${e instanceof ShipsGoError ? e.message : '다시 해 주세요.'}`);
    }
  };

  const test = async () => {
    setBusy(true);
    setNote('');
    try {
      await checkShipsGoToken({ token: await loadShipsGoToken() });
      setNote('연결됐어요 — ShipsGo에서 화물 목록을 읽을 수 있어요. (조회만 했고, 새로 등록한 것은 없어요.)');
    } catch (e) {
      // 토큰이나 원래 오류 글은 보여 주지 않는다 — 정해 둔 안내 글만.
      setNote(`연결하지 못했어요 — ${e instanceof ShipsGoError ? e.message : 'ShipsGo 확인 중 문제가 생겼어요. 잠시 뒤 다시 해 주세요.'}`);
    } finally {
      setBusy(false);
    }
  };

  const wipe = () => {
    saveShipsGoToken('')
      .then(() => {
        setHint('');
        setNote('연결을 끊었어요 — 저장된 토큰을 이 기기에서 지웠어요.');
      })
      .catch(() => setNote('토큰을 지우지 못했어요. 다시 해 주세요.'));
  };

  const remove = () => {
    if (Platform.OS === 'web') {
      // 웹에서는 Alert.alert의 버튼이 뜨지 않는다(GoogleWebCard와 같은 방식).
      const ok = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm('저장된 ShipsGo 토큰을 지울까요?') : true;
      if (ok) wipe();
      return;
    }
    Alert.alert('연결 끊기', '저장된 ShipsGo 토큰을 지울까요?', [{ text: '취소' }, { text: '지우기', style: 'destructive', onPress: wipe }]);
  };

  return (
    <Card>
      <Title>🚢 선사 추적 (ShipsGo)</Title>
      <Body muted>
        연결하면 “FROZEN24 출항했어?”라고 물을 때 회사 기록 옆에 ShipsGo의 실제 출항·예정 출항·입항과 마지막 확인 시각을 나란히 보여 줘요.
        도로시는 조회만 해요 — ShipsGo에 화물을 새로 등록하거나 고치지 않아요(등록할 때 드는 크레딧을 쓰지 않아요). 토큰은 이 기기에만 저장돼요.
      </Body>
      <Body muted>{hint ? `지금: 연결됨 (토큰 …${hint})` : '지금: 연결 안 됨 — 회사 기록만으로 답해요.'}</Body>
      <Input
        value={token}
        onChangeText={setToken}
        placeholder={hint ? `저장됨 (…${hint}) — 바꿀 때만 입력` : 'ShipsGo API 토큰 붙여 넣기'}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <Button label="저장" onPress={save} disabled={!token.trim()} />
      {hint ? <Button label={busy ? '확인 중…' : '연결 확인'} variant="ghost" onPress={test} disabled={busy} /> : null}
      {hint ? <Button label="연결 끊기" variant="ghost" onPress={remove} /> : null}
      {note ? <Body>{note}</Body> : null}
      <Pressable onPress={() => Linking.openURL('https://shipsgo.com/dashboard/air/integrations/api-tokens')} accessibilityRole="link">
        <Text style={{ color: t.accent, fontSize: 12 }}>→ ShipsGo에서 API 토큰 만들기 (ShipsGo API → API Tokens)</Text>
      </Pressable>
      <Body muted>볼 수만 있는 계정(Co-Worker Plus)의 토큰이면 충분해요.</Body>
    </Card>
  );
}
