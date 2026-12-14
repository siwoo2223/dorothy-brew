/** 팀 대화방이 비었을 때: 팀 캐릭터·이름·한 줄 소개와 이렇게 물어보세요. */
import { StyleSheet, Text, View } from 'react-native';

import { roomMember } from '../lib/rooms';
import { TEAM_LOOK } from '../lib/teamLook';
import { useTheme } from '../lib/theme';
import { TeamMascot } from './TeamMascot';

export function RoomEmpty({ room }: { room: string }) {
  const t = useTheme();
  const m = roomMember(room);
  if (!m) return null;
  const look = TEAM_LOOK[m.id];
  return (
    <View style={styles.wrap}>
      <TeamMascot id={m.id} color={look.color} mood="idle" size={88} badge={m.emoji} />
      <Text style={{ color: t.text, fontSize: 18, fontWeight: '800', fontFamily: t.font }}>
        {look.nickname} · {m.name}
      </Text>
      <Text style={{ color: t.subtext, fontSize: 13, textAlign: 'center', lineHeight: 19 }}>{look.intro}</Text>
      <Text style={{ color: t.subtext, fontSize: 12, textAlign: 'center', lineHeight: 18 }}>
        이 방에서는 {m.name}과 바로 이야기해요. 읽고 알아보기만 하고, 보낼 글은 팀장 도로시가 확인 카드로 올려요.
      </Text>
      <View style={{ gap: 6, alignSelf: 'stretch' }}>
        {look.ask.map((q) => (
          <Text key={q} style={[styles.ask, { color: t.text, borderColor: `${look.color}66` }]}>
            “{q.replace(new RegExp(`^${m.name},?\\s*`), '')}”
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 10, paddingHorizontal: 28, paddingTop: 40 },
  ask: { fontSize: 13, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
});
