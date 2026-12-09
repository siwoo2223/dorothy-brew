import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { builtWebClientId, connectWeb, disconnect, loadWebClientId, missingScopes, setWebClientId, webAccountStatus } from '../lib/google';
import { loadGis } from '../lib/googleWeb';
import { Body, Button, Card, Input, Title } from './ui';

/** 웹(컴퓨터용) 설정의 구글 연결 카드. 구글 로그인은 GIS 팝업(토큰 약 1시간)으로 한다 — googleWeb.ts 참고. */
export function GoogleWebCard() {
  const [clientId, setClientId] = useState<string | undefined>(undefined);
  const [accounts, setAccounts] = useState<{ email: string; expired: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const refresh = useCallback(async () => setAccounts(await webAccountStatus().catch(() => [])), []);

  useEffect(() => {
    loadWebClientId().then(setClientId, () => setClientId(''));
    webAccountStatus().then(setAccounts, () => setAccounts([]));
    // 다른 기능이 토큰을 조용히 새로 받으면 ⏳ 표시도 풀리도록 가끔 다시 본다.
    const timer = setInterval(() => webAccountStatus().then(setAccounts, () => {}), 15_000);
    return () => clearInterval(timer);
  }, []);

  // 버튼을 누른 순간 팝업이 열려야 차단되지 않으므로 GIS 스크립트를 미리 불러 둔다.
  useEffect(() => {
    if (clientId) loadGis().catch((e) => setNote(e instanceof Error ? e.message : String(e)));
  }, [clientId]);

  const connect = async (email?: string) => {
    setBusy(true);
    setNote('');
    try {
      const mail = await connectWeb(email);
      await refresh();
      const missing = await missingScopes(mail).catch(() => [] as string[]);
      setNote(
        missing.length
          ? `${mail} 연결됐지만 ${missing.join('·')} 권한이 빠졌어요. 다시 연결할 때 구글 화면의 모든 항목에 체크해 주세요.`
          : `${mail} 연결됐어요 🙂`,
      );
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (email: string) => {
    const ok = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(`${email} 연결을 해제할까요?`) : true;
    if (!ok) return;
    await disconnect(email).catch(() => {});
    await refresh();
    setNote(`${email} 연결을 해제했어요.`);
  };

  const saveId = async () => {
    try {
      const id = await setWebClientId(draft);
      setClientId(id);
      setEditing(false);
      setDraft('');
      setNote(id ? '클라이언트 ID를 저장했어요. 이제 연결해 보세요.' : '');
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  };

  const copyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(origin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNote(`복사가 안 되면 직접 적어 주세요: ${origin}`);
    }
  };

  if (clientId === undefined) {
    return (
      <Card>
        <Title>구글 연결 (캘린더·Gmail·드라이브·시트)</Title>
        <Body muted>불러오는 중…</Body>
      </Card>
    );
  }

  const idForm = (
    <>
      <Input
        value={draft}
        onChangeText={setDraft}
        placeholder="1234567890-abc….apps.googleusercontent.com"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="구글 웹 클라이언트 ID"
      />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button label="저장" onPress={saveId} disabled={!draft.trim()} />
        {editing && <Button label="취소" variant="ghost" onPress={() => setEditing(false)} />}
        {editing && !!builtWebClientId() && clientId !== builtWebClientId() && (
          <Button label="기본값으로" variant="ghost" onPress={() => setWebClientId('').then(setClientId)} />
        )}
      </View>
    </>
  );

  if (!clientId || editing) {
    return (
      <Card>
        <Title>구글 연결 (캘린더·Gmail·드라이브·시트)</Title>
        <Body muted>컴퓨터에서 구글을 쓰려면 &apos;웹용 클라이언트 ID&apos;가 한 번 필요해요. 5분이면 돼요.</Body>
        <Body>1. Google Cloud Console → API 및 서비스 → 사용자 인증 정보</Body>
        <Body>2. 사용자 인증 정보 만들기 → OAuth 클라이언트 ID → 유형 &apos;웹 애플리케이션&apos;</Body>
        <Body>3. &apos;승인된 JavaScript 원본&apos;에 지금 주소를 추가</Body>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Body>{origin || '(주소를 알 수 없어요)'}</Body>
          {!!origin && <Button label={copied ? '복사됐어요' : '주소 복사'} variant="ghost" onPress={copyOrigin} />}
        </View>
        <Body>4. 만든 클라이언트 ID를 아래에 붙여 넣기</Body>
        <Body muted>
          OAuth 동의 화면에도 캘린더·Gmail·드라이브·시트 권한(앱과 같은 범위)이 들어 있어야 하고, 앱이 &apos;테스트&apos; 상태라면 사장님 구글
          계정을 테스트 사용자로 넣어 주세요. 클라이언트 ID는 비밀번호가 아니라 여기 적어도 괜찮아요.
        </Body>
        {idForm}
        {!!note && <Body muted>{note}</Body>}
      </Card>
    );
  }

  const anyExpired = accounts.some((a) => a.expired);
  return (
    <Card>
      <Title>구글 연결 (캘린더·Gmail·드라이브·시트)</Title>
      {accounts.length > 0 ? (
        <>
          <Body muted>도로시가 연결된 계정의 일정·메일·드라이브(Leo-Brain 포함)를 써요. 컴퓨터에선 한 시간쯤 지나면 연결을 새로 받아요.</Body>
          {accounts.map((a) => (
            <View key={a.email} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Body>
                {a.expired ? '⏳' : '✅'} {a.email}
              </Body>
              <View style={{ flex: 1 }} />
              {a.expired && <Button label="구글 다시 연결" onPress={() => connect(a.email)} disabled={busy} />}
              <Button label="해제" variant="ghost" onPress={() => remove(a.email)} />
            </View>
          ))}
          {anyExpired && <Body muted>⏳ 표시는 연결 시간이 지난 계정이에요. &quot;구글 다시 연결&quot;을 누르면 바로 이어져요.</Body>}
          <Button label={busy ? '연결 중…' : '＋ 계정 추가'} onPress={() => connect()} disabled={busy} />
        </>
      ) : (
        <>
          <Body muted>연결하면 일정·메일 확인과 Leo-Brain 위키를 컴퓨터에서도 쓸 수 있어요. 구글 창이 뜨면 모든 항목에 체크해 주세요.</Body>
          <Button label={busy ? '연결 중…' : 'Google 계정 연결'} onPress={() => connect()} disabled={busy} />
        </>
      )}
      {!!note && <Body muted>{note}</Body>}
      <Button label="클라이언트 ID 바꾸기" variant="ghost" onPress={() => setEditing(true)} />
    </Card>
  );
}
