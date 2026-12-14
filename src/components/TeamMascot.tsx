import { useEffect, useState } from 'react';
import { Animated, Easing, Platform, Text, View } from 'react-native';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';

import type { Mood } from '../lib/teamLook';

const NATIVE = Platform.OS !== 'web';

/** 색을 섞어 밝게/어둡게(볼터치·그림자용). amt: -1(검정)…1(흰색). */
function shade(hex: string, amt: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const mix = (c: number) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt));
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

/**
 * 비서 팀 캐릭터: 동글동글한 젤리 몸 + 큰 눈 + 볼터치. 기분(mood)에 따라 표정과 움직임이 다르다.
 *  - working(일하는 중): 눈 반짝, 활짝 웃음, 통통 뛰고 반짝이가 깜빡
 *  - waiting(할 일 있음): 눈이 위를 봄, 갸웃갸웃 흔들
 *  - idle(쉬는 중): 눈 감음, 숨 쉬듯 천천히 커졌다 작아짐 + Zzz
 * badge: 팀을 나타내는 작은 그림(🚢·💰…), crown: 팀장 왕관.
 */
export function TeamMascot({ color, mood, size = 72, badge, crown }: { color: string; mood: Mood; size?: number; badge?: string; crown?: boolean }) {
  const [t] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const dur = mood === 'working' ? 520 : mood === 'waiting' ? 900 : 1800;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration: dur, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE }),
        Animated.timing(t, { toValue: 0, duration: dur, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [mood, t]);

  const motion =
    mood === 'working'
      ? { transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.08] }) }] }
      : mood === 'waiting'
        ? { transform: [{ rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['-6deg', '6deg'] }) }] }
        : { transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] }) }] };
  const sparkle = { opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.2, 1] }) };

  const dark = shade(color, -0.35);
  const ink = '#3A3046';
  return (
    <View style={{ width: size, height: size }} accessibilityRole="image">
      <Animated.View style={[{ width: size, height: size }, motion]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          {/* 바닥 그림자 */}
          <Ellipse cx={50} cy={93} rx={25} ry={4} fill="#000" opacity={0.1} />
          {/* 머리 위 새싹 */}
          <Path d="M50 16 C48 8 42 6 38 8 C42 10 46 12 50 16 Z" fill={shade(color, -0.15)} />
          <Path d="M50 16 C53 7 60 5 64 8 C59 10 54 12 50 16 Z" fill={shade(color, 0.15)} />
          {/* 몸 */}
          <Path d="M50 15 C76 15 90 34 90 57 C90 80 73 90 50 90 C27 90 10 80 10 57 C10 34 24 15 50 15 Z" fill={color} />
          {/* 윗면 반짝임·배 */}
          <Ellipse cx={36} cy={30} rx={10} ry={5} fill="#fff" opacity={0.35} transform="rotate(-25 36 30)" />
          <Ellipse cx={50} cy={70} rx={22} ry={14} fill="#fff" opacity={0.18} />
          {/* 볼터치 */}
          <Ellipse cx={28} cy={62} rx={7} ry={4.5} fill="#FF7F9E" opacity={0.55} />
          <Ellipse cx={72} cy={62} rx={7} ry={4.5} fill="#FF7F9E" opacity={0.55} />
          {/* 눈 */}
          {mood === 'idle' ? (
            <>
              <Path d="M31 51 Q37 57 43 51" stroke={ink} strokeWidth={3.2} fill="none" strokeLinecap="round" />
              <Path d="M57 51 Q63 57 69 51" stroke={ink} strokeWidth={3.2} fill="none" strokeLinecap="round" />
            </>
          ) : (
            <>
              <Ellipse cx={37} cy={50} rx={7} ry={8.5} fill="#fff" />
              <Ellipse cx={63} cy={50} rx={7} ry={8.5} fill="#fff" />
              <Circle cx={mood === 'waiting' ? 39 : 37.5} cy={mood === 'waiting' ? 46.5 : 51} r={4.6} fill={ink} />
              <Circle cx={mood === 'waiting' ? 65 : 63.5} cy={mood === 'waiting' ? 46.5 : 51} r={4.6} fill={ink} />
              <Circle cx={mood === 'waiting' ? 40.6 : 39.2} cy={mood === 'waiting' ? 44.8 : 49.2} r={1.6} fill="#fff" />
              <Circle cx={mood === 'waiting' ? 66.6 : 65.2} cy={mood === 'waiting' ? 44.8 : 49.2} r={1.6} fill="#fff" />
            </>
          )}
          {/* 입 */}
          {mood === 'working' ? (
            <Path d="M43 63 Q50 72 57 63 Z" fill={dark} stroke={ink} strokeWidth={2} strokeLinejoin="round" />
          ) : mood === 'waiting' ? (
            <Path d="M45 66 Q48 63 50 66 Q52 69 55 66" stroke={ink} strokeWidth={2.4} fill="none" strokeLinecap="round" />
          ) : (
            <Ellipse cx={50} cy={66} rx={3} ry={2.4} fill={dark} />
          )}
        </Svg>
        {crown ? <Text style={{ position: 'absolute', top: -size * 0.12, alignSelf: 'center', fontSize: size * 0.3 }}>👑</Text> : null}
      </Animated.View>
      {mood === 'working' ? (
        <Animated.Text style={[{ position: 'absolute', top: 0, right: 0, fontSize: size * 0.22 }, sparkle]}>✨</Animated.Text>
      ) : mood === 'idle' ? (
        <Animated.Text style={[{ position: 'absolute', top: 2, right: 2, fontSize: size * 0.17, color: '#8A8FA3', fontWeight: '800' }, sparkle]}>Zz</Animated.Text>
      ) : (
        <Text style={{ position: 'absolute', top: 0, right: 2, fontSize: size * 0.22, color: '#FF7043', fontWeight: '900' }}>!</Text>
      )}
      {badge ? (
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            right: 0,
            width: size * 0.36,
            height: size * 0.36,
            borderRadius: size * 0.18,
            backgroundColor: '#fff',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 2,
            borderColor: color,
          }}
        >
          <Text style={{ fontSize: size * 0.19 }}>{badge}</Text>
        </View>
      ) : null}
    </View>
  );
}
