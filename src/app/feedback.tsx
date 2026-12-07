import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, ScrollView, Share } from 'react-native';

import { Body, Button, Card, Input, Title } from '../components/ui';
import { DevRequestList } from '../components/DevRequestList';
import { SendConfirmCard } from '../components/SendConfirmCard';
import type { PendingAction } from '../lib/assistant';
import * as brainStore from '../lib/brain';
import { devConnected, draftDevRequest, sendDevDraft } from '../lib/devRequest';
import { publicNames } from '../lib/devRequestLogic';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { readErrorLog } from '../lib/errorLog';
import { CURRENT_BUILD } from '../lib/update';

/**
 * 개발 요청 · 건의: 사장이 "이게 안 돼요 / 이렇게 됐으면"을 앱 안에서 적는다.
 * '개발 요청 연결'(설정)이 돼 있으면 채팅과 똑같이 확인 카드 [요청 보내기 · 고치기 · 취소]로 GitHub에 올리고
 * (AI 개발자가 고쳐 PR을 연다), 아래 '내 요청'에서 진행 상황을 본다. 연결 전이면 예전처럼 공유(카톡·메일·복사)로 보낸다.
 */
export default function Feedback() {
  const t = useTheme();
  const { state } = useStore();
  const [text, setText] = useState('');
  const [connected, setConnected] = useState<boolean | null>(null);
  const [pending, setPending] = useState<Extract<PendingAction, { kind: 'devRequest' }> | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [sent, setSent] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  // 설정에서 연결하고 돌아오면 바로 반영되게, 화면에 들어올 때마다 확인한다.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      devConnected()
        .then((c) => {
          if (alive) setConnected(c);
        })
        .catch(() => {});
      return () => {
        alive = false;
      };
    }, []),
  );

  const brain =
    state.model === 'opus' ? 'Claude(고급)' :
    state.model === 'haiku' ? 'Claude(기본)' :
    state.model === 'server' ? '내 서버' : '폰(로컬)';
  // 앱 버전(1.0.0)은 빌드마다 같아서, 실제로 어떤 빌드인지 알려면 빌드 번호가 필요하다.
  const version = `빌드 ${CURRENT_BUILD || '개발판'} (앱 ${(Constants.expoConfig?.version as string) || '1.0.0'})`;

  // 연결 전: 버전·기기·최근 오류 10줄을 묶어 공유창으로(예전 방식). 키·토큰은 기록할 때 이미 가려진다.
  const compose = async () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const errors = await readErrorLog().catch(() => []);
    const recent = errors.slice(-10).map((e) => `- ${e.at.slice(5, 16).replace('T', ' ')} ${e.where}: ${e.message}`);
    return (
      `[도로시 건의·버그 신고]\n작성: ${stamp}\n\n■ 내용\n${text.trim()}\n\n■ 앱 정보 (고치는 데 도움돼요)\n- 버전: ${version}\n- 기기: ${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${Platform.Version}\n- 두뇌: ${brain}` +
      (recent.length ? `\n\n■ 최근 오류\n${recent.join('\n')}` : '')
    );
  };

  // 가릴 거래처·사람 이름(휴대폰 자료에서). 소스에는 이름을 적지 않는다.
  const names = () => publicNames({ followups: state.followups, todoCandidates: state.todoCandidates, memories: state.memories });

  const needText = () => {
    if (text.trim()) return false;
    Alert.alert('내용을 적어 주세요', '무엇이 안 되는지 / 어떻게 됐으면 좋겠는지 한두 줄이면 돼요.');
    return true;
  };

  const share = async () => {
    if (needText()) return;
    try {
      await Share.share({ message: await compose() });
    } catch {
      Alert.alert('공유를 열지 못했어요', '잠시 후 다시 시도해 주세요.');
    }
  };

  /** 확인 카드만 띄운다 — 실제로 올리는 건 카드의 [요청 보내기]. */
  const prepare = async () => {
    if (needText() || preparing) return;
    setPreparing(true);
    setSent('');
    try {
      const draft = await draftDevRequest({ what: text.trim(), model: state.model, names: names() });
      if (draft) setPending({ id: `dev-${Date.now().toString(36)}`, kind: 'devRequest', ...draft, redactNames: names() });
    } finally {
      setPreparing(false);
    }
  };

  const onSend = async (a: PendingAction) => {
    if (a.kind !== 'devRequest') return;
    // 공개 저장소: [고치기]로 고친 글도 보내기 직전에 다시 가린다(키·토큰·금액·거래처 이름).
    let r: { number: number };
    try {
      r = await sendDevDraft(a, a.redactNames ?? names());
    } catch (e) {
      // 채팅과 같이: GitHub(토큰 권한 등)이 막히면 사장님 드라이브 Leo-Brain/_개발요청 에 남긴다.
      // 드라이브도 연결 전이면 카드에 이유와 [공유창으로 보내기]가 뜬다.
      if (!(await brainStore.brainAvailable().catch(() => false))) throw e;
      const why = (e instanceof Error ? e.message : String(e)).split('\n')[0];
      const path = await brainStore.saveDevRequest(a.title.replace(/\s+/g, ' ').trim(), `${a.text}\n\n---\n${a.appendix}`);
      setPending(null);
      setText('');
      setSent(`✅ ${path} 에 넣었어요. 개발 담당이 정해진 시간마다 확인해서 고쳐요.\n(GitHub로는 못 보냈어요 — ${why})`);
      return;
    }
    setPending(null);
    setText('');
    setSent(`✅ 보냈어요 (#${r.number}). AI 개발자가 작업하면 아래 '내 요청'에서 진행 상황이 바뀌어요.`);
    setRefreshKey((k) => k + 1);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
      <Card>
        <Title>🛠️ 개발 요청 · 건의</Title>
        <Body muted>
          {connected
            ? '안 되는 것·불편한 것·바라는 것을 적어 주세요. 빌드·기기 정보와 최근 오류를 붙여 AI 개발자(Claude)에게 보내요. 고쳐지면 새 빌드로 들어와요. 채팅에서 "도로시, 이거 고쳐줘"라고 해도 돼요.'
            : '안 되는 것·불편한 것·바라는 것을 적어 주세요. 버전·기기 정보까지 묶어서 한 번에 공유할 수 있어요.'}
        </Body>
      </Card>

      <Card>
        <Input
          value={text}
          onChangeText={setText}
          placeholder={'예) 출항 스케줄에서 선사 새로고침을 눌렀는데 아무 반응이 없어요.\n예) 견적서에 회사 로고도 넣어주면 좋겠어요.'}
          multiline
          style={{ minHeight: 140, textAlignVertical: 'top' }}
        />
        {connected ? (
          <>
            {!pending && <Button label={preparing ? '정리하는 중…' : '요청 준비하기'} onPress={prepare} disabled={preparing} />}
            {!!sent && <Body>{sent}</Body>}
            <Body muted>화면 캡처는 함께 안 올라가요. 캡처에 보이는 화면·오류 문구를 글로 적어 주시면 돼요.</Body>
          </>
        ) : (
          <>
            <Body muted>
              첨부할 화면 캡처가 있으면, 공유한 글과 함께 사진도 올려 주세요(캡처는 글에 자동으로 안 담겨요).
              {connected === false ? ' 설정 → 🛠️ 개발 요청 연결을 해 두면 여기서 바로 AI 개발자에게 보낼 수 있어요.' : ''}
            </Body>
            <Button label="📤 공유하기 (클로드에 붙여넣기)" onPress={share} />
            {connected === false && <Button label="개발 요청 연결하기 (설정)" variant="ghost" onPress={() => router.navigate('/settings')} />}
          </>
        )}
      </Card>

      {/* 확인 카드는 카드 밖에 둬서 좁은 화면(360dp)에서도 버튼 셋이 넉넉하게 들어가게. */}
      {connected && pending && <SendConfirmCard key={pending.id} action={pending} onSend={onSend} onCancel={() => setPending(null)} />}

      {connected && <DevRequestList refreshKey={refreshKey} />}

      <Button label="닫기" variant="ghost" onPress={() => router.back()} />
    </ScrollView>
  );
}
