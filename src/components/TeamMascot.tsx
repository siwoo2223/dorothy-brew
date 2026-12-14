import { memo, useEffect, useMemo, useState } from 'react';
import { Animated, Platform, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { PIXEL_FONT } from '../lib/skins';
import { inkOf, type Mood } from '../lib/teamLook';
import { MOOD_MARK, teamSpriteRuns, type SpriteId } from '../lib/teamSprite';

const NATIVE = Platform.OS !== 'web';

/** 16×16 도트 한 장(막대로 묶어 그림). size는 16의 배수(64·80·112)라야 칸 경계가 또렷하다. */
const PixelBody = memo(function PixelBody({ id, color, mood, size }: { id: SpriteId; color: string; mood: Mood; size: number }) {
  const runs = useMemo(() => teamSpriteRuns(id, color, mood), [id, color, mood]);
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      {runs.map((r, i) => (
        <Rect key={i} x={r.x} y={r.y} width={r.w} height={1.02} fill={r.color} />
      ))}
    </Svg>
  );
});

/**
 * 비서 팀 도트 캐릭터: 팀 색 젤리 몸 + 팀마다 다른 모자(팀장은 왕관). 기분(mood)에 따라 표정과 움직임이 다르다.
 * 움직임도 도트 게임처럼 한 칸씩 '툭툭' 끊어서:
 *  - working(일하는 중): 반짝 눈·활짝 웃음, 한 칸 위로 통통 + ♪
 *  - waiting(할 일 있음): 눈을 위로 굴리고 땀방울, 좌우로 한 칸씩 동동 + !
 *  - idle(쉬는 중): 눈 감고 천천히 한 칸 내려앉았다 올라옴 + z
 * badge: 팀을 나타내는 작은 그림(🚢·💰…).
 */
export function TeamMascot({ id, color, mood, size = 64, badge }: { id: SpriteId; color: string; mood: Mood; size?: number; badge?: string }) {
  const [t] = useState(() => new Animated.Value(0));
  const unit = size / 16;

  useEffect(() => {
    const beat = mood === 'working' ? 280 : mood === 'waiting' ? 420 : 1100;
    // duration 0 + delay = 부드럽게 미끄러지지 않고 칸 단위로 '툭' 바뀜(도트 느낌).
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration: 0, delay: beat, useNativeDriver: NATIVE }),
        Animated.timing(t, { toValue: 0, duration: 0, delay: beat, useNativeDriver: NATIVE }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [mood, t]);

  const shift = t.interpolate({ inputRange: [0, 1], outputRange: mood === 'working' ? [0, -unit] : [0, unit] });
  const motion = { transform: mood === 'waiting' ? [{ translateX: shift }] : [{ translateY: shift }] };
  const blink = { opacity: t.interpolate({ inputRange: [0, 1], outputRange: [1, 0.25] }) };
  const markSize = Math.round(size * 0.24);
  const markColor = mood === 'working' ? inkOf(color) : mood === 'waiting' ? '#E8590C' : '#8A8FA3';

  return (
    <View style={{ width: size, height: size }} accessible accessibilityRole="image" accessibilityLabel={mood === 'working' ? '일하는 중' : mood === 'waiting' ? '할 일 있음' : '쉬는 중'}>
      <Animated.View style={motion}>
        <PixelBody id={id} color={color} mood={mood} size={size} />
      </Animated.View>
      <Animated.Text
        style={[{ position: 'absolute', top: -markSize * 0.2, right: -markSize * 0.1, fontSize: markSize, lineHeight: markSize + 2, color: markColor, fontFamily: PIXEL_FONT }, mood === 'waiting' ? null : blink]}
        importantForAccessibility="no"
      >
        {MOOD_MARK[mood]}
      </Animated.Text>
      {badge ? (
        <View
          style={{
            position: 'absolute',
            bottom: -unit,
            right: -unit,
            width: unit * 6,
            height: unit * 6,
            borderRadius: unit,
            backgroundColor: '#fff',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: Math.max(2, Math.round(unit / 2)),
            borderColor: color,
          }}
        >
          <Text style={{ fontSize: unit * 3 }}>{badge}</Text>
        </View>
      ) : null}
    </View>
  );
}
