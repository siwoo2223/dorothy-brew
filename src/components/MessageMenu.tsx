import { createContext, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Keyboard, Modal, Platform, Pressable, StyleSheet, Text, useColorScheme, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { useTheme } from '../lib/theme';

/**
 * 대화 말풍선 길게 누르기 → 팝업 메뉴(카톡처럼). 말풍선 아래 버튼 줄 대신 쓴다.
 * - LongPressBubble: 말풍선을 감싸 길게 누르기를 받고, 말풍선 자리(화면 좌표)를 재서 넘긴다.
 * - MessageMenu: 화면을 어둡게 하고, 누른 말풍선을 살짝 띄워 다시 그린 뒤, 그 위나 아래에 메뉴 카드를 띄운다.
 */

/** 길게 누르기로 보는 시간(ms). */
export const LONG_PRESS_MS = 380;

/**
 * 말풍선 안에서 그려지는 글·사진이 보는 값. 값이 있으면 '대화 말풍선 안'이다:
 * 글자는 OS 선택을 끄고(길게 누르기는 메뉴용, 부분 복사는 메뉴의 '글자 선택'), 링크·사진을 길게 누르면
 * 그 말풍선 메뉴를 연다(onLongPress가 있으면 손을 떼도 링크·사진이 열리지 않는다).
 */
export type MessagePress = { onLongPress?: (e: GestureResponderEvent) => void };
export const MessagePressContext = createContext<MessagePress | null>(null);
const STILL: MessagePress = {};

/** 메뉴 없이 '말풍선 안'으로만 그린다(흘러나오는 중인 답·메뉴에 띄운 사본: 글자 선택 끔). */
export function InBubble({ children }: { children: ReactNode }) {
  return <MessagePressContext.Provider value={STILL}>{children}</MessagePressContext.Provider>;
}

export type BubbleRect = { x: number; y: number; width: number; height: number };
export type MenuAnchor = { rect: BubbleRect; touchY: number; align: 'left' | 'right' };

/**
 * 길게 누르면 onOpen(말풍선 자리, 누른 높이). 목록이 움직이는 중이면(canOpen=false) 무시한다.
 * 짧게 누르면 예전처럼 키보드만 내린다(말풍선이 터치를 받으면 목록의 '눌러서 키보드 내리기'가 안 먹으므로).
 */
export function LongPressBubble({ onOpen, canOpen, children }: { onOpen: (rect: BubbleRect, touchY: number) => void; canOpen?: () => boolean; children: ReactNode }) {
  const ref = useRef<View>(null);
  // 최신 onOpen·canOpen은 ref로 읽는다: open과 Provider 값이 렌더마다 바뀌면 말풍선 안 글(Markdown)이 전부 다시 그려진다.
  const latest = useRef({ onOpen, canOpen });
  useEffect(() => {
    latest.current = { onOpen, canOpen };
  });
  const open = useCallback((e: GestureResponderEvent) => {
    const { canOpen: can } = latest.current;
    if (can && !can()) return;
    const y = e?.nativeEvent?.pageY;
    const touchY = typeof y === 'number' ? y : NaN;
    ref.current?.measureInWindow((x, top, width, height) => {
      if (width > 0 && height > 0) latest.current.onOpen({ x, y: top, width, height }, touchY);
    });
  }, []);
  const press = useMemo<MessagePress>(() => ({ onLongPress: open }), [open]);
  return (
    <MessagePressContext.Provider value={press}>
      <Pressable
        ref={ref}
        onPress={() => {
          if (Keyboard.isVisible()) Keyboard.dismiss();
        }}
        onLongPress={open}
        delayLongPress={LONG_PRESS_MS}
        accessibilityHint="길게 누르면 복사·답장 메뉴가 열려요"
      >
        {children}
      </Pressable>
    </MessagePressContext.Provider>
  );
}

export type MenuIconName = 'copy' | 'select' | 'reply' | 'edit' | 'share' | 'image' | 'cost';
export type MenuAction = { key: string; label: string; icon: MenuIconName; onPress: () => void };

const ROW_H = 48; // 손가락으로 누르기 넉넉한 줄 높이(44dp 이상)
const PAD = 6;
const MENU_W = 208;
const GAP = 10; // 말풍선과 메뉴 사이
const EDGE = 10; // 화면 가장자리 여백
const LIFT = 1.025; // 누른 말풍선을 이만큼 키워 '들어 올린' 느낌
const BUBBLE_RADIUS = 20; // chat.tsx 말풍선 모서리와 같게(그림자 모양)
const NATIVE = Platform.OS !== 'web';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/**
 * 팝업: 바깥을 누르거나 안드로이드 뒤로 가기로 닫힌다. 항목을 누르면 먼저 닫고 그 일을 한다
 * (iOS는 창이 다 닫힌 뒤에 해야 '글자 선택' 창·공유창이 뜬다).
 */
export function MessageMenu({ anchor, actions, onClose, children }: { anchor: MenuAnchor | null; actions: MenuAction[]; onClose: () => void; children?: ReactNode }) {
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);
  const [fade] = useState(() => new Animated.Value(0));
  const [lift] = useState(() => new Animated.Value(1));
  const [pop] = useState(() => new Animated.Value(0.92));
  const pending = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!anchor) {
      fade.setValue(0);
      lift.setValue(1);
      pop.setValue(0.92);
      return;
    }
    if (!area) return;
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
      Animated.spring(lift, { toValue: LIFT, friction: 7, tension: 170, useNativeDriver: NATIVE }),
      Animated.spring(pop, { toValue: 1, friction: 7, tension: 190, useNativeDriver: NATIVE }),
    ]).start();
  }, [anchor, area, fade, lift, pop]);

  const flush = () => {
    const fn = pending.current;
    pending.current = null;
    fn?.();
  };
  const choose = (fn: () => void) => {
    pending.current = fn;
    onClose();
    setTimeout(flush, Platform.OS === 'ios' ? 450 : 60);
  };

  let card: { left: number; top: number } | null = null;
  if (anchor && area) {
    const r = anchor.rect;
    const menuH = actions.length * ROW_H + PAD * 2;
    // 키보드가 떠 있으면 그 위까지만 쓴다.
    const kb = Keyboard.isVisible() ? Keyboard.metrics() : undefined;
    const minTop = insets.top + EDGE;
    const maxBottom = Math.min(area.height - insets.bottom, kb ? kb.screenY : Infinity) - EDGE;
    const grow = (r.height * (LIFT - 1)) / 2;
    let top: number;
    if (r.y + r.height + grow + GAP + menuH <= maxBottom) top = r.y + r.height + grow + GAP; // 말풍선 아래
    else if (r.y - grow - GAP - menuH >= minTop) top = r.y - grow - GAP - menuH; // 말풍선 위
    else {
      // 말풍선이 화면보다 길면 누른 자리 근처에(화면 안으로).
      const visTop = Math.max(r.y, minTop);
      const visBottom = Math.min(r.y + r.height, maxBottom);
      const at = Number.isFinite(anchor.touchY) ? anchor.touchY : (visTop + visBottom) / 2;
      top = at - menuH / 2;
    }
    top = clamp(top, minTop, maxBottom - menuH);
    const left = clamp(anchor.align === 'right' ? r.x + r.width - MENU_W : r.x, insets.left + EDGE, area.width - insets.right - EDGE - MENU_W);
    card = { left, top };
  }

  return (
    <Modal
      visible={!!anchor}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      onDismiss={flush}
    >
      <View
        style={styles.fill}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (!area || area.width !== width || area.height !== height) setArea({ width, height });
        }}
      >
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(0,0,0,0.62)' : 'rgba(28,22,16,0.45)', opacity: fade }]} />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="메뉴 닫기" />
        {anchor && card ? (
          <>
            {/* 누른 말풍선: 같은 자리에 다시 그려 어두운 막 위로 살짝 띄운다(누르면 막을 누른 것처럼 닫힘). */}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: anchor.rect.x,
                top: anchor.rect.y,
                width: anchor.rect.width,
                borderRadius: BUBBLE_RADIUS,
                boxShadow: dark ? '0px 10px 28px rgba(0,0,0,0.55)' : '0px 10px 28px rgba(40,30,20,0.28)',
                transform: [{ scale: lift }],
              }}
            >
              <InBubble>{children}</InBubble>
            </Animated.View>
            <Animated.View
              accessibilityViewIsModal
              style={[
                styles.card,
                {
                  left: card.left,
                  top: card.top,
                  backgroundColor: t.card,
                  borderColor: t.border,
                  boxShadow: dark ? '0px 12px 32px rgba(0,0,0,0.6)' : '0px 12px 32px rgba(40,30,20,0.22)',
                  opacity: fade,
                  transform: [{ scale: pop }],
                },
              ]}
            >
              {actions.map((a) => (
                <Pressable
                  key={a.key}
                  onPress={() => choose(a.onPress)}
                  accessibilityRole="button"
                  accessibilityLabel={a.label}
                  style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.accentSoft }]}
                >
                  <MenuIcon name={a.icon} color={t.accent} />
                  <Text style={[styles.label, { color: t.text }]} numberOfLines={1}>
                    {a.label}
                  </Text>
                </Pressable>
              ))}
            </Animated.View>
          </>
        ) : null}
      </View>
    </Modal>
  );
}

/** 메뉴 줄 아이콘: 앱의 다른 선 아이콘과 같은 굵기(24 칸, 1.9 선). */
function MenuIcon({ name, color }: { name: MenuIconName; color: string }) {
  const p = { stroke: color, strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
      {name === 'copy' && (
        <>
          <Rect x={8.5} y={8.5} width={11.5} height={11.5} rx={2.5} {...p} />
          <Path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" {...p} />
        </>
      )}
      {name === 'select' && <Path d="M4.5 6.5h9M9 6.5v11M17.5 5v14M15.8 5h3.4M15.8 19h3.4" {...p} />}
      {name === 'reply' && <Path d="M9.5 7 4.5 12l5 5M5 12h9.5a5 5 0 0 1 5 5v1" {...p} />}
      {name === 'edit' && <Path d="M4.5 19.5h4l10-10a2.83 2.83 0 0 0-4-4l-10 10v4zM13 7l4 4" {...p} />}
      {name === 'share' && <Path d="M12 15V4.5M8 8.5l4-4 4 4M5 12.5v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" {...p} />}
      {name === 'cost' && (
        <>
          <Circle cx={12} cy={12} r={8.5} {...p} />
          <Path d="M14.6 9.3c-.5-.9-1.5-1.4-2.6-1.4-1.5 0-2.6.8-2.6 2s1.1 1.7 2.6 2 2.7.8 2.7 2.1-1.2 2.1-2.7 2.1c-1.2 0-2.2-.5-2.7-1.4M12 6.4v1.5M12 16.6v1.4" {...p} />
        </>
      )}
      {name === 'image' && (
        <>
          <Rect x={3.5} y={5} width={17} height={14} rx={2.5} {...p} />
          <Circle cx={9} cy={10} r={1.6} {...p} />
          <Path d="m20.5 15.5-4.5-4.5-8.5 8" {...p} />
        </>
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { position: 'absolute', width: MENU_W, padding: PAD, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  row: { height: ROW_H, flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 12, borderRadius: 11 },
  label: { fontSize: 15.5, fontWeight: '600', flexShrink: 1 },
});
