import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../lib/theme';

export type Choice = { icon: string; label: string; hint?: string; onPress: () => void };

/**
 * 아래에서 올라오는 작은 고르기 창. 안드로이드 기본 알림창(Alert)은 버튼을 3개까지만 보여 줘서,
 * 고를 것이 넷 이상인 메뉴(대화의 ＋: 사진·카메라·파일·회의 녹음)에 쓴다. 바깥·뒤로 가기·취소로 닫힌다.
 * 고른 일은 창이 닫힌 뒤에 한다(닫히는 창 위에 다른 알림창이 뜨다 묻히지 않게).
 */
export function ChoiceSheet({ visible, title, message, choices, onClose }: { visible: boolean; title: string; message?: string; choices: Choice[]; onClose: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const pick = (c: Choice) => {
    onClose();
    setTimeout(c.onPress, 220);
  };
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={styles.wrap}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="닫기" />
        <View style={[styles.sheet, { backgroundColor: t.card, borderColor: t.border, paddingBottom: Math.max(insets.bottom, 10) + 6 }]}>
          <Text style={{ color: t.text, fontSize: 16, fontWeight: '800', paddingHorizontal: 8 }}>{title}</Text>
          {!!message && <Text style={{ color: t.subtext, fontSize: 13, paddingHorizontal: 8, marginTop: 2, marginBottom: 4 }}>{message}</Text>}
          {choices.map((c) => (
            <Pressable
              key={c.label}
              onPress={() => pick(c)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? t.accentSoft : 'transparent' }]}
            >
              <Text style={styles.icon}>{c.icon}</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{c.label}</Text>
                {!!c.hint && <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={1}>{c.hint}</Text>}
              </View>
            </Pressable>
          ))}
          <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.cancel, { borderColor: t.border, opacity: pressed ? 0.7 : 1 }]}>
            <Text style={{ color: t.subtext, fontSize: 15, fontWeight: '700' }}>취소</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 16, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 8, borderRadius: 12 },
  icon: { fontSize: 20, width: 28, textAlign: 'center' },
  cancel: { marginTop: 8, borderTopWidth: StyleSheet.hairlineWidth, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
