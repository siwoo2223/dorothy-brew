import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { fetchCompanyPatternUsers, fetchCompanyReport, getCompanyOwner, setCompanyOwner } from '../lib/company';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Input, Title } from './ui';

/** Connects Dorothy to the user's own read-only company-status endpoint (URL + secret token). */
export function CompanyCard() {
  const t = useTheme();
  const { state, actions } = useStore();
  const [url, setUrl] = useState(state.companyUrl);
  const [tokenInput, setTokenInput] = useState('');
  const [testing, setTesting] = useState(false);
  // 업무 패턴의 '내 이름': 서버 활동 기록의 이름 중 사장님 본인 것을 고른다(안 고르면 서버가 추정).
  const [owner, setOwner] = useState('');
  const [users, setUsers] = useState<{ name: string; count: number }[] | null>(null);
  const [loadingUsers, setLoadingUsers] = useState(false);

  const connected = !!state.companyUrl && !!state.companyToken;

  useEffect(() => {
    getCompanyOwner().then(setOwner).catch(() => {});
  }, []);

  const save = () => {
    actions.setCompanyUrl(url);
    if (tokenInput.trim()) actions.setCompanyToken(tokenInput);
    setTokenInput('');
    Alert.alert('저장됨', '회사 현황 주소와 토큰은 이 기기에만 저장돼요.');
  };

  const test = async () => {
    // Persist first so the test uses the freshly typed values.
    actions.setCompanyUrl(url);
    if (tokenInput.trim()) actions.setCompanyToken(tokenInput);
    setTokenInput('');
    setTesting(true);
    try {
      const text = await fetchCompanyReport('report');
      let msg = text.slice(0, 400);
      try {
        // report 응답: { ok, totals: { shipments, voyages, customers }, by_status: [...] }
        const d = JSON.parse(text);
        const tot = d?.totals;
        if (d?.ok && tot && typeof tot === 'object' && !tot.error) {
          msg = `연결 성공!\n화물 ${Number(tot.shipments) || 0}건 · 항차 ${Number(tot.voyages) || 0}개 · 고객 ${Number(tot.customers) || 0}명`;
        } else if (d?.ok) {
          msg = '연결 성공!';
        }
      } catch {
        // not JSON — show the raw start
      }
      Alert.alert('테스트 결과', msg);
    } catch (e) {
      Alert.alert('연결 실패', e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  const disconnect = () => {
    Alert.alert('연결 끊기', '주소와 토큰을 지울까요?', [
      { text: '취소' },
      {
        text: '끊기',
        style: 'destructive',
        onPress: () => {
          actions.setCompanyUrl('');
          actions.setCompanyToken('');
          setUrl('');
          setTokenInput('');
        },
      },
    ]);
  };

  const loadUsers = async () => {
    setLoadingUsers(true);
    try {
      const list = await fetchCompanyPatternUsers();
      setUsers(list);
      if (list.length === 0) Alert.alert('내 이름 고르기', '서버에 아직 작업 기록이 없어요.');
    } catch (e) {
      Alert.alert('이름 목록을 못 받았어요', e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingUsers(false);
    }
  };

  const pickOwner = async (name: string) => {
    await setCompanyOwner(name);
    setOwner(name);
    setUsers(null);
  };

  return (
    <Card>
      <Title>회사 현황 연결</Title>
      <Body muted>
        내 회사 서버의 현황 요약 주소와 비밀 토큰을 넣으면, 도로시가 화물·배송·고객·매출 같은 회사 현황을 바로 읽어 답해요.
        {connected ? ' 지금 연결돼 있어요.' : ' 아직 연결 안 됨.'}
      </Body>
      <Input
        value={url}
        onChangeText={setUrl}
        placeholder="https://…/backend/api/dorothy_report.php"
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Input
        value={tokenInput}
        onChangeText={setTokenInput}
        placeholder={state.companyToken ? '비밀 토큰 (저장됨 — 바꿀 때만 입력)' : '비밀 토큰'}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <Button label="저장" onPress={save} disabled={!url.trim()} />
      <Button label={testing ? '확인 중…' : '연결 테스트'} variant="ghost" onPress={test} disabled={testing || !url.trim()} />

      {connected && (
        <View style={[styles.ownerBox, { borderTopColor: t.border }]}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>업무 패턴 · 내 이름</Text>
          <Body muted>
            {owner
              ? `지금: ${owner}. 도로시가 이 이름의 작업 기록으로 사장님 업무 리듬을 봐요.`
              : '아직 안 골랐어요. 안 고르면 가장 많이 일한 직원 기록으로 추정해서, 사장님 기록이 아닐 수 있어요.'}
          </Body>
          {users === null ? (
            <Button label={loadingUsers ? '불러오는 중…' : owner ? '내 이름 바꾸기' : '내 이름 고르기'} variant="ghost" onPress={loadUsers} disabled={loadingUsers} />
          ) : (
            <View style={styles.pills}>
              {users.map((u) => (
                <Pressable
                  key={u.name}
                  onPress={() => pickOwner(u.name)}
                  style={({ pressed }) => [
                    styles.pill,
                    { borderColor: u.name === owner ? t.accent : t.border, backgroundColor: u.name === owner ? t.accentSoft : t.card, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Text style={{ color: u.name === owner ? t.accent : t.text, fontSize: 13, fontWeight: '700' }}>{u.name}</Text>
                  <Text style={{ color: t.subtext, fontSize: 11 }}>{u.count.toLocaleString('ko-KR')}건</Text>
                </Pressable>
              ))}
              {!!owner && (
                <Pressable onPress={() => pickOwner('')} style={({ pressed }) => [styles.pill, { borderColor: t.border, opacity: pressed ? 0.8 : 1 }]}>
                  <Text style={{ color: t.subtext, fontSize: 13 }}>선택 지우기</Text>
                </Pressable>
              )}
              <Pressable onPress={() => setUsers(null)} style={({ pressed }) => [styles.pill, { borderColor: t.border, opacity: pressed ? 0.8 : 1 }]}>
                <Text style={{ color: t.subtext, fontSize: 13 }}>닫기</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {connected && <Button label="연결 끊기" variant="danger" onPress={disconnect} />}
    </Card>
  );
}

const styles = StyleSheet.create({
  ownerBox: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, marginTop: 4, gap: 6 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 },
});
