import { useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { Input } from './ui';
import type { PendingAction } from '../lib/assistant';
import { useTheme } from '../lib/theme';

/**
 * 보내기 확인 카드: 도로시가 메일·카톡 답장을 준비하면 받는 사람과 내용을 보여 주고, 사장님이
 * [보내기]를 눌러야만 실제로 보낸다. [고치기]로 내용을 바로 고칠 수 있고, [취소]면 아무것도 안 보낸다.
 */
export function SendConfirmCard({
  action,
  onSend,
  onCancel,
}: {
  action: PendingAction;
  /** Sends the (possibly edited) action. Throws with a Korean message when it could not be sent. */
  onSend: (a: PendingAction) => Promise<void>;
  onCancel: (a: PendingAction) => void;
}) {
  const t = useTheme();
  const isMail = action.kind === 'gmail';
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(isMail ? action.subject : '');
  const [text, setText] = useState(isMail ? action.body : action.text);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const current = (): PendingAction =>
    action.kind === 'gmail' ? { ...action, subject: subject.trim(), body: text } : { ...action, text: text.trim() };

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      await onSend(current());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: t.accent }]}>
      <Text style={[styles.title, { color: t.text }]}>{isMail ? '✉️ 이 메일을 보낼까요?' : '💬 이 답장을 보낼까요?'}</Text>
      <Text style={[styles.label, { color: t.subtext }]}>받는 사람</Text>
      <Text selectable style={[styles.value, { color: t.text }]}>{isMail ? action.to : action.room}</Text>
      {isMail && (
        <>
          <Text style={[styles.label, { color: t.subtext }]}>제목</Text>
          {editing ? (
            <Input value={subject} onChangeText={setSubject} style={styles.input} />
          ) : (
            <Text selectable style={[styles.value, { color: t.text }]}>{subject || '(제목 없음)'}</Text>
          )}
        </>
      )}
      <Text style={[styles.label, { color: t.subtext }]}>내용</Text>
      {editing ? (
        <Input value={text} onChangeText={setText} multiline style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]} />
      ) : (
        <Text selectable style={[styles.value, { color: t.text }]}>{text}</Text>
      )}
      {!!error && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{error}</Text>
          {!isMail && (
            <Pressable onPress={() => Share.share({ message: text }).catch(() => {})} hitSlop={6}>
              <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>📤 공유창으로 보내기</Text>
            </Pressable>
          )}
        </View>
      )}
      <View style={styles.row}>
        <Pressable
          onPress={send}
          disabled={sending || !text.trim()}
          style={[styles.btn, { backgroundColor: t.accent, opacity: sending || !text.trim() ? 0.5 : 1 }]}
        >
          {sending ? <ActivityIndicator size="small" color={t.accentText} /> : <Text style={[styles.btnText, { color: t.accentText }]}>보내기</Text>}
        </Pressable>
        <Pressable onPress={() => setEditing((e) => !e)} disabled={sending} style={[styles.btn, { backgroundColor: t.accentSoft }]}>
          <Text style={[styles.btnText, { color: t.accent }]}>{editing ? '다 고쳤어요' : '고치기'}</Text>
        </Pressable>
        <Pressable onPress={() => onCancel(action)} disabled={sending} style={[styles.btn, { backgroundColor: t.bg, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth }]}>
          <Text style={[styles.btnText, { color: t.subtext }]}>취소</Text>
        </Pressable>
      </View>
      <Text style={{ color: t.subtext, fontSize: 11 }}>보내기를 눌러야만 보내져요.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 4, marginTop: 4 },
  title: { fontSize: 15, fontWeight: '800', marginBottom: 4 },
  label: { fontSize: 11, fontWeight: '700', marginTop: 4 },
  value: { fontSize: 14, lineHeight: 20 },
  input: { fontSize: 14, paddingVertical: 8 },
  row: { flexDirection: 'row', gap: 8, marginTop: 10 },
  btn: { flex: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center', justifyContent: 'center', minHeight: 40 },
  btnText: { fontSize: 14, fontWeight: '700' },
});
