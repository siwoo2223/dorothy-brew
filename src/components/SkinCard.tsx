import { Pressable, StyleSheet, Switch, Text, useColorScheme, View } from 'react-native';

import { playSfx } from '../lib/sfx';
import { setSkinPref, useSkinPref } from '../lib/skin';
import { MASCOT_IDS, MASCOT_LABELS, MOOD_LABELS, SKIN_IDS, SKIN_LABELS, themeFor, type MascotId, type Mood } from '../lib/skins';
import { useTheme } from '../lib/theme';
import { XP } from '../lib/xp';
import { Mascot, PixelFrame, Sprite, XpBar } from './pixel';
import { Body, Card, Title } from './ui';
import { useXp } from './XpWatcher';

const MOODS: Mood[] = ['idle', 'think', 'happy', 'oops', 'sleepy'];
const SFX_LABELS = { send: '보내기', receive: '도착', done: '완료', levelup: '레벨 업' } as const;

/** 설정 → 🎨 화면 꾸미기: 화면 스타일(스킨)과 도로시 캐릭터를 고른다. 바로 바뀌고 휴대폰에 기억된다. */
export function SkinCard() {
  const t = useTheme();
  const systemDark = useColorScheme() === 'dark';
  const { skin, mascot } = useSkinPref();
  const square = t.pixel ? { borderRadius: 0 } : null;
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
              style={[styles.row, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accentSoft : 'transparent' }, square]}
            >
              {/* 그 스킨의 바탕 위에 도로시 말(왼쪽)·내 말(오른쪽) 색 미리보기 */}
              <View style={[styles.swatch, { backgroundColor: s.bg, borderColor: s.edge, borderRadius: s.pixel ? 0 : 8 }]}>
                <View style={[styles.dot, { backgroundColor: s.assistantBubble, borderRadius: s.pixel ? 0 : 3, width: '80%' }]} />
                <View style={[styles.dot, { backgroundColor: s.userBubble, borderRadius: s.pixel ? 0 : 3, width: '60%', alignSelf: 'flex-end' }]} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '700', fontFamily: t.font }}>{SKIN_LABELS[id].name}</Text>
                <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>{SKIN_LABELS[id].note}</Text>
              </View>
              {on ? <Text style={{ color: t.accent, fontSize: 16, fontWeight: '800', fontFamily: t.font }}>{t.pixel ? '▶' : '✓'}</Text> : null}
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
              style={[styles.mascot, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accentSoft : 'transparent' }, square]}
            >
              {m === 'none' ? (
                <View style={styles.none}>
                  <Text style={{ color: t.subtext, fontSize: 20 }}>－</Text>
                </View>
              ) : (
                // 고른 캐릭터는 웃는 얼굴로.
                <Sprite mascot={m} skin={skin} size={48} mood={on ? 'happy' : 'idle'} />
              )}
              <Text style={{ color: on ? t.accent : t.text, fontSize: 12, fontWeight: '700', fontFamily: t.font }}>{MASCOT_LABELS[m]}</Text>
            </Pressable>
          );
        })}
      </View>

      {t.pixel && mascot !== 'none' ? (
        <>
          <Body muted>상황 따라 바뀌는 표정</Body>
          <View style={styles.moods}>
            {MOODS.map((m) => (
              <View key={m} style={styles.mood}>
                <Mascot size={36} framed mood={m} />
                <Text style={{ color: t.subtext, fontSize: 11, fontFamily: t.bodyFont }}>{MOOD_LABELS[m]}</Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
      {!t.pixel ? <Body muted>캐릭터·표정·효과는 도트 스타일에서만 나와요.</Body> : null}
    </Card>
  );
}

/** 한 글자씩 대사·8비트 효과음 켜고 끄기(+ 소리 들어 보기). */
export function EffectsCard() {
  const t = useTheme();
  const { typing, sound } = useSkinPref();
  return (
    <Card>
      <Title>효과</Title>
      <ToggleRow
        label="한 글자씩 대사"
        note="도로시 답이 게임 대사처럼 따다닥 나오고, 끝에 ▼가 깜빡여요. 나오는 중에 말풍선을 누르면 한 번에 다 보여요."
        value={typing}
        onChange={(v) => setSkinPref({ typing: v })}
      />
      <ToggleRow
        label="8비트 효과음"
        note="보낼 때 뿅, 답이 오면 삑삑, 할 일을 끝내면 띠리링, 레벨이 오르면 빠밤! 도로시가 소리 내어 말하는 중엔 조용해요."
        value={sound}
        onChange={(v) => {
          setSkinPref({ sound: v }).then(() => v && playSfx('done'));
        }}
      />
      {sound && t.pixel ? (
        <View style={styles.listen}>
          {(Object.keys(SFX_LABELS) as (keyof typeof SFX_LABELS)[]).map((k) => (
            <Pressable
              key={k}
              onPress={() => playSfx(k)}
              accessibilityLabel={`${SFX_LABELS[k]} 소리 들어 보기`}
              style={[styles.chip, { borderColor: t.edge, borderRadius: 0 }]}
            >
              <Text style={{ color: t.text, fontSize: 12, fontFamily: t.bodyFont }}>▶ {SFX_LABELS[k]}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

/** 업무 레벨: 끝낸 일로 모은 경험치. */
export function LevelCard() {
  const info = useXp();
  return (
    <Card>
      <Title>업무 레벨</Title>
      <XpBar info={info} />
      <Body muted>
        오늘 +{info.today} · 모두 {info.xp}점. 할 일 끝내기 +{XP.task}, 회신·받을 것 처리 +{XP.followup}, 견적서·인보이스 만들기 +{XP.quote}. 홈 화면 &apos;도로시 · 오늘&apos; 위젯에도 보여요.
      </Body>
    </Card>
  );
}

/** 설정 맨 위: 캐릭터 + 이름 + 업무 레벨 한 줄(도트 스타일일 때만). */
export function ProfileHeader({ name }: { name: string }) {
  const t = useTheme();
  const info = useXp();
  if (!t.pixel) return null;
  return (
    <PixelFrame fill={t.card} style={styles.header}>
      <Mascot size={44} framed mood={info.today > 0 ? 'happy' : 'idle'} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '700', fontFamily: t.font }} numberOfLines={1}>
          {name ? `${name}님의 도로시` : '나의 도로시'}
        </Text>
        <XpBar info={info} cells={8} />
      </View>
    </PixelFrame>
  );
}

function ToggleRow({ label, note, value, onChange }: { label: string; note: string; value: boolean; onChange: (v: boolean) => void }) {
  const t = useTheme();
  return (
    <View style={styles.toggle}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '700', fontFamily: t.font }}>{label}</Text>
        <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 17, fontFamily: t.bodyFont }}>{note}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: t.accent }} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderRadius: 14, padding: 10 },
  swatch: { width: 44, height: 34, borderWidth: 2, padding: 4, gap: 3, justifyContent: 'center' },
  dot: { height: 8 },
  mascots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mascot: { flexGrow: 1, flexBasis: '22%', alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 14, paddingVertical: 10 },
  none: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  moods: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6 },
  mood: { alignItems: 'center', gap: 4 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  listen: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1.5, paddingHorizontal: 10, paddingVertical: 6 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
});
