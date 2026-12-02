import { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, Platform, StyleSheet, Switch, Text, View } from 'react-native';

import type { ModelChoice } from '../lib/assistant';
import { apiKeyShapeProblem, cleanApiKey } from '../lib/apiKeyShape';
import { setCompanyOwner, getCompanyOwner } from '../lib/company';
import { scheduleDailyBriefing } from '../lib/notifications';
import { createPairing, takePairing } from '../lib/pair';
import { formatPairCode, normalizePairCode, pairCodeProblem } from '../lib/pairCrypto';
import { useStore, type StoreActions } from '../lib/store';
import { resetSyncMeta, subscribeSync, syncNow, syncStatus } from '../lib/sync';
import { pairSettingsOf, type PairSettings } from '../lib/syncMerge';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Input, Title } from './ui';

const MODELS: ModelChoice[] = ['local', 'haiku', 'opus', 'server'];

/** '방금' · '5분 전' · '3시간 전' · 날짜. */
function ago(ms: number): string {
  if (!ms) return '아직 안 했어요';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** 받은 설정을 이 기기에 넣는다(설정 화면이 저장하는 것과 같은 길로). 넣지 못한 것은 이유를 돌려준다. */
async function applyPairSettings(d: PairSettings, actions: StoreActions): Promise<string[]> {
  const notes: string[] = [];
  actions.setCompanyUrl(d.companyUrl);
  actions.setCompanyToken(d.companyToken);
  if (d.apiKey) {
    const key = cleanApiKey(d.apiKey);
    const problem = apiKeyShapeProblem(key);
    if (problem) notes.push(`Claude API 키는 넣지 않았어요: ${problem}`);
    else actions.setApiKey(key);
  } else {
    notes.push('폰에 Claude API 키가 없어서 키는 못 옮겼어요.');
  }
  actions.setWorkspaceId(d.workspaceId);
  if (d.serverBrain.url.trim()) actions.setServerBrain(d.serverBrain);
  let model = (MODELS as string[]).includes(d.model) ? (d.model as ModelChoice) : 'haiku';
  // 휴대폰 두뇌는 컴퓨터(웹)에서 못 돈다. 서버 두뇌는 주소가 있어야.
  if ((model === 'local' && Platform.OS === 'web') || (model === 'server' && !d.serverBrain.url.trim())) model = 'haiku';
  actions.setModel(model);
  if (d.profile.name.trim() || d.profile.about.trim()) actions.setProfile(d.profile);
  actions.setAutoUpgrade(d.autoUpgrade);
  if (d.pricing) actions.setPricing(d.pricing);
  actions.setFxRooms(d.fxRooms);
  actions.setTodoRooms(d.todoRooms);
  if (d.styleProfile?.guide?.trim()) actions.setStyleProfile(d.styleProfile);
  if (d.briefingHour === null || Platform.OS === 'web') actions.setBriefingHour(d.briefingHour);
  else if (await scheduleDailyBriefing(d.briefingHour).catch(() => false)) actions.setBriefingHour(d.briefingHour);
  if (d.companyOwner) await setCompanyOwner(d.companyOwner);
  actions.setSyncOn(true);
  // 새로 연결했으니 서버와 처음부터 맞춘다.
  await resetSyncMeta();
  return notes;
}

/** 폰 ↔ 컴퓨터: 연결 코드로 설정 옮기기 + 계속 같이 맞추기(동기화). */
export function SyncCard() {
  const t = useTheme();
  const { state, actions, getState } = useStore();
  const sync = useSyncExternalStore(subscribeSync, syncStatus, syncStatus);
  const connected = !!state.companyUrl && !!state.companyToken;

  // 폰 쪽: 만든 코드
  const [making, setMaking] = useState(false);
  const [pair, setPair] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(0);
  // 컴퓨터 쪽: 받아 오기
  const [url, setUrl] = useState(state.companyUrl);
  const [code, setCode] = useState('');
  const [taking, setTaking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // 컴퓨터(웹)에서는 Alert 창이 안 뜬다: 결과를 카드 안에도 적는다.
  const [notice, setNotice] = useState<{ title: string; text: string; bad?: boolean } | null>(null);
  const say = (title: string, text: string, bad = false) => {
    setNotice({ title, text, bad });
    if (Platform.OS !== 'web') Alert.alert(title, text);
  };

  useEffect(() => {
    if (!pair) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [pair]);

  const makeCode = async () => {
    setMaking(true);
    setNotice(null);
    try {
      const st = getState();
      const owner = await getCompanyOwner().catch(() => '');
      setPair(await createPairing(pairSettingsOf(st, owner)));
    } catch (e) {
      say('코드를 못 만들었어요', e instanceof Error ? e.message : String(e), true);
    } finally {
      setMaking(false);
    }
  };

  const take = async () => {
    const problem = pairCodeProblem(code);
    if (problem) {
      say('코드를 확인해 주세요', problem, true);
      return;
    }
    setTaking(true);
    setNotice(null);
    try {
      const d = await takePairing(url.trim() || state.companyUrl, normalizePairCode(code));
      const notes = await applyPairSettings(d, actions);
      setCode('');
      say('다 옮겼어요! 🎉', ['폰의 설정을 이 기기에 넣었어요. 이제 대화·기억·할 일도 폰과 같이 맞춰져요.', ...notes].join('\n\n'));
    } catch (e) {
      say('가져오지 못했어요', e instanceof Error ? e.message : String(e), true);
    } finally {
      setTaking(false);
    }
  };

  const runNow = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      await syncNow();
    } catch (e) {
      say('동기화하지 못했어요', e instanceof Error ? e.message : String(e), true);
    } finally {
      setSyncing(false);
    }
  };

  // 코드를 막 만들어 아직 시계가 안 돌았으면(now=0) 10분 그대로.
  const left = pair ? (now ? Math.max(0, Math.round((pair.expiresAt - now) / 1000)) : 600) : 0;

  return (
    <Card>
      <Title>💻 폰 ↔ 컴퓨터</Title>
      {connected ? (
        <>
          <Body muted>컴퓨터(브라우저)에서도 도로시를 쓸 수 있어요. 대화·기억·할 일·회신 대기·문서·일지·지출과 설정이 회사 서버를 거쳐 같이 맞춰져요. API 키·토큰 같은 비밀은 처음 연결할 때만 코드로 잠가서 옮겨요.</Body>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Body>🔄 폰·컴퓨터 같이 맞추기</Body>
              <Body muted>{sync.running || syncing ? '맞추는 중…' : `마지막 동기화: ${ago(sync.lastSyncAt)}`}</Body>
            </View>
            <Switch value={state.syncOn} onValueChange={(on) => actions.setSyncOn(on)} trackColor={{ true: t.accent }} />
          </View>
          {!!sync.lastError && state.syncOn && <Text style={{ color: t.danger, fontSize: 13 }}>⚠️ {sync.lastError}</Text>}
          {state.syncOn && <Button label={syncing || sync.running ? '맞추는 중…' : '지금 동기화'} variant="ghost" onPress={runNow} disabled={syncing || sync.running} />}

          <View style={[styles.box, { borderTopColor: t.border }]}>
            <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>폰에서 컴퓨터로 설정 옮기기</Text>
            {pair && left > 0 ? (
              <>
                <Text selectable style={[styles.code, { color: t.accent }]}>{formatPairCode(pair.code)}</Text>
                <Body>10분 안에 컴퓨터 도로시 설정에서 넣어 주세요</Body>
                <Body muted>
                  남은 시간 {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} · 한 번 쓰면 사라져요.
                </Body>
                <Button label="닫기" variant="ghost" onPress={() => setPair(null)} />
              </>
            ) : (
              <>
                <Body muted>
                  {pair ? '시간이 지났어요. 새 코드를 만들어 주세요. ' : ''}컴퓨터에서 도로시를 열고 설정 → 💻 폰 ↔ 컴퓨터에 이 코드를 넣으면, 회사 연결·API 키·단가·방 목록 같은 설정이 한 번에 옮겨져요.
                </Body>
                <Button label={making ? '코드 만드는 중…' : '💻 컴퓨터 연결 코드 만들기'} onPress={makeCode} disabled={making} />
              </>
            )}
          </View>
        </>
      ) : (
        <>
          <Body muted>폰에서 쓰던 도로시 설정을 이 기기로 가져와요. 폰의 설정 → 💻 폰 ↔ 컴퓨터에서 &quot;컴퓨터 연결 코드 만들기&quot;를 누르면 코드가 나와요.</Body>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>📲 폰에서 설정 가져오기</Text>
          <Body muted>1. 회사 주소 (폰의 설정 → 회사 현황 연결에 있는 주소)</Body>
          <Input value={url} onChangeText={setUrl} placeholder="https://…/backend/api/dorothy_report.php" autoCapitalize="none" autoCorrect={false} />
          <Body muted>2. 폰에 보이는 연결 코드</Body>
          <Input
            value={code}
            onChangeText={(v) => setCode(v.toUpperCase())}
            placeholder="XXXX-XXXX"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={12}
            style={styles.codeInput}
          />
          <Button label={taking ? '가져오는 중…' : '📲 폰에서 설정 가져오기'} onPress={take} disabled={taking || !code.trim() || !(url.trim() || state.companyUrl)} />
        </>
      )}
      {notice && (
        <View style={[styles.notice, { borderColor: notice.bad ? t.danger : t.accent }]}>
          <Text style={{ color: notice.bad ? t.danger : t.accent, fontSize: 14, fontWeight: '800' }}>{notice.title}</Text>
          <Text style={{ color: t.text, fontSize: 13, lineHeight: 19 }}>{notice.text}</Text>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  box: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, marginTop: 4, gap: 6 },
  code: { fontSize: 38, fontWeight: '800', letterSpacing: 4, textAlign: 'center', marginVertical: 6, fontVariant: ['tabular-nums'] },
  notice: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 4, marginTop: 4 },
  codeInput: { fontSize: 22, letterSpacing: 3, textAlign: 'center' },
});
