import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { mapTap, shotToBox } from '../lib/pcRemote';
import { useTheme } from '../lib/theme';

/**
 * PC 스크린샷 한 장(가로 폭에 맞춤, 비율 유지). marks = 스크린샷 좌표에 찍을 점(빨간 동그라미).
 * onTap 이 있으면 그림을 누른 자리를 스크린샷 픽셀 좌표로 바꿔 준다(mapTap).
 */
export function PcScreenImage({
  uri,
  w,
  h,
  marks = [],
  onTap,
  maxHeight,
}: {
  uri: string;
  w: number;
  h: number;
  marks?: { x: number; y: number }[];
  onTap?: (p: { x: number; y: number }) => void;
  maxHeight?: number;
}) {
  const t = useTheme();
  const [boxW, setBoxW] = useState(0);
  const ratio = w > 0 && h > 0 ? h / w : 9 / 16;
  const boxH = Math.min(boxW * ratio, maxHeight ?? Infinity);
  const box = { w: boxW, h: boxH };
  const shot = { w, h };

  const body = (
    <View style={{ width: '100%', height: boxH || 120, backgroundColor: '#000', borderRadius: 8, overflow: 'hidden' }}>
      {boxW > 0 && <Image source={{ uri }} style={{ width: boxW, height: boxH }} resizeMode="contain" />}
      {boxW > 0 &&
        marks.map((m, i) => {
          const p = shotToBox(m, box, shot);
          if (!p) return null;
          return <View key={i} pointerEvents="none" style={[styles.mark, { left: p.x - 12, top: p.y - 12, borderColor: t.danger }]} />;
        })}
    </View>
  );

  return (
    <View style={{ width: '100%' }} onLayout={(e) => setBoxW(Math.floor(e.nativeEvent.layout.width))}>
      {onTap ? (
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel="PC 화면. 누른 자리를 골라요"
          onPress={(e) => {
            const p = mapTap({ x: e.nativeEvent.locationX, y: e.nativeEvent.locationY }, box, shot);
            if (p) onTap(p);
          }}
        >
          {body}
        </Pressable>
      ) : (
        body
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { position: 'absolute', width: 24, height: 24, borderRadius: 12, borderWidth: 3, backgroundColor: 'rgba(255,0,0,0.15)' },
});
