import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, Text, View } from 'react-native';

import { logError } from '../lib/errorLog';
import { useStore } from '../lib/store';
import {
  extractBotToken,
  telegramBotLink,
  telegramConnect,
  telegramDisconnect,
  telegramNewCode,
  telegramStatus,
  type TelegramStatus,
} from '../lib/telegram';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Input, Title } from './ui';

/**
 * '📨 텔레그램으로 도로시 부르기': Leo makes a bot with BotFather, pastes its token, and [연결] hands the
 * token and his Claude key to the company server (after a confirm that says so). The server then answers
 * Telegram messages as Dorothy (read-only). The card shows the pairing code until his chat is linked,
 * then the status and [연결 끊기]. Needs the company server connection (회사 현황 연결).
 */
export function TelegramCard() {
  const t = useTheme();
  const { state } = useStore();
  const companyOk = !!state.companyUrl && !!state.companyToken;
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [code, setCode] = useState<{ code: string; until: number } | null>(null);

  const conn = useMemo(() => ({ url: state.companyUrl, token: state.companyToken }), [state.companyUrl, state.companyToken]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const applyStatus = useCallback((s: TelegramStatus) => {
    setStatus(s);
    setLoadError('');
    if (s.paired || !s.pairPending) setCode(null);
  }, []);

  const refresh = useCallback(
    (check: boolean) =>
      telegramStatus(conn, check)
        .then((s) => {
          if (mounted.current) applyStatus(s);
        })
        .catch((e) => {
          if (mounted.current) setLoadError(e instanceof Error ? e.message : String(e));
        }),
    [conn, applyStatus],
  );

  // Read the status when the card opens (and again if the company connection changes).
  useEffect(() => {
    if (!companyOk) return;
    let alive = true;
    telegramStatus(conn, true)
      .then((s) => {
        if (alive) applyStatus(s);
      })
      .catch((e) => {
        if (alive) setLoadError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [companyOk, conn, applyStatus]);

  // While a pairing code is showing, check every few seconds whether Leo's chat has been linked.
  useEffect(() => {
    if (!code) return;
    const timer = setInterval(() => {
      if (Date.now() > code.until) {
        setCode(null);
        return;
      }
      refresh(false);
    }, 4000);
    return () => clearInterval(timer);
  }, [code, refresh]);

  const showCode = (pairCode: string | null, seconds: number) => {
    if (pairCode) setCode({ code: pairCode, until: Date.now() + Math.max(60, seconds || 600) * 1000 });
  };

  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } catch (e) {
      logError(`telegram.${what}`, e);
      Alert.alert('텔레그램 연결', e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const sendKeyAndConnect = (botToken: string) => {
    const keyName = state.apiKey ? `Claude API 키(…${state.apiKey.slice(-4)})` : 'Claude API 키';
    Alert.alert(
      '회사 서버에 키를 저장해요',
      `연결하면 ${keyName}와 봇 토큰이 회사 서버에 저장돼요. 텔레그램 대화는 회사 서버가 이 키로 Claude에 물어서 답해요(비용도 이 키로 나가요). 텔레그램에서는 조회만 되고, 보내기·저장은 안 돼요.`,
      [
        { text: '취소', style: 'cancel' },
        {
          text: '연결',
          onPress: () =>
            run('connect', async () => {
              const res = await telegramConnect(conn, { botToken, apiKey: state.apiKey, workspaceId: state.workspaceId });
              if (!mounted.current) return;
              setTokenInput('');
              setStatus(res);
              if (!res.paired) showCode(res.pairCode, res.pairExpiresIn);
            }),
        },
      ],
    );
  };

  const connect = () => {
    const token = extractBotToken(tokenInput);
    if (!token) {
      Alert.alert('봇 토큰', 'BotFather가 준 토큰(예: 123456789:AA…)을 그대로 붙여 넣어 주세요.');
      return;
    }
    if (!state.apiKey) {
      Alert.alert('Claude API 키 필요', '설정 → 도로시 두뇌에서 Claude API 키를 먼저 저장해 주세요.');
      return;
    }
    sendKeyAndConnect(token);
  };

  const newCode = () =>
    run('pair', async () => {
      const res = await telegramNewCode(conn);
      if (!mounted.current) return;
      setStatus(res);
      showCode(res.pairCode, res.pairExpiresIn);
    });

  const disconnect = () =>
    Alert.alert('연결 끊기', '텔레그램 봇 연결을 끊고, 회사 서버에 저장된 봇 토큰·Claude 키·텔레그램 대화 기록을 지울까요?', [
      { text: '취소', style: 'cancel' },
      {
        text: '끊기',
        style: 'destructive',
        onPress: () =>
          run('disconnect', async () => {
            await telegramDisconnect(conn);
            if (!mounted.current) return;
            setCode(null);
            setStatus({ configured: false, botUsername: '', paired: false, pairPending: false, pairExpiresIn: 0, keyHint: '', webhookOk: null, webhookError: '' });
          }),
      },
    ]);

  const openLink = (url: string) => {
    if (url) Linking.openURL(url).catch(() => Alert.alert('텔레그램', '텔레그램 앱을 열 수 없어요. 텔레그램이 설치돼 있는지 확인해 주세요.'));
  };

  const keyChanged = !!status?.configured && !!state.apiKey && !!status.keyHint && status.keyHint !== state.apiKey.slice(-4);
  const bot = status?.botUsername ? `@${status.botUsername}` : '봇';

  return (
    <Card>
      <Title>📨 텔레그램으로 도로시 부르기</Title>
      <Body muted>텔레그램에서 도로시에게 회사 현황·항차·화물·돈·미수금을 물어볼 수 있어요. 조회만 되고, 고객에게 보내기·저장은 앱에서만 해요.</Body>

      {!companyOk ? (
        <Body muted>회사 서버 연결이 먼저 필요해요. 위 &apos;회사 현황 연결&apos;에서 주소와 토큰을 넣어 주세요.</Body>
      ) : status === null ? (
        <>
          <Body muted>{loadError || '연결 상태 확인 중…'}</Body>
          {!!loadError && <Button label="다시 확인" variant="ghost" onPress={() => refresh(true)} />}
        </>
      ) : !status.configured ? (
        <>
          <Text style={[styles.step, { color: t.text }]}>① 텔레그램에서 @BotFather → /newbot 으로 봇을 만들고, 받은 토큰을 붙여 넣어요.</Text>
          <Button label="BotFather 열기" variant="ghost" onPress={() => openLink('https://t.me/BotFather')} />
          <Input
            value={tokenInput}
            onChangeText={setTokenInput}
            placeholder="봇 토큰 (123456789:AA…)"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
          />
          <Text style={[styles.step, { color: t.text }]}>② [연결]을 누르면 회사 서버에 봇이 연결돼요.</Text>
          {!state.apiKey && <Body muted>Claude API 키가 먼저 필요해요(설정 → 도로시 두뇌).</Body>}
          <Button label={busy ? '연결 중…' : '연결'} onPress={connect} disabled={busy || !tokenInput.trim() || !state.apiKey} />
        </>
      ) : !status.paired ? (
        <>
          {code ? (
            <View style={[styles.codeBox, { borderColor: t.border, backgroundColor: t.bg }]}>
              <Text style={[styles.step, { color: t.text }]}>③ 텔레그램에서 {bot}에게 이렇게 보내 주세요</Text>
              <Text selectable style={[styles.code, { color: t.accent }]}>
                /start {code.code}
              </Text>
              <Body muted>10분 안에 보내야 해요. 연결되면 여기에 바로 표시돼요.</Body>
              <Button label="텔레그램 열기" onPress={() => openLink(telegramBotLink(status.botUsername, code.code))} />
            </View>
          ) : (
            <>
              <Body>{bot} 봇은 준비됐어요. 사장님 텔레그램과 짝을 지으면 끝나요.</Body>
              <Button label={busy ? '받는 중…' : '연결 코드 받기'} onPress={newCode} disabled={busy} />
            </>
          )}
          <Button label="연결 끊기" variant="danger" onPress={disconnect} disabled={busy} />
        </>
      ) : (
        <>
          <Text style={[styles.step, { color: t.text }]}>✅ {bot}와 연결됐어요. 텔레그램에서 도로시에게 물어보세요.</Text>
          {status.webhookOk === false && (
            <Body muted>
              ⚠️ 텔레그램이 회사 서버로 메시지를 못 보내고 있어요{status.webhookError ? ` (${status.webhookError})` : ''}. [다시 연결]을 눌러 주세요.
            </Body>
          )}
          {keyChanged && (
            <Body muted>앱의 Claude 키가 바뀌었어요. 텔레그램 도로시는 아직 예전 키(…{status.keyHint})를 써요.</Body>
          )}
          {(keyChanged || status.webhookOk === false) && (
            <Button label={busy ? '보내는 중…' : keyChanged ? '새 키 보내기' : '다시 연결'} variant="ghost" onPress={() => sendKeyAndConnect('')} disabled={busy} />
          )}
          <Button label="텔레그램 열기" variant="ghost" onPress={() => openLink(telegramBotLink(status.botUsername))} />
          <Button label="연결 끊기" variant="danger" onPress={disconnect} disabled={busy} />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  step: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
  codeBox: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 8 },
  code: { fontSize: 26, fontWeight: '800', letterSpacing: 2, textAlign: 'center', paddingVertical: 4 },
});
