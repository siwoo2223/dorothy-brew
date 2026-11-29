import { useContext, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { LONG_PRESS_MS, MessagePressContext } from './MessageMenu';

/** Parses the JSON inside a ```image block; returns the list of URLs (+ optional caption). */
export function parseImageSpec(raw: string): { urls: string[]; caption?: string } | null {
  try {
    const o = JSON.parse(raw);
    // http(s): 회사 사진, file://: 도로시가 만든(생성된) 이미지. 둘 다 허용한다.
    const urls = Array.isArray(o.urls) ? o.urls.filter((u: unknown) => typeof u === 'string' && /^(https?:\/\/|file:\/\/)/.test(u)) : [];
    if (urls.length === 0) return null;
    return { urls, caption: o.caption ? String(o.caption) : undefined };
  } catch {
    return null;
  }
}

/** Shows company photos inline (thumbnail row); tapping one opens it full-screen. */
export function ImageBlock({ urls, caption }: { urls: string[]; caption?: string }) {
  const t = useTheme();
  const [open, setOpen] = useState<string | null>(null);
  // 대화 말풍선 안이면 사진을 길게 눌러도 그 말풍선 메뉴가 열린다(손을 떼도 사진은 안 열림).
  const press = useContext(MessagePressContext);
  return (
    <View style={{ gap: 6 }}>
      {caption ? <Text style={{ color: t.subtext, fontSize: 13 }}>🖼️ {caption}</Text> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {urls.map((u, i) => (
          <Pressable key={i} onPress={() => setOpen(u)} onLongPress={press?.onLongPress} delayLongPress={press?.onLongPress ? LONG_PRESS_MS : undefined}>
            <Image source={{ uri: u }} style={[styles.thumb, { borderColor: t.border }]} />
          </Pressable>
        ))}
      </ScrollView>
      <Modal visible={!!open} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(null)}>
          {open ? <Image source={{ uri: open }} style={styles.full} resizeMode="contain" /> : null}
          <Text style={styles.closeHint}>탭하면 닫혀요</Text>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: { width: 120, height: 120, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, backgroundColor: 'rgba(127,127,127,0.12)' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center', padding: 12 },
  full: { width: '100%', height: '82%' },
  closeHint: { color: 'rgba(255,255,255,0.6)', fontSize: 13, marginTop: 14 },
});
