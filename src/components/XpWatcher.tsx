import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { playSfx } from '../lib/sfx';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { xpFrom, type XpInfo } from '../lib/xp';
import { Mascot, PixelFrame } from './pixel';

/** 지금 경험치·레벨(할 일·회신·문서 기록에서 계산). 그 기록이 바뀔 때만 다시 센다. */
export function useXp(): XpInfo {
  const { state } = useStore();
  return useMemo(() => xpFrom({ tasks: state.tasks, followups: state.followups, documents: state.documents }), [state.tasks, state.followups, state.documents]);
}

// 한 번에 이보다 많이 오르면 내가 한 일이 아니라 동기화·가져오기로 기록이 들어온 것 — 조용히 넘어간다.
const QUIET_JUMP = 60;

/**
 * 경험치가 오르면 '띠리링'(할 일 끝), 레벨이 오르면 팡파르 + 위쪽에 LEVEL UP 배너(2.5초).
 * 앱 맨 위(_layout)에 한 번 둔다. 처음 불러올 때(0 → 저장된 값)는 소리 없이 기준만 잡는다.
 */
export function XpWatcher() {
  const t = useTheme();
  const { loaded } = useStore();
  const info = useXp();
  const insets = useSafeAreaInsets();
  const last = useRef<XpInfo | null>(null);
  const [banner, setBanner] = useState<number | null>(null);
  const [fade] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!loaded) return;
    const prev = last.current;
    last.current = info;
    if (!prev || info.xp <= prev.xp || info.xp - prev.xp > QUIET_JUMP) return;
    if (info.level > prev.level) {
      playSfx('levelup');
      setBanner(info.level);
    } else {
      playSfx('done');
    }
  }, [loaded, info]);

  useEffect(() => {
    if (banner == null) return;
    fade.setValue(0);
    const a = Animated.sequence([
      Animated.timing(fade, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.delay(2300),
      Animated.timing(fade, { toValue: 0, duration: 260, useNativeDriver: true }),
    ]);
    a.start(({ finished }) => finished && setBanner(null));
    return () => a.stop();
  }, [banner, fade]);

  if (banner == null) return null;
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 }}>
      <Mascot size={32} mood="happy" />
      <View>
        <Text style={{ color: t.accent, fontSize: 16, fontWeight: '800', fontFamily: t.font }}>LEVEL UP!</Text>
        <Text style={{ color: t.text, fontSize: 13, fontFamily: t.bodyFont }}>업무 레벨 {banner} 달성 🎉</Text>
      </View>
    </View>
  );
  return (
    <Animated.View
      pointerEvents="none"
      style={{ position: 'absolute', top: insets.top + 56, left: 0, right: 0, alignItems: 'center', opacity: fade }}
      accessibilityLiveRegion="polite"
    >
      {t.pixel ? (
        <PixelFrame fill={t.card}>{body}</PixelFrame>
      ) : (
        <View style={{ backgroundColor: t.card, borderRadius: 16, borderWidth: 1, borderColor: t.accent, elevation: 4 }}>{body}</View>
      )}
    </Animated.View>
  );
}
