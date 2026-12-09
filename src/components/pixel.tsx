import { memo, ReactNode, useMemo } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { useSkinPref } from '../lib/skin';
import { spriteColors, spriteRows, spriteRuns, type MascotId, type SkinId } from '../lib/skins';
import { useTheme } from '../lib/theme';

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
export const Sprite = memo(function Sprite({ mascot, skin, size }: { mascot: Exclude<MascotId, 'none'>; skin: SkinId; size: number }) {
  const runs = useMemo(() => spriteRuns(spriteRows(mascot), spriteColors(mascot, skin)), [mascot, skin]);
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      {runs.map((r, i) => (
        <Rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.color} />
      ))}
    </Svg>
  );
});

/** 지금 고른 캐릭터(설정 → 화면 꾸미기). '없음'이거나 도트가 아닌 스킨이면 아무것도 안 그린다. */
export function Mascot({ size, framed = false }: { size: number; framed?: boolean }) {
  const t = useTheme();
  const { skin, mascot } = useSkinPref();
  if (!t.pixel || mascot === 'none') return null;
  const sprite = <Sprite mascot={mascot} skin={skin} size={size} />;
  if (!framed) return sprite;
  return (
    <PixelFrame fill={t.accentSoft} shadow={false} style={{ padding: 2 }}>
      {sprite}
    </PixelFrame>
  );
}
