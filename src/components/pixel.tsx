import { memo, ReactNode, useEffect, useMemo, useState } from 'react';
import { Animated, StyleProp, Text, View, ViewStyle } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { useSkinPref } from '../lib/skin';
import { MOOD_BADGE, spriteColors, spriteRows, spriteRuns, type MascotId, type Mood, type SkinId } from '../lib/skins';
import { useTheme } from '../lib/theme';
import type { XpInfo } from '../lib/xp';

/**
 * 도트 테두리 상자. 테두리 색 '십자' 두 장(가로로 긴 것·세로로 긴 것)을 깔고 그 위에 한 칸(px) 안쪽으로 내용을
 * 올리면, 네 귀퉁이 한 칸이 비어 계단처럼 깎인 모서리가 된다. shadow면 같은 십자를 2칸 오른쪽 아래에 그림자색으로.
 * style = 안쪽(내용) 스타일(padding·gap 등), outerStyle = 바깥 자리(alignSelf·maxWidth·flex 등).
 */
export function PixelFrame({
  children,
  fill,
  edge,
  shadow = true,
  style,
  outerStyle,
}: {
  children?: ReactNode;
  fill: string;
  edge?: string;
  shadow?: boolean;
  style?: StyleProp<ViewStyle>;
  outerStyle?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const p = t.px;
  const line = edge ?? t.edge;
  return (
    <View style={[shadow && { marginRight: p * 2, marginBottom: p * 2 }, outerStyle]}>
      {shadow ? <Cross p={p} color={t.shade} offset={p * 2} /> : null}
      <Cross p={p} color={line} offset={0} />
      <View style={[{ margin: p, backgroundColor: fill }, style]}>{children}</View>
    </View>
  );
}

function Cross({ p, color, offset }: { p: number; color: string; offset: number }) {
  return (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: offset, bottom: -offset, left: p + offset, right: p - offset, backgroundColor: color }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: p + offset, bottom: p - offset, left: offset, right: -offset, backgroundColor: color }} />
    </>
  );
}

/** 16×16 도트 캐릭터 한 장. 같은 색 칸을 막대로 묶어 그린다. */
export const Sprite = memo(function Sprite({ mascot, skin, size, mood = 'idle' }: { mascot: Exclude<MascotId, 'none'>; skin: SkinId; size: number; mood?: Mood }) {
  const runs = useMemo(() => spriteRuns(spriteRows(mascot, mood), spriteColors(mascot, skin)), [mascot, skin, mood]);
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      {runs.map((r, i) => (
        <Rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.color} />
      ))}
    </Svg>
  );
});

/**
 * 지금 고른 캐릭터(설정 → 화면 꾸미기). '없음'이거나 도트가 아닌 스킨이면 아무것도 안 그린다.
 * mood = 표정(생각 중·해냈어요·앗·졸려요). 기본이 아니면 오른쪽 위에 작은 기호(… ♪ ! z)를 붙인다.
 */
export function Mascot({ size, framed = false, mood = 'idle' }: { size: number; framed?: boolean; mood?: Mood }) {
  const t = useTheme();
  const { skin, mascot } = useSkinPref();
  if (!t.pixel || mascot === 'none') return null;
  const badge = MOOD_BADGE[mood];
  const sprite = <Sprite mascot={mascot} skin={skin} size={size} mood={mood} />;
  const face = framed ? (
    <PixelFrame fill={t.accentSoft} shadow={false} style={{ padding: 2 }}>
      {sprite}
    </PixelFrame>
  ) : (
    sprite
  );
  if (!badge) return face;
  const fs = Math.max(10, Math.round(size * 0.32));
  return (
    <View>
      {face}
      <Text
        style={{ position: 'absolute', top: -fs * 0.45, right: -fs * 0.35, color: t.accent, fontSize: fs, lineHeight: fs + 2, fontWeight: '800', fontFamily: t.font }}
        accessibilityElementsHidden
        importantForAccessibility="no"
      >
        {badge}
      </Text>
    </View>
  );
}

/** RPG 대사 끝의 깜빡이는 기호(▼). 다 읽었으니 다음 말을 해도 된다는 신호. */
export function BlinkCursor({ color, char }: { color: string; char: string }) {
  const t = useTheme();
  const [v] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0, duration: 0, delay: 450, useNativeDriver: true }),
        Animated.timing(v, { toValue: 1, duration: 0, delay: 450, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return <Animated.Text style={{ opacity: v, color, fontSize: 12, alignSelf: 'flex-end', fontFamily: t.font, marginTop: 2 }}>{char}</Animated.Text>;
}

/** 경험치 막대: Lv.n + 칸으로 나뉜 막대 + 숫자. 도트 스타일이면 칸이 네모, 아니면 둥근 막대. */
export function XpBar({ info, cells = 10 }: { info: XpInfo; cells?: number }) {
  const t = useTheme();
  const ratio = info.need ? info.into / info.need : 0;
  const filled = Math.min(cells, Math.floor(ratio * cells));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityLabel={`레벨 ${info.level}, 다음 레벨까지 ${info.need - info.into} 남음, 오늘 ${info.today} 얻음`}>
      <Text style={{ color: t.accent, fontSize: 14, fontWeight: '800', fontFamily: t.font }}>Lv.{info.level}</Text>
      {t.pixel ? (
        <View style={{ flex: 1, flexDirection: 'row', gap: 2, borderWidth: 2, borderColor: t.edge, padding: 2 }}>
          {Array.from({ length: cells }, (_, i) => (
            <View key={i} style={{ flex: 1, height: 8, backgroundColor: i < filled ? t.accent : t.accentSoft }} />
          ))}
        </View>
      ) : (
        <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: t.accentSoft, overflow: 'hidden' }}>
          <View style={{ width: `${Math.round(ratio * 100)}%`, height: '100%', backgroundColor: t.accent }} />
        </View>
      )}
      <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>
        {info.into}/{info.need}
      </Text>
    </View>
  );
}
