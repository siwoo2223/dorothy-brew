import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import * as pc from '../lib/pcRemote';
import { useTheme } from '../lib/theme';
import { PcScreenImage } from './PcScreenImage';

type Phase = 'ready' | 'working' | 'done' | 'cancelled';

/**
 * 도로시가 고른 PC 동작 하나의 확인 카드(대화 안). 사장님이 [실행]을 눌러야만 사무실 PC로 간다(requested_by 'dorothy').
 * 도로시가 본 스크린샷 위에 누를 자리를 빨간 점으로 보여 주고, 실행 뒤에는 결과와 새 스크린샷을 보여 준다.
 * [중지]는 언제나 바로 모두 멈춘다.
 */
export function PcActionCard({
  action,
  onCancel,
  onDone,
}: {
  action: pc.PcAction;
  onCancel: (a: pc.PcAction) => void;
  /** 실행이 끝났을 때(대화에 한 줄 남기기). */
  onDone?: (a: pc.PcAction, r: pc.PcResult) => void;
}) {
  const t = useTheme();
  const [phase, setPhase] = useState<Phase>('ready');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<pc.PcResult | null>(null);
  const [after, setAfter] = useState<pc.PcShot | null>(null);
  const [stopNote, setStopNote] = useState('');
  const busy = phase === 'working';
  const a = action.args;
  const marks =
    typeof a.x === 'number' && typeof a.y === 'number'
      ? [{ x: a.x, y: a.y }, ...(typeof a.x2 === 'number' && typeof a.y2 === 'number' ? [{ x: a.x2, y: a.y2 }] : [])]
      : [];

  const run = async () => {
    if (busy || phase === 'done') return;
    setPhase('working');
    setError('');
    setStatus('PC에 보내는 중…');
    try {
      const r = await pc.runApprovedPcAction(action, (x) => setStatus(pc.statusText(x)));
      setResult(r.result);
      setAfter(r.shot);
      setStatus(pc.statusText(r.result));
      setPhase('done');
      onDone?.(action, r.result);
    } catch (e) {
      setPhase('ready');
      setStatus('');
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const stop = async () => {
    setStopNote('중지하는 중…');
    try {
      await pc.pcStop('owner');
      setStopNote('⏹ 모두 중지했어요. 다시 쓰려면 PC 원격 조작 화면에서 켜 주세요.');
    } catch (e) {
      setStopNote(e instanceof Error ? e.message : String(e));
    }
  };

  const cancel = () => {
    setPhase('cancelled');
    onCancel(action);
  };

  if (phase === 'cancelled') return null;

  const btn = (label: string, onPress: () => void, kind: 'main' | 'ghost' | 'danger') => (
    <Pressable
      onPress={onPress}
      disabled={busy && kind !== 'danger'}
      accessibilityRole="button"
      style={[
        styles.btn,
        kind === 'main' && { backgroundColor: t.accent },
        kind === 'danger' && { backgroundColor: t.danger },
        kind === 'ghost' && { backgroundColor: t.bg, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth },
        busy && kind !== 'danger' && { opacity: 0.5 },
      ]}
    >
      <Text style={[styles.btnText, { color: kind === 'ghost' ? t.subtext : t.accentText }]}>{label}</Text>
    </Pressable>
  );

  const ok = result?.status === 'done';
  const shot = phase === 'done' && after ? after : action.shot;

  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: phase === 'done' ? t.border : t.accent }]}>
      <Text style={[styles.title, { color: t.text }]}>
        {phase === 'done' ? (ok ? '✅ PC에서 했어요' : '⚠️ PC에서 못 했어요') : '🖥️ PC에서 이렇게 할까요?'}
      </Text>
      <Text selectable style={[styles.summary, { color: t.text }]}>{action.text}</Text>
      <Text selectable style={{ color: t.subtext, fontSize: 13 }}>{pc.describeCmd(action.cmd, action.args)}</Text>
      {shot ? (
        <View style={{ marginTop: 6 }}>
          <PcScreenImage uri={shot.uri} w={shot.w} h={shot.h} marks={phase === 'done' ? [] : marks} maxHeight={320} />
          {!!shot.windowTitle && <Text style={{ color: t.subtext, fontSize: 11, marginTop: 2 }} numberOfLines={1}>창: {shot.windowTitle}</Text>}
        </View>
      ) : null}
      {!!status && (
        <Text style={{ color: result && result.status !== 'done' ? t.danger : t.text, fontSize: 14, fontWeight: '700', marginTop: 4 }}>{status}</Text>
      )}
      {!!error && <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{error} (실행 안 함)</Text>}
      {phase !== 'done' && (
        <View style={styles.row}>
          {busy ? <ActivityIndicator size="small" color={t.accent} style={{ flex: 1 }} /> : btn('실행', run, 'main')}
          {!busy && btn('취소', cancel, 'ghost')}
          {btn('중지', stop, 'danger')}
        </View>
      )}
      {phase === 'done' && <View style={styles.row}>{btn('중지', stop, 'danger')}</View>}
      {!!stopNote && <Text style={{ color: t.danger, fontSize: 13 }}>{stopNote}</Text>}
      {phase !== 'done' && (
        <Text style={{ color: t.subtext, fontSize: 11 }}>실행을 눌러야만 PC가 움직여요. 은행·비밀번호·인증번호 화면은 PC가 막아요. 모든 동작은 기록돼요.</Text>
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
