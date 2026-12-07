import { useContext, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { galleryLayout } from '../lib/galleryLayout';
import { savePhotos, saveResultMessage, saveErrorReason } from '../lib/photoSave';
import { useTheme } from '../lib/theme';
import { LONG_PRESS_MS, MessagePressContext } from './MessageMenu';
import { PhotoViewer } from './PhotoViewer';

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

/**
 * 회사 사진·도로시가 만든 사진을 말풍선 안에 바둑판으로 보여 준다(가로 스크롤이 아니라 줄 바꿈 — 오른쪽 사진이
 * 화면 끝에서 잘려 끝까지 못 보던 문제 #193). 폭에 맞춰 칸 크기를 정하고, 많으면 마지막 칸에 '+N'.
 * 사진을 누르면 전체 화면(넘기기·확대·저장·공유), [전체 저장]은 이 블록의 사진을 모두 저장한다.
 */
export function ImageBlock({ urls, caption }: { urls: string[]; caption?: string }) {
  const t = useTheme();
  const [open, setOpen] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState('');
  // 대화 말풍선 안이면 사진을 길게 눌러도 그 말풍선 메뉴가 열린다(손을 떼도 사진은 안 열림).
  const press = useContext(MessagePressContext);
  const g = galleryLayout(width, urls.length);

  const saveAll = async () => {
    if (busy) return;
    setNote('');
    setBusy({ done: 0, total: urls.length });
    try {
      const r = await savePhotos(urls, (done, total) => setBusy({ done, total }));
      setNote(saveResultMessage(r, Platform.OS === 'web'));
    } catch (e) {
      setNote(`저장하지 못했어요 — ${saveErrorReason(e)}.`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ gap: 6 }}>
      <View style={styles.head}>
        <Text style={{ color: t.subtext, fontSize: 13, flex: 1 }}>{caption ? `🖼️ ${caption}` : urls.length > 1 ? `🖼️ 사진 ${urls.length}장` : ''}</Text>
        <Pressable onPress={saveAll} disabled={!!busy} hitSlop={6} style={({ pressed }) => [styles.saveAll, { borderColor: t.border }, (pressed || busy) && { opacity: 0.5 }]}>
          <Text style={{ color: t.accent, fontSize: 13, fontWeight: '600' }}>{busy ? `저장 중 ${busy.done}/${busy.total}` : urls.length > 1 ? '전체 저장' : '저장'}</Text>
        </Pressable>
      </View>
      <View style={[styles.grid, { gap: g.gap }]} onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
        {urls.slice(0, g.shown).map((u, i) => {
          const more = i === g.shown - 1 ? urls.length - g.shown : 0;
          return (
            <Pressable
              key={i}
              onPress={() => setOpen(i)}
              onLongPress={press?.onLongPress}
              delayLongPress={press?.onLongPress ? LONG_PRESS_MS : undefined}
              accessibilityLabel={more ? `사진 ${more}장 더 보기` : `사진 ${i + 1} 크게 보기`}
            >
              <Image source={{ uri: u }} style={[styles.thumb, { width: g.size, height: g.size, borderColor: t.border }]} />
              {more > 0 ? (
                <View style={[styles.more, { width: g.size, height: g.size }]}>
                  <Text style={styles.moreText}>+{more}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {note ? <Text style={{ color: t.subtext, fontSize: 12 }}>{note}</Text> : null}
      {open !== null ? <PhotoViewer key={open} urls={urls} index={open} onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  saveAll: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  thumb: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, backgroundColor: 'rgba(127,127,127,0.12)' },
  more: { position: 'absolute', left: 0, top: 0, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  moreText: { color: '#fff', fontSize: 20, fontWeight: '700' },
});
