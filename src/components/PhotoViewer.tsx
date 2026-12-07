import { useEffect, useRef, useState } from 'react';
import { Animated, FlatList, Modal, PanResponder, type GestureResponderEvent, type PanResponderInstance, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { savePhotos, saveResultMessage, saveErrorReason, sharePhoto } from '../lib/photoSave';

const MAX_ZOOM = 5;
const DOUBLE_TAP_MS = 280;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Live = { w: number; h: number; onZoom: (zoomed: boolean) => void };
type Zoom = {
  scale: Animated.Value;
  tx: Animated.Value;
  ty: Animated.Value;
  reset: () => void;
  tap: () => void;
  handlers: PanResponderInstance['panHandlers'];
  /** 지금 크기·확대 바뀜 알림(그릴 때가 아니라 effect에서 넣는다 — 손가락 처리가 읽는다). */
  update: (live: Live) => void;
};

/** 사진 한 장의 확대 상태와 손가락 처리(그릴 때마다가 아니라 한 번만 만든다). */
function makeZoom(): Zoom {
  const ref: { current: Live } = { current: { w: 0, h: 0, onZoom: () => {} } };
  const scale = new Animated.Value(1);
  const tx = new Animated.Value(0);
  const ty = new Animated.Value(0);
  const s = { scale: 1, tx: 0, ty: 0, dist: 0, baseScale: 1, baseTx: 0, baseTy: 0, touches: 0, lastTap: 0, moved: false };
  const apply = (k: number, x: number, y: number) => {
    const maxX = ((k - 1) * ref.current.w) / 2;
    const maxY = ((k - 1) * ref.current.h) / 2;
    s.scale = k;
    s.tx = clamp(x, -maxX, maxX);
    s.ty = clamp(y, -maxY, maxY);
    scale.setValue(k);
    tx.setValue(s.tx);
    ty.setValue(s.ty);
  };
  const reset = () => {
    apply(1, 0, 0);
    ref.current.onZoom(false);
  };
  const tap = () => {
    const now = Date.now();
    if (now - s.lastTap < DOUBLE_TAP_MS) {
      s.lastTap = 0;
      if (s.scale > 1) reset();
      else {
        apply(2.5, 0, 0);
        ref.current.onZoom(true);
      }
    } else s.lastTap = now;
  };
  const wants = (e: GestureResponderEvent) => e.nativeEvent.touches.length >= 2 || s.scale > 1;
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: wants,
    onMoveShouldSetPanResponder: wants,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      s.dist = 0;
      s.touches = 0;
      s.moved = false;
    },
    onPanResponderMove: (e, g) => {
      const t = e.nativeEvent.touches;
      if (t.length !== s.touches) {
        // 손가락 수가 바뀌면 지금 위치를 새 기준으로(확대·이동이 튀지 않게).
        s.touches = t.length;
        s.dist = 0;
        s.baseTx = s.tx - g.dx;
        s.baseTy = s.ty - g.dy;
      }
      if (Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6) s.moved = true;
      if (t.length >= 2) {
        const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
        if (!s.dist) {
          s.dist = d;
          s.baseScale = s.scale;
          return;
        }
        s.moved = true;
        apply(clamp((s.baseScale * d) / s.dist, 1, MAX_ZOOM), s.tx, s.ty);
      } else if (s.scale > 1) {
        apply(s.scale, s.baseTx + g.dx, s.baseTy + g.dy);
      }
    },
    onPanResponderRelease: () => {
      if (!s.moved) tap();
      if (s.scale <= 1.02) reset();
      else ref.current.onZoom(true);
    },
    onPanResponderTerminate: () => {
      if (s.scale <= 1.02) reset();
    },
  });
  return { scale, tx, ty, reset, tap, handlers: responder.panHandlers, update: (l) => { ref.current = l; } };
}

/**
 * 사진 한 장(두 손가락으로 벌려 확대, 확대한 채 한 손가락으로 옮기기, 두 번 탭하면 확대/원래대로).
 * 확대 안 했을 때는 손가락 하나 움직임을 가져가지 않아 옆 사진으로 넘기기가 된다.
 */
function ZoomImage({ uri, width, height, onZoomChange, active }: { uri: string; width: number; height: number; onZoomChange: (zoomed: boolean) => void; active: boolean }) {
  const [z] = useState(makeZoom);
  useEffect(() => {
    z.update({ w: width, h: height, onZoom: onZoomChange });
  });
  // 다른 사진으로 넘어가면 원래 크기로.
  useEffect(() => {
    if (!active) z.reset();
  }, [active, z]);

  return (
    <View style={{ width, height, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }} {...z.handlers}>
      <Pressable onPress={z.tap} style={{ width, height }}>
        <Animated.Image source={{ uri }} resizeMode="contain" style={{ width, height, transform: [{ translateX: z.tx }, { translateY: z.ty }, { scale: z.scale }] }} />
      </Pressable>
    </View>
  );
}

/**
 * 사진을 전체 화면으로: 좌우로 넘기기, 확대, [저장](이 사진)·[전체 저장]·[공유].
 * 폰은 사진첩에 원본 그대로 저장하고, 웹은 브라우저 다운로드로 받는다.
 */
export function PhotoViewer({ urls, index, onClose }: { urls: string[]; /** 처음 보여 줄 사진(열 때마다 key로 새로 그린다) */ index: number; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const first = clamp(index, 0, urls.length - 1);
  const [cur, setCur] = useState(first);
  const [zoomed, setZoomed] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState('');
  const list = useRef<FlatList<string>>(null);

  const imgH = Math.max(200, height - insets.top - insets.bottom - 150);
  const go = (i: number) => {
    const n = clamp(i, 0, urls.length - 1);
    list.current?.scrollToOffset({ offset: n * width, animated: true });
    setCur(n);
  };

  const save = async (which: string[]) => {
    if (busy) return;
    setNote('');
    setBusy({ done: 0, total: which.length });
    try {
      const r = await savePhotos(which, (done, total) => setBusy({ done, total }));
      setNote(saveResultMessage(r, Platform.OS === 'web'));
    } catch (e) {
      setNote(`저장하지 못했어요 — ${saveErrorReason(e)}.`);
    } finally {
      setBusy(null);
    }
  };
  const share = async () => {
    if (busy) return;
    setNote('');
    try {
      await sharePhoto(urls[cur]);
    } catch (e) {
      setNote(`공유하지 못했어요 — ${saveErrorReason(e)}.`);
    }
  };

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.top}>
          <Text style={styles.count}>{urls.length > 1 ? `${cur + 1} / ${urls.length}` : ''}</Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="닫기" style={styles.close}>
            <Text style={styles.closeText}>✕ 닫기</Text>
          </Pressable>
        </View>
        <FlatList
          ref={list}
          data={urls}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomed}
          extraData={cur}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={first}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          keyExtractor={(u, i) => `${i}:${u}`}
          // 웹은 onMomentumScrollEnd가 안 오므로 스크롤 위치로 지금 사진을 잡는다.
          scrollEventThrottle={64}
          onScroll={(e) => {
            const i = clamp(Math.round(e.nativeEvent.contentOffset.x / width), 0, urls.length - 1);
            if (i !== cur) setCur(i);
          }}
          renderItem={({ item, index: i }) => (
            <View style={{ width, height: imgH, alignItems: 'center', justifyContent: 'center' }}>
              <ZoomImage uri={item} width={width} height={imgH} active={i === cur} onZoomChange={setZoomed} />
            </View>
          )}
        />
        {urls.length > 1 && !zoomed ? (
          <>
            {cur > 0 ? (
              <Pressable onPress={() => go(cur - 1)} style={[styles.arrow, { left: 6, top: insets.top + 44 + imgH / 2 - 24 }]} accessibilityLabel="이전 사진">
                <Text style={styles.arrowText}>‹</Text>
              </Pressable>
            ) : null}
            {cur < urls.length - 1 ? (
              <Pressable onPress={() => go(cur + 1)} style={[styles.arrow, { right: 6, top: insets.top + 44 + imgH / 2 - 24 }]} accessibilityLabel="다음 사진">
                <Text style={styles.arrowText}>›</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
        <View style={styles.bottom}>
          <Text style={styles.note} numberOfLines={3}>
            {busy ? `저장 중… ${busy.done}/${busy.total}` : note || '두 손가락으로 벌리면 커져요 · 두 번 누르면 확대/원래대로'}
          </Text>
          <View style={styles.row}>
            <Btn label="저장" onPress={() => save([urls[cur]])} disabled={!!busy} />
            {urls.length > 1 ? <Btn label={`전체 저장 (${urls.length})`} onPress={() => save(urls)} disabled={!!busy} /> : null}
            <Btn label="공유" onPress={share} disabled={!!busy} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Btn({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.btn, (pressed || disabled) && { opacity: 0.5 }]}>
      <Text style={styles.btnText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14 },
  count: { color: 'rgba(255,255,255,0.85)', fontSize: 15, fontWeight: '600' },
  close: { paddingVertical: 6, paddingHorizontal: 8 },
  closeText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  arrow: { position: 'absolute', width: 40, height: 48, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  arrowText: { color: '#fff', fontSize: 32, lineHeight: 36 },
  bottom: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 12, gap: 10 },
  note: { color: 'rgba(255,255,255,0.75)', fontSize: 13, textAlign: 'center', minHeight: 18 },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 10, flexWrap: 'wrap' },
  btn: { borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)', paddingHorizontal: 16, paddingVertical: 9 },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
