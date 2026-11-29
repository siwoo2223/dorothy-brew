import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { hideStandbyShortcut, showStandbyShortcut } from '../lib/notifications';
import { useStore, VoiceOnOpen } from '../lib/store';
import { useTheme } from '../lib/theme';
import { voiceInputAvailable } from '../lib/voice';
import { forgetVoiceWord, learnedWords, loadVoiceVocab, subscribeVoiceVocab } from '../lib/voiceVocab';
import { Body, Button, Card, Title } from './ui';

const OPTIONS: { value: VoiceOnOpen; label: string }[] = [
  { value: 'off', label: '끄기' },
  { value: 'listen', label: '바로 듣기' },
  { value: 'standby', label: '대기 모드' },
];

export function VoiceCard() {
  const t = useTheme();
  const { state, actions } = useStore();
  // 받아쓰기에서 사장님이 두 번 고친 단어(다음부터 그 단어로 알아듣게 인식기에 알려 준다).
  const [learned, setLearned] = useState<string[]>(() => learnedWords());
  useEffect(() => {
    const unsub = subscribeVoiceVocab(() => setLearned(learnedWords()));
    loadVoiceVocab().catch(() => {});
    return unsub;
  }, []);
  const forget = (word: string) =>
    Alert.alert('배운 단어 지우기', `'${word}'를 지울까요? 다음부터 이 단어를 따로 챙기지 않아요.`, [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => { forgetVoiceWord(word).catch(() => {}); } },
    ]);
  if (!voiceInputAvailable()) {
    return (
      <Card>
        <Title>음성 호출</Title>
        <Body muted>음성 인식은 설치용 앱(APK)에서 쓸 수 있어요. README의 “휴대폰에 설치하기”를 참고해 주세요.</Body>
      </Card>
    );
  }
  return (
    <Card>
      <Title>음성 호출</Title>
      <Body muted>앱을 열 때 어떻게 할지 골라 주세요. 대기 모드에서는 화면이 켜진 동안 &quot;도로시야&quot;라고 부르면 바로 대답해요.</Body>
      <View style={styles.row}>
        {OPTIONS.map((o) => {
          const active = state.voiceOnOpen === o.value;
          return (
            <Pressable
              key={o.value}
              onPress={() => actions.setVoiceOnOpen(o.value)}
              style={[styles.pill, { borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' }]}
            >
              <Text style={{ color: active ? t.accentText : t.text }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.hr} />
      <Body>🎙️ 말로 입력하기</Body>
      <Body muted>
        입력칸을 <Text style={{ fontWeight: '700' }}>길게 누르고</Text> 말한 뒤 손을 떼요. 누른 채 왼쪽으로 밀면 취소돼요. 짧게 누르면 평소처럼 글을 써요. 오른쪽 🎤는 한 번 눌러 받아쓰고 ■를 눌러 멈춰요. 도로시가 말할 때 화면을 누르면 멈춰요.
      </Body>
      <View style={styles.toggleRow}>
        <View style={{ flex: 1 }}>
          <Body>📤 손 떼면 바로 보내기</Body>
          <Body muted>
            꺼짐(기본): 말한 내용이 입력칸에 들어가요. 틀린 글자를 고친 뒤 ↑로 보내요. 켜짐: 손을 떼자마자 보내요(빠르지만 틀려도 그대로 가요).
          </Body>
        </View>
        <Switch
          value={state.voiceAutoSend}
          onValueChange={(on) => actions.setVoiceAutoSend(on)}
          trackColor={{ true: t.accent }}
        />
      </View>
      <View style={styles.hr} />
      <View style={styles.toggleRow}>
        <View style={{ flex: 1 }}>
          <Body>🧠 고급 받아쓰기 (회사 Gemini)</Body>
          <Body muted>
            켜짐(기본): 폰이 들은 글자가 바로 입력칸에 뜨고, 1~2초 뒤 회사 서버 Gemini가 물류 용어·이름을 바로잡아 줘요(회사 연결 필요). 폰이 아무 말도 못 들었거나 결과가 원래 말과 너무 다르면 서버 결과는 버려요.
          </Body>
        </View>
        <Switch
          value={state.voiceHiAccuracy}
          onValueChange={(on) => actions.setVoiceHiAccuracy(on)}
          trackColor={{ true: t.accent }}
        />
      </View>
      <View style={styles.hr} />
      <Body>📚 배운 단어</Body>
      <Body muted>받아쓴 글에서 같은 단어를 두 번 고쳐 보내면 기억해서, 다음부터 그 단어로 더 잘 알아들어요(예: 차량 → 출항). 누르면 지울 수 있어요.</Body>
      {learned.length > 0 ? (
        <View style={styles.row}>
          {learned.map((w) => (
            <Pressable key={w} onPress={() => forget(w)} accessibilityLabel={`${w} 지우기`} style={[styles.pill, { borderColor: t.border }]}>
              <Text style={{ color: t.text }}>{w}  ✕</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <Body muted>아직 없어요.</Body>
      )}
      {Platform.OS === 'android' && (
        <>
          <View style={styles.hr} />
          <View style={styles.toggleRow}>
            <View style={{ flex: 1 }}>
              <Body>🔒 잠금화면에 대기 바로가기</Body>
              <Body muted>
                잠금화면·알림창에 &quot;👂 도로시 대기&quot; 알림을 상시 띄워요. 한 번 누르면 화면이 켜지며 바로 대기 모드로 들어가요. (화면 꺼진 채 앱이 혼자 듣는 건 안드로이드가 막아요.)
              </Body>
            </View>
            <Switch
              value={state.standbyShortcut}
              onValueChange={async (on) => {
                actions.setStandbyShortcut(on);
                if (on) await showStandbyShortcut();
                else await hideStandbyShortcut();
              }}
              trackColor={{ true: t.accent }}
            />
          </View>
          <View style={styles.hr} />
          <Body>빅스비처럼 바로 부르기 (갤럭시)</Body>
          <Body muted>
            • 측면 버튼 두 번 누르기: 설정 → 유용한 기능 → 측면 버튼 → 두 번 누르기 → 앱 열기 → 도로시{'\n'}
            • 기본 디지털 비서로 지정: 설정 → 애플리케이션 → 기본 앱 선택 → 디지털 어시스턴트 앱 → 도로시. 그러면 화면 아래 모서리에서 대각선으로 쓸어 올려도 도로시가 열려요.{'\n'}
            • 빅스비로: &quot;하이 빅스비, 도로시 열어 줘&quot;
          </Body>
          <Button label="휴대폰 기본 앱 설정 열기" variant="ghost" onPress={() => Linking.sendIntent('android.settings.MANAGE_DEFAULT_APPS_SETTINGS').catch(() => Linking.openSettings())} />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(127,127,127,0.25)', marginVertical: 4 },
});
