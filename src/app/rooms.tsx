/**
 * 대화 목록(/rooms): 맨 위 [＋ 새 대화], 도로시 대화(main), 그 아래 새 대화·말이 있는 팀 대화방(최근 순, 안 읽은 수),
 * 맨 아래 아직 안 연 팀. 새 대화는 길게 눌러 이름 바꾸기·지우기(확인 후). 도로시 대화(main)·팀 방은 지울 수 없다.
 */
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { TeamMascot } from '../components/TeamMascot';
import { whenLabel } from '../lib/recall';
import { ALL_ROOM, isTalkRoom, MAIN_ROOM, roomMember, roomRows, TITLE_MAX } from '../lib/rooms';
import { useStore } from '../lib/store';
import { TEAM } from '../lib/team';
import { TEAM_LOOK } from '../lib/teamLook';
import { useTheme } from '../lib/theme';

const open = (id: string) => (id === MAIN_ROOM ? router.navigate('/chat') : router.navigate({ pathname: '/room', params: { id } }));

export default function Rooms() {
  const t = useTheme();
  const { state, actions } = useStore();
  const rows = useMemo(() => roomRows(state.chat, state.rooms), [state.chat, state.rooms]);
  const quiet = TEAM.filter((m) => !rows.some((r) => r.id === m.id));
  const allOpen = rows.some((r) => r.id === ALL_ROOM);
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);

  const startNew = () => open(actions.newTalk());
  const manage = (id: string, label: string) =>
    Alert.alert(label, undefined, [
      { text: '이름 바꾸기', onPress: () => setEditing({ id, title: state.rooms.info[id]?.title ?? '' }) },
      {
        text: '지우기',
        style: 'destructive',
        onPress: () =>
          Alert.alert('이 대화를 지울까요?', `"${label}" 대화의 말이 모두 지워져요. 되돌릴 수 없어요.`, [
            { text: '취소', style: 'cancel' },
            { text: '지우기', style: 'destructive', onPress: () => actions.deleteTalk(id) },
          ]),
      },
      { text: '닫기', style: 'cancel' },
    ]);
  const saveTitle = () => {
    if (editing) actions.renameTalk(editing.id, editing.title);
    setEditing(null);
  };

  return (
    <>
      <ScrollView contentContainerStyle={styles.container}>
        <Pressable
          onPress={startNew}
          accessibilityRole="button"
          accessibilityLabel="새 대화 시작"
          style={({ pressed }) => [styles.newBtn, { backgroundColor: t.accent, opacity: pressed ? 0.85 : 1 }]}
        >
          <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '800' }}>＋ 새 대화</Text>
          <Text style={{ color: t.accentText, fontSize: 12, marginTop: 2 }}>앞 대화 없이 새로 시작해요 · 알림은 도로시 대화로 가요</Text>
        </Pressable>
        {allOpen ? null : (
          <Pressable
            onPress={() => open(ALL_ROOM)}
            accessibilityRole="button"
            accessibilityLabel="전체 팀방 열기"
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? t.border : t.card, borderColor: t.border }]}
          >
            <Text style={{ fontSize: 30 }}>👥</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }}>👥 전체 팀방</Text>
              <Text style={{ color: t.subtext, fontSize: 13 }} numberOfLines={2}>
                팀을 고르지 않고 한 방에 써요 · 맞는 팀만 답해요
              </Text>
            </View>
          </Pressable>
        )}
        {rows.map((r) => {
          const m = roomMember(r.id);
          const look = m ? TEAM_LOOK[m.id] : null;
          const talk = isTalkRoom(r.id);
          return (
            <Pressable
              key={r.id}
              onPress={() => open(r.id)}
              onLongPress={talk ? () => manage(r.id, r.label) : undefined}
              accessibilityRole="button"
              accessibilityLabel={`${r.label} 대화${r.unread ? `, 안 읽은 말 ${r.unread}개` : ''}${talk ? ', 길게 누르면 이름 바꾸기·지우기' : ''}`}
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? t.border : t.card, borderColor: t.border }]}
            >
              {m && look ? <TeamMascot id={m.id} color={look.color} mood="idle" size={40} /> : <Text style={{ fontSize: 30 }}>{talk ? '🗨️' : r.id === ALL_ROOM ? '👥' : '💬'}</Text>}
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
              {talk ? (
                <Pressable onPress={() => manage(r.id, r.label)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`${r.label} 이름 바꾸기·지우기`}>
                  <Text style={{ color: t.subtext, fontSize: 20, paddingHorizontal: 4 }}>⋯</Text>
                </Pressable>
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
          전체 팀방에서는 맞는 팀만 골라 답해요. 팀 대화방에서는 그 팀원과 바로 이야기해요. 팀원은 읽고 알아보기만 하고, 보낼 글은 팀장 도로시가 확인 카드로 올려요. 도로시 대화는 지울 수 없어요.
        </Text>
      </ScrollView>
      <Modal visible={!!editing} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={styles.dim}>
          <View style={[styles.sheet, { backgroundColor: t.card }]}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }}>대화 이름</Text>
            <TextInput
              value={editing?.title ?? ''}
              onChangeText={(title) => setEditing((e) => (e ? { ...e, title } : e))}
              placeholder="비우면 첫 말로 자동"
              placeholderTextColor={t.subtext}
              maxLength={TITLE_MAX}
              autoFocus
              onSubmitEditing={saveTitle}
              style={[styles.input, { color: t.text, borderColor: t.border }]}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 16 }}>
              <Pressable onPress={() => setEditing(null)} hitSlop={8}>
                <Text style={{ color: t.subtext, fontSize: 15, fontWeight: '700' }}>취소</Text>
              </Pressable>
              <Pressable onPress={saveTitle} hitSlop={8}>
                <Text style={{ color: t.accent, fontSize: 15, fontWeight: '800' }}>저장</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10 },
  newBtn: { borderRadius: 16, paddingVertical: 14, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 12 },
  badge: { minWidth: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: 28 },
  sheet: { borderRadius: 18, padding: 18, gap: 14 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
});
