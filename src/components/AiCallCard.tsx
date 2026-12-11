import { useCallback, useEffect, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';

import { aiCallConnect, aiCallDisconnect, aiCallEnabled, aiCallStatus, setAiCallEnabled, type AiCallStatus } from '../lib/aiCall';
import { setCompanyConfig } from '../lib/company';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Input, Title } from './ui';

/**
 * '📞 대신 전화 (보류·준비 중)' (wave4 PB · P10): 기본 꺼짐. 켜고 ElevenLabs·Twilio 값을 넣기 전에는 도로시에게 전화 도구가
 * 아예 없다. 켜도 통화마다 확인 카드의 [전화 걸기]를 눌러야만 건다.
 */
export function AiCallCard() {
  const t = useTheme();
  const { state } = useStore();
  const companyOk = !!state.companyUrl && !!state.companyToken;
  const [on, setOn] = useState(false);
  const [status, setStatus] = useState<AiCallStatus | null>(null);
  const [err, setErr] = useState('');
  const [key, setKey] = useState('');
  const [agent, setAgent] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    if (!companyOk) return;
    setCompanyConfig(state.companyUrl, state.companyToken);
    aiCallStatus()
      .then((s) => {
        setStatus(s);
        setErr('');
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [companyOk, state.companyUrl, state.companyToken]);

  useEffect(() => {
    aiCallEnabled().then(setOn);
  }, []);
  useEffect(() => {
    if (on) refresh();
  }, [on, refresh]);

  const toggle = (v: boolean) => {
    if (!v) {
      setAiCallEnabled(false).then(() => setOn(false));
      return;
    }
    Alert.alert(
      '대신 전화를 켤까요? (시범)',
      '필리핀 업무 번호(영어)·한국 번호(한국어)에 AI가 전화해 정보를 묻고 받아 적어요. 한국 대표번호(1588 등)는 해외에서 걸리지 않아요. 통화마다 [전화 걸기]를 눌러야만 걸려요.\n\n· Twilio(필리핀 번호 월 사용료+분당 요금)와 ElevenLabs 계정·요금이 들어요.\n· AI라고 밝히고 받아 적는다고 말해요(필리핀은 녹음에 모든 당사자 동의 필요로 읽힘).\n· 상대가 끊거나 안 받을 수 있어요.',
      [
        { text: '취소', style: 'cancel' },
        { text: '켜기', onPress: () => setAiCallEnabled(true).then(() => setOn(true)) },
      ],
    );
  };

  const save = async () => {
    setBusy(true);
    try {
      const r = await aiCallConnect({ elevenlabs_key: key.trim(), agent_id: agent.trim(), phone_number_id: phone.trim() });
      if (!r.ok) setErr(r.message);
      else {
        setKey('');
        Alert.alert('저장했어요', r.message);
        refresh();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Title>📞 대신 전화 (보류·준비 중)</Title>
        </View>
        <Switch value={on} onValueChange={toggle} disabled={!companyOk} />
      </View>
      <Body muted>
        {on
          ? '켜져 있어요. 통화마다 확인 카드의 [전화 걸기]를 눌러야만 걸려요. 필리핀 번호는 마닐라 업무시간(월~토 09~18시), 한국 번호는 한국 업무시간(월~금 09~18시)·하루 5통만.'
          : '꺼져 있어요(기본). 꺼져 있으면 도로시는 대신 전화를 걸 수 없어요. 지금처럼 전화 앱만 띄워 드려요.'}
      </Body>
      {on && companyOk && (
        <>
          {status?.configured ? (
            <>
              <Body>
                서버 설정 있음(키 끝 {status.key_hint}) · 오늘 {status.today}/{status.day_max}통 · {status.hours}
                {status.countries?.length ? ` · 걸 수 있는 나라: ${status.countries.map((c) => (c === 'KR' ? '한국' : c === 'PH' ? '필리핀' : c)).join('·')}` : ''}
              </Body>
              <Button
                label="서버 설정 지우기"
                variant="danger"
                onPress={() => aiCallDisconnect().then(refresh).catch(() => undefined)}
              />
            </>
          ) : (
            <>
              <Body muted>ElevenLabs 에이전트(Twilio 필리핀 번호를 가져온 것)의 값을 넣으면 회사 서버에만 저장돼요. 넣기 전에는 전화가 안 걸려요.</Body>
              <Input value={key} onChangeText={setKey} placeholder="ElevenLabs API 키" autoCapitalize="none" secureTextEntry />
              <Input value={agent} onChangeText={setAgent} placeholder="에이전트 id" autoCapitalize="none" />
              <Input value={phone} onChangeText={setPhone} placeholder="전화번호 id (ElevenLabs에 가져온 Twilio 번호)" autoCapitalize="none" />
              <Button label={busy ? '저장 중…' : '서버에 저장'} onPress={save} disabled={busy || !key.trim() || !agent.trim() || !phone.trim()} />
            </>
          )}
        </>
      )}
      {!companyOk && <Body muted>회사 현황 연결이 있어야 켤 수 있어요.</Body>}
      {!!err && <Text style={{ color: t.danger, fontSize: 13 }}>{err}</Text>}
    </Card>
  );
}
