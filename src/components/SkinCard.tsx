import { Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { setSkinPref, useSkinPref } from '../lib/skin';
import { MASCOT_IDS, MASCOT_LABELS, SKIN_IDS, SKIN_LABELS, themeFor, type MascotId } from '../lib/skins';
import { useTheme } from '../lib/theme';
import { Sprite } from './pixel';
import { Body, Card, Title } from './ui';

/** 설정 → 🎨 화면 꾸미기: 화면 스타일(스킨)과 도로시 캐릭터를 고른다. 바로 바뀌고 휴대폰에 기억된다. */
export function SkinCard() {
  const t = useTheme();
  const systemDark = useColorScheme() === 'dark';
  const { skin, mascot } = useSkinPref();
  return (
    <Card>
      <Title>화면 스타일</Title>
      <View style={{ gap: 8 }}>
        {SKIN_IDS.map((id) => {
          const s = themeFor(id, systemDark);
          const on = id === skin;
          return (
            <Pressable
              key={id}
              onPress={() => setSkinPref({ skin: id })}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.row, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accentSoft : 'transparent' }, t.pixel && { borderRadius: 0 }]}
            >
              {/* 그 스킨의 바탕·말풍선·강조 색 미리보기 */}
              <View style={[styles.swatch, { backgroundColor: s.bg, borderColor: s.edge, borderRadius: s.pixel ? 0 : 8 }]}>
                <View style={[styles.dot, { backgroundColor: s.assistantBubble, borderRadius: s.pixel ? 0 : 3 }]} />
                <View style={[styles.dot, { backgroundColor: s.userBubble, borderRadius: s.pixel ? 0 : 3 }]} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '700', fontFamily: t.font }}>{SKIN_LABELS[id].name}</Text>
                <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>{SKIN_LABELS[id].note}</Text>
              </View>
              {on ? <Text style={{ color: t.accent, fontSize: 16, fontWeight: '800' }}>✓</Text> : null}
            </Pressable>
          );
        })}
      </View>

      <Title>도로시 캐릭터</Title>
      <View style={styles.mascots}>
        {MASCOT_IDS.map((m: MascotId) => {
          const on = m === mascot;
          return (
            <Pressable
              key={m}
              onPress={() => setSkinPref({ mascot: m })}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={MASCOT_LABELS[m]}
              style={[styles.mascot, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accentSoft : 'transparent' }, t.pixel && { borderRadius: 0 }]}
            >
              {m === 'none' ? (
                <View style={styles.none}><Text style={{ color: t.subtext, fontSize: 20 }}>－</Text></View>
              ) : (
                <Sprite mascot={m} skin={skin} size={48} />
              )}
              <Text style={{ color: on ? t.accent : t.text, fontSize: 12, fontWeight: '700', fontFamily: t.font }}>{MASCOT_LABELS[m]}</Text>
            </Pressable>
          );
        })}
      </View>
      {!t.pixel ? <Body muted>캐릭터는 도트 스타일에서만 보여요.</Body> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderRadius: 14, padding: 10 },
  swatch: { width: 44, height: 34, borderWidth: 2, padding: 4, gap: 3, justifyContent: 'center' },
  dot: { height: 8 },
  mascots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mascot: { flexGrow: 1, flexBasis: '22%', alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 14, paddingVertical: 10 },
  none: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
