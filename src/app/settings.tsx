import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { ReactNode, useState } from 'react';
import { Alert, LayoutAnimation, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, UIManager, View } from 'react-native';

import { DepositMatchCard } from '../components/DepositMatchCard';
import { Body, Button, Card, Input, Title } from '../components/ui';
import { SetupCard } from '../components/SetupCard';
import { CompanyCard } from '../components/CompanyCard';
import { ShipsGoCard } from '../components/ShipsGoCard';
import { SyncCard } from '../components/SyncCard';
import { TelegramCard } from '../components/TelegramCard';
import { MailboxCard } from '../components/MailboxCard';
import { WordPressCard } from '../components/WordPressCard';
import { AiCallCard } from '../components/AiCallCard';
import { WeeklyReportCard } from '../components/WeeklyReportCard';
import { GoogleCard } from '../components/GoogleCard';
import { BackupCard } from '../components/BackupCard';
import { SheetsCard } from '../components/SheetsCard';
import { ImportCard } from '../components/ImportCard';
import { CallCard } from '../components/CallCard';
import { KeywordAlertCard } from '../components/KeywordAlertCard';
import { PhoneUplinkCard } from '../components/PhoneUplinkCard';
import { TodoWatchCard } from '../components/TodoWatchCard';
import { AdRoomCard } from '../components/AdRoomCard';
import { FxRoomCard } from '../components/FxRoomCard';
import { ReplyWatchCard } from '../components/ReplyWatchCard';
import { RecordingBackupCard } from '../components/RecordingBackupCard';
import { InboxCard } from '../components/InboxCard';
import { ProactiveCard } from '../components/ProactiveCard';
import { SelfProfileCard } from '../components/SelfProfileCard';
import { StyleLearnCard } from '../components/StyleLearnCard';
import { LocationCard } from '../components/LocationCard';
import { UpdateCard } from '../components/UpdateCard';
import { LocalBrainPanel } from '../components/LocalBrainPanel';
import { ServerBrainCard } from '../components/ServerBrainCard';
import { PricingCard } from '../components/PricingCard';
import { VoiceCard } from '../components/VoiceCard';
import { VoicePickerCard } from '../components/VoicePickerCard';
import { ElevenLabsCard } from '../components/ElevenLabsCard';
import { VoiceMatchCard } from '../components/VoiceMatchCard';
import { briefTimeLabel } from '../lib/briefItems';
import { DevRequestCard } from '../components/DevRequestCard';
import { CostCard } from '../components/CostCard';
import { DailyWrapCard } from '../components/DailyWrapCard';
import { DunningCard } from '../components/DunningCard';
import { FixedCostCard } from '../components/FixedCostCard';
import { MeetingBriefCard } from '../components/MeetingBriefCard';
import { OrderRelayCard } from '../components/OrderRelayCard';
import { ShipNoticeCard } from '../components/ShipNoticeCard';
import { SongjangCard } from '../components/SongjangCard';
import { EffectsCard, LevelCard, ProfileHeader, SkinCard } from '../components/SkinCard';
import { cancelDailyBriefing, scheduleDailyBriefing } from '../lib/notifications';
import { useStore } from '../lib/store';
import { checkApiKey } from '../lib/assistant';
import { apiKeyShapeProblem, cleanApiKey, maskApiKey } from '../lib/apiKeyShape';
import { useTheme } from '../lib/theme';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const HOURS = [6, 7, 8, 9];

// 펼쳐 둔 묶음을 기억한다(다시 열면 그대로). 앱을 열 때 한 번 읽어 둔다 — 읽기 전엔 기본값.
const OPEN_KEY = 'dorothy.settingsOpen';
let openMemo: Record<string, boolean> = {};
AsyncStorage.getItem(OPEN_KEY)
  .then((raw) => {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === 'object') openMemo = v as Record<string, boolean>;
  })
  .catch(() => {});
const rememberOpen = (title: string, open: boolean) => {
  openMemo = { ...openMemo, [title]: open };
  AsyncStorage.setItem(OPEN_KEY, JSON.stringify(openMemo)).catch(() => {});
};

/** 선택 칩(브리핑 시각·모델): 도트 스타일이면 네모 + 굵은 테두리 + 도트 글꼴. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      style={[styles.hour, { borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' }, t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: active ? t.accent : t.edge }]}
    >
      <Text style={{ color: active ? t.accentText : t.text, fontFamily: t.bodyFont }}>{label}</Text>
    </Pressable>
  );
}

export default function Settings() {
  const t = useTheme();
  const { state, loaded, actions } = useStore();
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(false);

  // 키를 저장하면 바로 Anthropic에 확인까지 한다 — 저장은 됐는데 대화가 안 되는 상황을 그 자리에서 알 수 있게.
  const verifyKey = async (apiKey: string, saved: boolean) => {
    setChecking(true);
    try {
      const r = await checkApiKey({ apiKey, workspaceId: state.workspaceId });
      Alert.alert(r.ok ? (saved ? '저장·확인 완료' : '키 정상') : saved ? '저장했지만 키가 안 돼요' : '키가 안 돼요', r.message);
    } finally {
      setChecking(false);
    }
  };

  const saveKey = () => {
    const clean = cleanApiKey(key);
    const problem = apiKeyShapeProblem(clean);
    if (problem) {
      // 잘못된 종류의 키로 잘 되던 키를 덮어쓰지 않는다.
      Alert.alert('저장하지 않았어요', problem);
      return;
    }
    actions.setApiKey(clean);
    setKey('');
    verifyKey(clean, true);
  };

  const setBriefing = async (hour: number | null) => {
    if (hour === null) {
      await cancelDailyBriefing();
      actions.setBriefingHour(null);
      return;
    }
    if (await scheduleDailyBriefing(hour)) actions.setBriefingHour(hour);
    else Alert.alert('알림 권한 필요', '휴대폰 설정에서 도로시의 알림을 허용해 주세요.');
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <ProfileHeader name={state.profile.name} />
      <UpdateCard />
      <SetupCard />

      <Section icon="🙂" title="나에 대해" hint="이름 · 소개" defaultOpen>
        {loaded && (
          // Re-mount when the stored profile changes (e.g. after an import) so the form never saves stale text over it.
          <ProfileCard key={`${state.profile.name}|${state.profile.about}`} />
        )}
      </Section>

      <Section icon="🎨" title="화면 꾸미기" hint="스타일 · 캐릭터 · 효과음 · 레벨">
        <SkinCard />
        <EffectsCard />
        <LevelCard />
      </Section>

      {/* 컴퓨터에서 처음 열면(회사 연결 없음) 펼쳐 둔다: 폰에서 설정을 가져오는 게 첫 할 일. */}
      <Section icon="💻" title="폰 ↔ 컴퓨터" hint="설정·기록 맞추기" defaultOpen={!state.companyToken}>
        <SyncCard />
      </Section>

      <Section icon="🧠" title="도로시 두뇌" hint="API 키 · 모델 · 비용">
        <Card>
          <Title>Claude API 키</Title>
          <Body muted>{state.apiKey ? `저장됨 (${maskApiKey(state.apiKey)}) — 콘솔(platform.claude.com → API Keys)의 키 끝 4자리와 같은지 비교해 보세요.` : '아직 없어요. Anthropic 콘솔에서 발급받을 수 있어요.'}</Body>
          <Input value={key} onChangeText={setKey} placeholder="sk-ant-api03-…" autoCapitalize="none" autoCorrect={false} secureTextEntry />
          <Button label="키 저장" onPress={saveKey} disabled={!key.trim() || checking} />
          {state.apiKey ? <Button label={checking ? '확인하는 중…' : '키 확인'} variant="ghost" onPress={() => verifyKey(state.apiKey, false)} disabled={checking} /> : null}
          <Button label="API 키 발급받기" variant="ghost" onPress={() => Linking.openURL('https://platform.claude.com/settings/keys')} />
          <WorkspaceField />
        </Card>
        <ModelCard />
        <CostCard />
        <ServerBrainCard />
      </Section>

      <Section icon="🎙️" title="음성" hint="목소리 · 받아쓰기">
        <VoiceCard />
        <VoicePickerCard />
        <ElevenLabsCard />
        <VoiceMatchCard />
      </Section>

      <Section icon="📱" title="내 폰 연결" hint="메시지 · 통화 · 녹음">
        <InboxCard />
        <PhoneUplinkCard />
        <KeywordAlertCard />
        <TodoWatchCard />
        <FxRoomCard />
        <AdRoomCard />
        <CallCard />
        <ReplyWatchCard />
        <RecordingBackupCard />
      </Section>

      <Section icon="🏢" title="회사·구글" hint="규칙집 · 거래처 연결 · 구글 · 스킬 · 백업 · PC">
        <Card>
          <Title>📜 회사 규칙집 · 🔗 거래처 연결</Title>
          <Body muted>
            규칙집: 운임·할인 기준, 사장님이 직접 볼 일, 하지 말 것 — 도로시가 무엇보다 먼저 지켜요. 거래처 연결: 거래처마다 보낼 카톡 방·메일을 확정해 두면 이름을
            짐작하지 않아요.
          </Body>
          <Button label="📜 회사 규칙집" variant="ghost" onPress={() => router.navigate('/rules')} />
          <Button label="🔗 거래처 연결" variant="ghost" onPress={() => router.navigate('/links')} />
        </Card>
        <GoogleCard />
        <Card>
          <Title>🧩 스킬 (Leo-Brain)</Title>
          <Body muted>위키 _스킬 폴더의 업무 지침서예요. 도로시가 필요할 때 꺼내 읽어요. 스킬마다 켜고 끌 수 있어요.</Body>
          <Button label="🧩 스킬 보기" variant="ghost" onPress={() => router.navigate('/skills')} />
          <Button label="🔌 앱·서비스 연결" variant="ghost" onPress={() => router.navigate('/connections')} />
        </Card>
        <BackupCard />
        <SheetsCard />
        <CompanyCard />
        <ShipsGoCard />
        <Card>
          <Title>🖥️ PC 원격 조작</Title>
          <Body muted>사무실 PC 화면을 보고 휴대폰으로 누르고 입력해요. 빨간 [중지]로 바로 멈출 수 있고, 모든 동작은 기록돼요. 회사 현황 연결이 필요해요.</Body>
          <Button label="🖥️ PC 원격 조작 열기" variant="ghost" onPress={() => router.navigate('/pc')} />
        </Card>
        <TelegramCard />
        <MailboxCard />
        <WordPressCard />
        <AiCallCard />
        <PricingCard />
        <WeeklyReportCard />
      </Section>

      <Section icon="🔔" title="알림·자동 챙김" hint="아침 브리핑 · 약속 전 브리핑 · 하루 결산 · 먼저 챙기기">
        <Card>
          <Title>☀️ 아침 브리핑 알림</Title>
          <Body muted>
            매일 정해진 시간에 알려 드려요. 알림 한 시간 전부터 브리핑을 미리 만들어 두면(휴대폰이 허용할 때) 알림에 오늘 먼저 할 일이 보여요. 도로시에게 &quot;브리핑 7시 반에&quot;라고 해도 바뀌어요.
          </Body>
          {state.briefingHour != null && !HOURS.includes(state.briefingHour) && (
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700', fontFamily: t.font }}>지금: 매일 {briefTimeLabel(state.briefingHour)}</Text>
          )}
          <View style={styles.hours}>
            {[null, ...HOURS].map((h) => (
              <Chip key={String(h)} label={h === null ? '끄기' : `${h}시`} active={state.briefingHour === h} onPress={() => setBriefing(h)} />
            ))}
          </View>
        </Card>
        <MeetingBriefCard />
        <DailyWrapCard />
        <DunningCard />
        <FixedCostCard />
        <OrderRelayCard />
        <ShipNoticeCard />
        <SongjangCard />
        <DepositMatchCard />
        <ProactiveCard />
        <SelfProfileCard />
        <StyleLearnCard />
        <LocationCard />
      </Section>

      <Section icon="📂" title="데이터" hint="가져오기 · 내 기록">
        <ImportCard />
        <Card>
          <Title>내 데이터</Title>
          <Body muted>
            기억 {state.memories.length}개 · 할 일 {state.tasks.length}개 · 문서 {state.documents.length}개 · 지출 {state.expenses.length}개 · 대화 {state.chat.length}개. 모두 이 기기에 저장되고, 대화할 때만 Claude에 전송돼요. 폰 ↔ 컴퓨터 동기화를 켜 두면 회사 서버를 거쳐 다른 기기와 같이 맞춰져요.
          </Body>
          <Button label="📄 내 견적·인보이스 보기" variant="ghost" onPress={() => router.navigate('/documents')} />
          <Button label="🧾 내 지출 기록 보기" variant="ghost" onPress={() => router.navigate('/expenses')} />
          <Button label="🔍 기록 검색 (회사 서버에 쌓인 앱·PC 기록)" variant="ghost" onPress={() => router.navigate('/logs')} />
          <Button
            label="대화 기록 지우기"
            variant="danger"
            onPress={() => Alert.alert('대화 기록 지우기', '기억과 할 일은 유지돼요.', [{ text: '취소' }, { text: '지우기', style: 'destructive', onPress: actions.clearChat }])}
          />
        </Card>
      </Section>

      {/* 개발 요청 연결(GitHub 토큰) + '내 요청'·건의 화면으로. 연결 전에도 건의는 공유로 보낼 수 있다. */}
      <DevRequestCard />
    </ScrollView>
  );
}

/**
 * A collapsible category: tap the header to show/hide its cards. Collapsed by default keeps the
 * settings screen short; the most-used group ("나에 대해") starts open. 펼침 여부는 기억한다(openMemo).
 * hint = 접혀 있을 때 안에 뭐가 있는지 한 줄. 도트 스타일이면 머리 아래에 도트 선 + 도트 글꼴.
 */
function Section({ icon, title, hint, defaultOpen = false, children }: { icon: string; title: string; hint?: string; defaultOpen?: boolean; children: ReactNode }) {
  const t = useTheme();
  const [open, setOpen] = useState(() => openMemo[title] ?? defaultOpen);
  return (
    <View>
      <Pressable
        onPress={() => {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setOpen((o) => {
            rememberOpen(title, !o);
            return !o;
          });
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={[styles.section, t.pixel && { borderBottomWidth: 2, borderColor: open ? t.accent : t.border }]}
      >
        <Text style={styles.sectionIcon}>{icon}</Text>
        <View style={{ flex: 1 }}>
          <Text style={[styles.sectionText, { color: open ? t.text : t.subtext, fontFamily: t.font }, t.pixel && { letterSpacing: 0 }]}>{title}</Text>
          {hint && !open ? <Text style={{ color: t.subtext, fontSize: 11, marginTop: 1, fontFamily: t.bodyFont, opacity: 0.8 }}>{hint}</Text> : null}
        </View>
        <Text style={{ color: open ? t.accent : t.subtext, fontSize: 14, fontFamily: t.font }}>{t.pixel ? (open ? '▼' : '▶') : open ? '▾' : '▸'}</Text>
      </Pressable>
      {open && <View style={styles.sectionBody}>{children}</View>}
    </View>
  );
}

const MODEL_OPTIONS = [
  {
    value: 'local',
    label: '📱 휴대폰 두뇌',
    note: '무료 · 대화가 휴대폰 밖으로 나가지 않음 · 인터넷 없이도 동작. 대신 덜 똑똑하고, 검색·캘린더·메일·자동 기억은 못 해요.',
  },
  { value: 'haiku', label: 'Claude Haiku', note: '빠르고 아주 저렴해요. 검색·캘린더·메일·자동 기억까지 다 해요.' },
  { value: 'opus', label: 'Claude Opus', note: '가장 똑똑하지만 약 40배 비싸요. 복잡한 고민이나 긴 글이 필요할 때만.' },
  {
    value: 'server',
    label: '🖥️ 내 서버 두뇌',
    note: '내 컴퓨터·서버에 올린 오픈 모델로 답해요(나만의 AI). 데이터가 밖으로 안 나가고 비용도 없어요. 아래 "내 서버 두뇌"에서 주소를 먼저 넣어 주세요. 검색·캘린더·자동 기억은 아직 못 해요.',
  },
] as const;

function ModelCard() {
  const t = useTheme();
  const { state, actions } = useStore();
  const current = MODEL_OPTIONS.find((o) => o.value === state.model) ?? MODEL_OPTIONS[0];
  return (
    <Card>
      <Title>도로시의 두뇌 (모델)</Title>
      <View style={styles.hours}>
        {MODEL_OPTIONS.map((o) => (
          <Chip key={o.value} label={o.label} active={state.model === o.value} onPress={() => actions.setModel(o.value)} />
        ))}
      </View>
      <Body muted>{current.note}</Body>
      {state.model === 'haiku' && (
        <View style={styles.upgradeRow}>
          <View style={{ flex: 1 }}>
            <Body>🧠 똑똑한 질문은 자동으로 고급 두뇌</Body>
            <Body muted>
              켜짐(기본): 회사 물량·숫자·분석·사진처럼 어려운 질문만 자동으로 Opus(고급)로 올려 클로드처럼 정확히 답해요(그 질문만 비용↑). 끄면 항상 빠르고 저렴한 Haiku로만 답해 가장 아껴 써요.
            </Body>
          </View>
          <Switch value={state.autoUpgrade} onValueChange={(on) => actions.setAutoUpgrade(on)} trackColor={{ true: t.accent }} />
        </View>
      )}
      <LocalBrainPanel />
    </Card>
  );
}

/** Only needed when the key isn't tied to a workspace (the API then asks for anthropic-workspace-id). */
function WorkspaceField() {
  const { state, actions } = useStore();
  const [value, setValue] = useState(state.workspaceId);
  return (
    <>
      <Body muted>워크스페이스 ID (선택) — &quot;not scoped to a workspace&quot; 오류가 날 때만 넣어요. 콘솔의 Settings → Workspaces에서 wrkspc_로 시작하는 ID를 복사하세요.</Body>
      <Input value={value} onChangeText={setValue} placeholder="wrkspc_…" autoCapitalize="none" autoCorrect={false} />
      <Button
        label={state.workspaceId ? '워크스페이스 ID 변경' : '워크스페이스 ID 저장'}
        variant="ghost"
        disabled={value.trim() === state.workspaceId}
        onPress={() => {
          actions.setWorkspaceId(value);
          Alert.alert('저장됨', value.trim() ? '이제 이 워크스페이스로 요청해요.' : '워크스페이스 ID를 지웠어요.');
        }}
      />
    </>
  );
}

function ProfileCard() {
  const { state, actions } = useStore();
  const [name, setName] = useState(state.profile.name);
  const [about, setAbout] = useState(state.profile.about);

  const save = () => {
    actions.setProfile({ name: name.trim(), about: about.trim() });
    Alert.alert('저장됨', '도로시가 이제 당신을 더 잘 알게 됐어요.');
  };

  return (
    <Card>
      <Title>나에 대해</Title>
      <Input value={name} onChangeText={setName} placeholder="이름 또는 호칭" />
      <Input
        value={about}
        onChangeText={setAbout}
        placeholder="자유롭게 소개해 주세요. 하는 일, 사는 곳, 가족, 관심사, 요즘 목표 등"
        multiline
        style={{ minHeight: 110, textAlignVertical: 'top' }}
      />
      <Button label="저장" onPress={save} />
    </Card>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  section: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, marginBottom: 2, paddingHorizontal: 6, paddingVertical: 8, minHeight: 44 },
  sectionIcon: { fontSize: 16 },
  sectionText: { fontSize: 13, fontWeight: '800', letterSpacing: 0.6 },
  sectionBody: { gap: 12 },
  hours: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hour: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  upgradeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
});
