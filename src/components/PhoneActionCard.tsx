import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import * as phone from '../lib/phoneControl';
import { useTheme } from '../lib/theme';

type Phase = 'ready' | 'working' | 'done' | 'cancelled';

/**
 * 도로시가 고른 휴대폰 동작 하나의 확인 카드(대화 안, #252 ①). 사장님이 [실행]을 눌러야만 그 앱에서 한 동작을 한다.
 * 실행하면 그 앱이 잠깐 앞으로 나왔다가 도로시로 돌아오고, 결과를 카드와 대화에 남긴다.
 */
export function PhoneActionCard({
  action,
  onCancel,
  onDone,
}: {
  action: phone.PhoneAction;
  onCancel: (a: phone.PhoneAction) => void;
  /** 실행이 끝났을 때(대화에 한 줄 남기기). */
  onDone?: (a: phone.PhoneAction, r: phone.PhoneResult) => void;
}) {
  const t = useTheme();
  const [phase, setPhase] = useState<Phase>('ready');
  const [result, setResult] = useState<phone.PhoneResult | null>(null);
  const [error, setError] = useState('');
  const busy = phase === 'working';

  const run = async () => {
    if (busy || phase === 'done') return;
    setPhase('working');
    setError('');
    try {
      const r = await phone.runApprovedPhoneAction(action);
      setResult(r);
      setPhase('done');
      onDone?.(action, r);
    } catch (e) {
      setPhase('ready');
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const cancel = () => {
    setPhase('cancelled');
    onCancel(action);
  };

  if (phase === 'cancelled') return null;

  const btn = (label: string, onPress: () => void, kind: 'main' | 'ghost') => (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      style={[
        styles.btn,
        kind === 'main' && { backgroundColor: t.accent },
        kind === 'ghost' && { backgroundColor: t.bg, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth },
        busy && { opacity: 0.5 },
      ]}
    >
      <Text style={[styles.btnText, { color: kind === 'ghost' ? t.subtext : t.accentText }]}>{label}</Text>
    </Pressable>
  );

  const ok = result?.ok === true;

  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: phase === 'done' ? t.border : t.accent }]}>
      <Text style={[styles.title, { color: t.text }]}>
        {phase === 'done' ? (ok ? '✅ 휴대폰에서 했어요' : '⚠️ 휴대폰에서 못 했어요') : '📱 휴대폰에서 이렇게 할까요?'}
      </Text>
      <Text selectable style={[styles.summary, { color: t.text }]}>{action.text}</Text>
      <Text selectable style={{ color: t.subtext, fontSize: 13 }}>{phone.describePhoneAction(action.cmd, action.args, action.target)}</Text>
      {!!action.app && <Text style={{ color: t.subtext, fontSize: 11 }} numberOfLines={1}>앱: {action.app}</Text>}
      {busy && <Text style={{ color: t.text, fontSize: 13 }}>그 앱을 잠깐 열어서 하는 중… (끝나면 도로시로 돌아와요)</Text>}
      {phase === 'done' && result && (
        <Text style={{ color: ok ? t.text : t.danger, fontSize: 14, fontWeight: '700', marginTop: 4 }}>
          {result.message}
          {result.screen ? ` · 지금 화면 칸 ${result.screen.nodes.length}개` : ''}
        </Text>
      )}
      {!!error && <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{error} (실행 안 함)</Text>}
      {phase !== 'done' && (
        <View style={styles.row}>
          {busy ? <ActivityIndicator size="small" color={t.accent} style={{ flex: 1 }} /> : btn('실행', run, 'main')}
          {!busy && btn('취소', cancel, 'ghost')}
        </View>
      )}
      {phase !== 'done' && (
        <Text style={{ color: t.subtext, fontSize: 11 }}>
          실행을 눌러야만 한 동작을 해요. 은행·결제·인증 앱과 비밀번호 칸은 도로시가 건드리지 않아요. 결제·주문 버튼은 누르기 전에 꼭 내용을 확인하세요.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 4, marginTop: 4 },
  title: { fontSize: 15, fontWeight: '800', marginBottom: 2 },
  summary: { fontSize: 15, fontWeight: '700', lineHeight: 21 },
  row: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
  btn: { flex: 1, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', minHeight: 40 },
  btnText: { fontSize: 14, fontWeight: '700' },
});
