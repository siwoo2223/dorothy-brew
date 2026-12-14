import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../lib/theme';

/**
 * 보낸 메일 카드가 있던 자리에 남는 도장(#230): 언제·어디로(답장인지 새 메일인지)·어느 계정으로 보냈는지 한눈에.
 * 누를 것은 없다 — 이미 보낸 것이라 다시 보낼 수 없다.
 */
export function MailSentStamp({ to, subject, text }: { to: string; subject: string; text: string }) {
  const t = useTheme();
  return (
    <View style={[styles.box, { backgroundColor: t.card, borderColor: t.border }]} accessible accessibilityLabel={`${text}. 받는 사람 ${to}. 제목 ${subject}`}>
      <Text style={{ color: t.text, fontSize: 13, lineHeight: 19, fontWeight: '700' }}>{text}</Text>
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 17 }} numberOfLines={2}>
        받는 사람 {to} · 제목: {subject || '(제목 없음)'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: 'stretch', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12, gap: 2, marginTop: 4 },
});
