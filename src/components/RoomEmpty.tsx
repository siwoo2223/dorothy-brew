/** 팀 대화방이 비었을 때: 팀 캐릭터·이름·한 줄 소개와 이렇게 물어보세요. */
import { StyleSheet, Text, View } from 'react-native';

import { isTalkRoom, roomMember } from '../lib/rooms';
import { TEAM_LOOK } from '../lib/teamLook';
import { useTheme } from '../lib/theme';
import { TeamMascot } from './TeamMascot';

export function RoomEmpty({ room }: { room: string }) {
  const t = useTheme();
  const m = roomMember(room);
  if (!m) {
    if (!isTalkRoom(room)) return null;
    // [새 대화]: 이 대화의 말만 기억하고, 알림·자동 카드는 도로시 대화(main)로 간다.
    return (
      <View style={styles.wrap}>
        <Text style={{ fontSize: 44 }}>💬</Text>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '800', fontFamily: t.font }}>새 대화</Text>
        <Text style={{ color: t.subtext, fontSize: 13, textAlign: 'center', lineHeight: 19 }}>
          도로시와 새로 시작하는 대화예요. 이 대화에서 한 말만 이어서 기억해요(기억·할 일은 그대로 써요).
        </Text>
        <Text style={{ color: t.subtext, fontSize: 12, textAlign: 'center', lineHeight: 18 }}>
          알림·자동 보고는 늘 도로시 대화로 가요. 여기서 만든 확인 카드는 이 대화에 남아요.
        </Text>
      </View>
    );
  }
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
