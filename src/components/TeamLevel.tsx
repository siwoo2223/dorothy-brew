import { Text, View } from 'react-native';

import { PIXEL_FONT } from '../lib/skins';
import { inkOf, shade } from '../lib/teamLook';
import { useTheme } from '../lib/theme';
import type { XpInfo } from '../lib/xp';

/**
 * 팀 레벨 막대(도트): 'Lv.3' + 네모 칸 막대(팀 색). 타일은 작게(칸 8개), 자세히 화면은 big(칸 12개 + 숫자).
 * 칸은 끝까지 차야 한 칸이 켜진다(반 칸 없음) — 도트 게임 체력바처럼. 만렙(99)이면 꽉 차고 MAX.
 */
export function LevelBar({ info, color, cells = 8, big = false }: { info: XpInfo & { max?: boolean }; color: string; cells?: number; big?: boolean }) {
  const t = useTheme();
  const ink = t.dark ? color : inkOf(color);
  const ratio = info.need ? info.into / info.need : 0;
  const filled = Math.min(cells, Math.floor(ratio * cells));
  const off = t.dark ? `${color}33` : shade(color, 0.8);
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: big ? 8 : 5, alignSelf: 'stretch' }}
      accessible
      accessibilityLabel={info.max ? `레벨 ${info.level}, 최고 레벨` : `레벨 ${info.level}, 다음 레벨까지 ${info.need - info.into} 남음`}
    >
      <Text style={{ color: ink, fontSize: big ? 16 : 12, fontFamily: PIXEL_FONT, fontWeight: '700' }}>Lv.{info.level}</Text>
      <View style={{ flex: 1, flexDirection: 'row', gap: 1, borderWidth: big ? 2 : 1.5, borderColor: ink, padding: big ? 2 : 1.5, backgroundColor: t.card }}>
        {Array.from({ length: cells }, (_, i) => (
          <View key={i} style={{ flex: 1, height: big ? 10 : 6, backgroundColor: i < filled ? color : off }} />
        ))}
      </View>
      {big ? (
        <Text style={{ color: t.subtext, fontSize: 12, fontFamily: PIXEL_FONT }}>
          {info.max ? 'MAX' : `${info.into}/${info.need}`}
        </Text>
      ) : null}
    </View>
  );
}
