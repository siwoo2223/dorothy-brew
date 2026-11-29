import { Pressable, StyleSheet, Text, View } from 'react-native';

import { noteMemoryId, noteText, type MemoryNote } from '../lib/memoryNotes';
import { useTheme } from '../lib/theme';

export type ShownNote = { note: MemoryNote; done?: string };

/**
 * 답 아래 한 줄: '🧠 기억했어요 · 킹스푸드는 냉동 고객   보기 / 취소'. 보기 = 기억 화면에서 그 기억,
 * 취소 = 방금 한 일 되돌리기(한 번 누르면 '취소했어요'로 바뀐다). 다음 메시지를 보내면 사라진다.
 */
export function MemoryNoteRows({ notes, onOpen, onUndo }: { notes: ShownNote[]; onOpen: (n: MemoryNote) => void; onUndo: (n: MemoryNote) => void }) {
  const t = useTheme();
  if (!notes.length) return null;
  return (
    <View style={{ gap: 4 }}>
      {notes.map(({ note, done }) => (
        <View key={note.id} style={[styles.row, { borderColor: t.border, backgroundColor: t.card }]}>
          <Text style={{ color: done ? t.subtext : t.text, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
            🧠 {done ?? noteText(note)}
          </Text>
          {!done && (
            <>
              {note.kind !== 'deleted' && noteMemoryId(note) ? (
                <Pressable onPress={() => onOpen(note)} hitSlop={8} accessibilityRole="button" accessibilityLabel="기억 보기">
                  <Text style={[styles.act, { color: t.accent }]}>보기</Text>
                </Pressable>
              ) : null}
              {note.kind !== 'deleted' && noteMemoryId(note) ? <Text style={{ color: t.subtext, fontSize: 12 }}>/</Text> : null}
              <Pressable onPress={() => onUndo(note)} hitSlop={8} accessibilityRole="button" accessibilityLabel="취소">
                <Text style={[styles.act, { color: t.accent }]}>취소</Text>
              </Pressable>
            </>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%', borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 },
  act: { fontSize: 12, fontWeight: '700' },
});
