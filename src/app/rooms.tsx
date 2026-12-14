/**
 * 대화방 목록(/rooms): 도로시 대화(main)가 맨 위, 그 아래 말이 있는 팀 대화방(최근 순, 안 읽은 수), 맨 아래 아직 안 연 팀.
 * 누르면 그 방으로. 읽기만 — 아무것도 보내지 않는다.
 */
import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TeamMascot } from '../components/TeamMascot';
import { whenLabel } from '../lib/recall';
import { MAIN_ROOM, roomMember, roomRows } from '../lib/rooms';
import { useStore } from '../lib/store';
import { TEAM } from '../lib/team';
import { TEAM_LOOK } from '../lib/teamLook';
import { useTheme } from '../lib/theme';

const open = (id: string) => (id === MAIN_ROOM ? router.navigate('/chat') : router.navigate({ pathname: '/room', params: { id } }));

export default function Rooms() {
  const t = useTheme();
  const { state } = useStore();
  const rows = useMemo(() => roomRows(state.chat, state.rooms), [state.chat, state.rooms]);
  const quiet = TEAM.filter((m) => !rows.some((r) => r.id === m.id));

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {rows.map((r) => {
        const m = roomMember(r.id);
        const look = m ? TEAM_LOOK[m.id] : null;
        return (
          <Pressable
            key={r.id}
            onPress={() => open(r.id)}
            accessibilityRole="button"
            accessibilityLabel={`${r.label} 대화방${r.unread ? `, 안 읽은 말 ${r.unread}개` : ''}`}
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? t.border : t.card, borderColor: t.border }]}
          >
            {m && look ? <TeamMascot id={m.id} color={look.color} mood="idle" size={40} /> : <Text style={{ fontSize: 30 }}>💬</Text>}
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: t.text, fontSize: 16, fontWeight: '800', flexShrink: 1 }} numberOfLines={1}>
                  {r.label}
                </Text>
                {r.lastAt ? <Text style={{ color: t.subtext, fontSize: 11 }}>{whenLabel(r.lastAt)}</Text> : null}
              </View>
              <Text style={{ color: t.subtext, fontSize: 13 }} numberOfLines={1}>
                {r.lastText || '아직 대화가 없어요'}
              </Text>
            </View>
            {r.unread ? (
              <View style={[styles.badge, { backgroundColor: t.accent }]}>
                <Text style={{ color: t.accentText, fontSize: 12, fontWeight: '800' }}>{r.unread > 99 ? '99+' : r.unread}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
      {quiet.length ? (
        <>
          <Text style={{ color: t.subtext, fontSize: 13, fontWeight: '700', marginTop: 8 }}>팀 대화방 새로 열기</Text>
          <View style={styles.chips}>
            {quiet.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => open(m.id)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.chip, { borderColor: `${TEAM_LOOK[m.id].color}88`, backgroundColor: pressed ? t.border : t.card }]}
              >
                <Text style={{ color: t.text, fontSize: 13, fontWeight: '700' }}>
                  {m.emoji} {m.name}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
        팀 대화방에서는 그 팀원과 바로 이야기해요. 팀원은 읽고 알아보기만 하고, 보낼 글은 팀장 도로시가 확인 카드로 올려요.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 12 },
  badge: { minWidth: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
});
