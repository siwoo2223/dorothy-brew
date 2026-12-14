import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';

import { Body, Button, Card, Input, Title } from './ui';
import { useTheme } from '../lib/theme';
import { disconnectWp, getWpInfo, saveWp, testWp, type WpInfo, type WpTestResult } from '../lib/wordpress';

/**
 * 설정 → '📝 워드프레스 연결': 홈페이지 주소(https만)·사용자 이름·앱 비밀번호(이 기기 보안 저장소에만, 끝 4자리만 보임)와 [연결 테스트].
 * 연결하면 대화에서 "이 글 홈페이지에 올려줘" → 확인 카드의 [게시]·[초안으로만 올리기]로 이어진다. 여기서는 글을 올리지 않는다.
 */
export function WordPressCard() {
  const t = useTheme();
  const [info, setInfo] = useState<WpInfo | null>(null);
  const [site, setSite] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<WpTestResult | null>(null);

  useEffect(() => {
    let alive = true;
    getWpInfo()
      .then((i) => {
        if (!alive) return;
        setInfo(i);
        setSite(i.site);
        setUser(i.user);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const save = async () => {
    try {
      const error = await saveWp({ site, user, password });
      if (error) {
        Alert.alert('저장하지 못했어요', error);
        return;
      }
      const next = await getWpInfo();
      setInfo(next);
      setSite(next.site);
      setUser(next.user);
      setPassword('');
      setResult(null);
      Alert.alert('저장됨', '앱 비밀번호는 이 기기의 보안 저장소에만 보관돼요. [연결 테스트]로 확인해 보세요.');
    } catch {
      Alert.alert('저장하지 못했어요', '잠시 후 다시 시도해 주세요.');
    }
  };

  const disconnect = () =>
    Alert.alert('연결을 끊을까요?', '저장된 주소·사용자 이름·앱 비밀번호를 이 기기에서 지워요. 이미 올린 글은 그대로 있어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '끊기',
        style: 'destructive',
        onPress: () => {
          disconnectWp()
            .then(getWpInfo)
            .then((i) => {
              setInfo(i);
              setSite('');
              setUser('');
              setPassword('');
              setResult(null);
            })
            .catch(() => Alert.alert('끊지 못했어요', '잠시 후 다시 시도해 주세요.'));
        },
      },
    ]);

  const test = async () => {
    setTesting(true);
    try {
      setResult(await testWp());
    } catch {
      setResult({ ok: false, lines: ['⚠️ 연결 테스트를 하지 못했어요.'] });
    } finally {
      setTesting(false);
    }
  };

  const connected = !!info?.connected;

  return (
    <Card>
      <Title>📝 워드프레스 연결</Title>
      <Body muted>
        {'대화에서 "이 글 홈페이지에 올려줘"라고 하면 제목·본문·올라갈 곳이 적힌 확인 카드가 떠요. 카드에서 [게시]나 [초안으로만 올리기]를 눌러야만 올라가요. 예약 게시는 하지 않아요.'}
      </Body>
      <Body muted>{connected ? `연결됨 (앱 비밀번호 …${info?.hint})` : '아직 연결 안 됨'}</Body>
      <Input value={site} onChangeText={setSite} placeholder="홈페이지 주소 (https://…)" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      <Input value={user} onChangeText={setUser} placeholder="워드프레스 사용자 이름 (로그인 아이디)" autoCapitalize="none" autoCorrect={false} />
      <Input
        value={password}
        onChangeText={setPassword}
        placeholder={connected ? '바꿀 때만 새 앱 비밀번호 입력' : '앱 비밀번호 (xxxx xxxx xxxx …)'}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
        앱 비밀번호 만들기: 워드프레스 관리자 → 사용자 → 프로필 → 맨 아래 &apos;애플리케이션 비밀번호&apos;에서 이름(예: 도로시)을 넣고 추가. 로그인 비밀번호와 다른 것이고, 거기서 언제든 지울 수 있어요. 글만 쓰는 계정(글쓴이·편집자)으로 만들면 더 안전해요.
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button label="저장" onPress={save} disabled={!site.trim() || !user.trim() || (!password.trim() && !connected)} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label={testing ? '확인 중…' : '연결 테스트'} variant="ghost" onPress={test} disabled={testing || !connected} />
        </View>
      </View>
      {testing && <ActivityIndicator size="small" />}
      {result && (
        <View style={{ gap: 2 }}>
          {result.lines.map((l, i) => (
            <Text key={i} selectable style={{ color: l.startsWith('✅') ? t.text : t.warn, fontSize: 13, lineHeight: 19 }}>
              {l}
            </Text>
          ))}
          {result.ok && <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>준비됐어요. 대화에서 올릴 글을 말해 보세요.</Text>}
        </View>
      )}
      {connected && <Button label="연결 끊기" variant="danger" onPress={disconnect} />}
    </Card>
  );
}
