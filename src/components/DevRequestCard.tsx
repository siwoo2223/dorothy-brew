import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, Text, View } from 'react-native';

import { Body, Button, Card, Input, Title } from './ui';
import { devTokenHint, setDevToken, testDevConnection, type DevTestResult } from '../lib/devRequest';
import { useTheme } from '../lib/theme';

const NEW_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
const SECRETS_URL = 'https://github.com/siwoo2223/dorothy-brew/settings/secrets/actions';
const ACTIONS_SETTINGS_URL = 'https://github.com/siwoo2223/dorothy-brew/settings/actions';

/**
 * 설정 → '🛠️ 개발 요청 연결': GitHub 토큰(이 기기 보안 저장소에만)과 [연결 테스트].
 * 연결하면 채팅에서 "도로시, 이 기능 고쳐줘"가 확인 카드 → GitHub 요청 → AI 개발자 PR로 이어진다.
 */
export function DevRequestCard() {
  const t = useTheme();
  const [token, setToken] = useState('');
  const [hint, setHint] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<DevTestResult | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let alive = true;
    devTokenHint()
      .then((h) => {
        if (alive) setHint(h);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const store = async (value: string) => {
    try {
      await setDevToken(value);
      setToken('');
      setResult(null);
      setHint(await devTokenHint());
      Alert.alert('저장됨', value.trim() ? '토큰은 이 기기의 보안 저장소에만 보관돼요. [연결 테스트]로 확인해 보세요.' : '개발 요청 연결을 끊었어요.');
    } catch {
      Alert.alert('저장하지 못했어요', '잠시 후 다시 시도해 주세요.');
    }
  };
  const save = () => {
    if (token.trim()) {
      store(token);
      return;
    }
    Alert.alert('연결을 끊을까요?', '저장된 GitHub 토큰을 이 기기에서 지워요. 이미 보낸 요청은 그대로 있어요.', [
      { text: '취소', style: 'cancel' },
      { text: '끊기', style: 'destructive', onPress: () => store('') },
    ]);
  };

  const test = async () => {
    setTesting(true);
    try {
      setResult(await testDevConnection());
    } catch (e) {
      setResult({ ok: false, lines: [e instanceof Error ? e.message : '연결 테스트 실패'] });
    } finally {
      setTesting(false);
    }
  };

  const link = (label: string, url: string) => (
    <Pressable onPress={() => Linking.openURL(url).catch(() => {})} hitSlop={6} accessibilityRole="link">
      <Text style={{ color: t.accent, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );

  return (
    <Card>
      <Title>🛠️ 개발 요청 연결</Title>
      <Body muted>
        {'채팅에서 "도로시, 이 기능 고쳐줘"라고 하면 요청을 정리해 GitHub에 올리고, AI 개발자(Claude)가 고쳐서 검토용으로 올려요. 반영(병합)은 사장님이 직접 해요.'}
      </Body>
      <Body muted>{hint ? `연결됨 (토큰 …${hint})` : '아직 연결 안 됨'}</Body>
      <Input
        value={token}
        onChangeText={setToken}
        placeholder={hint ? '바꿀 때만 새 토큰 입력 (비우고 저장 = 끊기)' : 'GitHub 토큰 (github_pat_…)'}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
        토큰 만들기: GitHub → Fine-grained token → 저장소 dorothy-brew만 · Issues 읽기/쓰기 · Pull requests 읽기.
      </Text>
      {link('→ GitHub에서 토큰 만들기', NEW_TOKEN_URL)}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button label="토큰 저장" onPress={save} disabled={!token.trim() && !hint} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label={testing ? '확인 중…' : '연결 테스트'} variant="ghost" onPress={test} disabled={testing || !hint} />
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
          {result.ok && <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>준비됐어요. 채팅에서 고칠 것을 말해 보세요.</Text>}
        </View>
      )}

      <Pressable onPress={() => setMore((m) => !m)} hitSlop={6} accessibilityRole="button">
        <Text style={{ color: t.subtext, fontSize: 13, fontWeight: '700' }}>AI 개발자 쪽 준비 (한 번만) {more ? '▾' : '▸'}</Text>
      </Pressable>
      {more && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
            1) 저장소 Settings → Secrets and variables → Actions에 비밀값 ANTHROPIC_API_KEY(Claude API 키) 또는 CLAUDE_CODE_OAUTH_TOKEN(Claude 구독: 컴퓨터에서 claude setup-token)을 넣어 주세요. 없으면 요청은
            &apos;대기 · AI 키 필요&apos;로 남고 아무것도 안 해요.
          </Text>
          {link('→ 저장소 비밀값 열기', SECRETS_URL)}
          <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
            2) Settings → Actions → General → Workflow permissions에서 &apos;Allow GitHub Actions to create and approve pull requests&apos;를 켜 주세요(검토용 PR을 자동으로 열 수 있게).
          </Text>
          {link('→ Actions 설정 열기', ACTIONS_SETTINGS_URL)}
          <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
            AI는 저장소 주인 계정이 올린 요청에만 움직이고, main에 직접 올리거나 병합하지 않아요.
          </Text>
        </View>
      )}
      <Button label="📋 내 요청 보기 · 새 요청" variant="ghost" onPress={() => router.navigate('/feedback')} />
    </Card>
  );
}
