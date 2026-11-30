import { useCallback, useEffect, useState } from 'react';
import { Alert, Text } from 'react-native';

import { useStore } from '../lib/store';
import { imapHostFor, mailboxConnect, mailboxDisconnect, mailboxStatus, type MailboxStatus } from '../lib/mailbox';
import { setCompanyConfig } from '../lib/company';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Input, Title } from './ui';

/**
 * '📬 두 번째 메일함 (네이버·회사 메일)' (wave4 PB · P11): 회사 서버가 IMAP 으로 읽기만 한다. 앱 비밀번호는 [연결] 때
 * 회사 서버로 한 번 보내 서버에만 저장하고, 이 폰에는 남기지 않는다. 보내기는 Gmail 만.
 */
export function MailboxCard() {
  const t = useTheme();
  const { state } = useStore();
  const companyOk = !!state.companyUrl && !!state.companyToken;
  const [status, setStatus] = useState<MailboxStatus | null>(null);
  const [err, setErr] = useState('');
  const [email, setEmail] = useState('');
  const [host, setHost] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    setCompanyConfig(state.companyUrl, state.companyToken);
    mailboxStatus()
      .then((s) => {
        setStatus(s);
        setErr('');
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [state.companyUrl, state.companyToken]);

  useEffect(() => {
    if (companyOk) refresh();
  }, [companyOk, refresh]);

  const connect = () => {
    const h = imapHostFor(email, host);
    if (!email.trim() || !pass || !h) {
      setErr('메일 주소·앱 비밀번호를 넣어 주세요(네이버가 아니면 메일 서버 주소도).');
      return;
    }
    Alert.alert('회사 서버에 저장할까요?', `${email.trim()} 의 앱 비밀번호를 회사 서버에만 저장하고, 이 폰에는 남기지 않아요. 도로시는 이 메일함을 읽기만 해요(보내기·지우기 없음).`, [
      { text: '취소', style: 'cancel' },
      {
        text: '연결',
        onPress: async () => {
          setBusy(true);
          try {
            const r = await mailboxConnect({ host: h, user: email.trim(), pass, label: email.trim().split('@')[1] === 'naver.com' ? '네이버 메일' : undefined });
            setPass('');
            if (!r.ok) setErr(r.message);
            else {
              Alert.alert('연결했어요', r.message);
              refresh();
            }
          } catch (e) {
            setErr(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const disconnect = () =>
    Alert.alert('연결을 끊을까요?', '회사 서버에 저장한 메일 설정(앱 비밀번호 포함)을 지워요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '끊기',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          await mailboxDisconnect().catch(() => false);
          setBusy(false);
          refresh();
        },
      },
    ]);

  return (
    <Card>
      <Title>📬 두 번째 메일함 (네이버·회사 메일)</Title>
      <Body muted>Gmail 말고 다른 메일함으로 오는 선사·통관·공급처 메일도 도로시가 읽게 해요. 회사 서버가 IMAP으로 읽기만 해요(읽음 표시도 안 바뀜).</Body>
      {!companyOk ? (
        <Body muted>먼저 위의 회사 현황 연결을 해 주세요.</Body>
      ) : status?.configured ? (
        <>
          <Body>
            연결됨: {status.label ?? status.host} · {status.user}
            {status.last_ok_at ? ` · 마지막 확인 ${status.last_ok_at}` : ''}
          </Body>
          <Button label={busy ? '끊는 중…' : '연결 끊기'} variant="danger" onPress={disconnect} disabled={busy} />
        </>
      ) : (
        <>
          <Body muted>
            네이버: 네이버 메일 → 환경설정 → POP3/IMAP 설정에서 IMAP 사용을 켜고, 2단계 인증을 쓰면 네이버 보안 설정에서 ‘애플리케이션 비밀번호’를 만들어 넣어요(평소 비밀번호 말고). 메뉴 이름은 네이버가 바꿀 수 있어요.
          </Body>
          <Input value={email} onChangeText={setEmail} placeholder="메일 주소 (예: name@naver.com)" autoCapitalize="none" keyboardType="email-address" />
          <Input value={pass} onChangeText={setPass} placeholder="앱 비밀번호" autoCapitalize="none" secureTextEntry />
          {!imapHostFor(email) && <Input value={host} onChangeText={setHost} placeholder="메일 서버 주소 (예: imap.회사도메인.com)" autoCapitalize="none" />}
          <Button label={busy ? '확인 중…' : '연결'} onPress={connect} disabled={busy} />
        </>
      )}
      {!!err && <Text style={{ color: t.danger, fontSize: 13 }}>{err}</Text>}
    </Card>
  );
}
