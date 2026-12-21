/**
 * 대화방 하나(/room?id=logistics): 대화 화면(chat.tsx)을 그 방으로 연다. 팀 대화방이면 머리줄에 팀 캐릭터·이름.
 * 방이 바뀌면(key) 화면 상태(펼친 창·확인 카드)를 새로 시작한다. 모르는 방이면 도로시 대화로.
 */
import { Redirect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useLayoutEffect } from 'react';
import { Text, View } from 'react-native';

import { TeamMascot } from '../components/TeamMascot';
import { isAllRoom, isTalkRoom, MAIN_ROOM, roomLabel, roomMember, validRoomId } from '../lib/rooms';
import { useStore } from '../lib/store';
import { TEAM_LOOK } from '../lib/teamLook';
import { useTheme } from '../lib/theme';
import Chat from './chat';

export { ErrorBoundary } from './chat';

function RoomTitle({ room }: { room: string }) {
  const t = useTheme();
  const { state } = useStore();
  const m = roomMember(room);
  const look = m ? TEAM_LOOK[m.id] : null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {m && look ? <TeamMascot id={m.id} color={look.color} mood="idle" size={30} /> : null}
      <View>
        <Text style={{ color: t.text, fontSize: 17, fontWeight: '800', fontFamily: t.font }} numberOfLines={1}>
          {roomLabel(room, state.rooms?.info?.[room])}
        </Text>
        <Text style={{ color: t.subtext, fontSize: 11 }} numberOfLines={1}>
          {look ? `${look.nickname} · 팀 대화방` : isAllRoom(room) ? '숨은 사회자가 답할 팀을 골라요' : '도로시 · 따로 연 대화'}
        </Text>
      </View>
    </View>
  );
}

export default function RoomScreen() {
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ id?: string }>();
  const room = validRoomId(params.id) ? params.id : MAIN_ROOM;
  const { state, loaded } = useStore();
  // 지운 새 대화의 링크면 대화 목록으로.
  const gone = loaded && isTalkRoom(room) && !state.rooms?.info?.[room];

  useLayoutEffect(() => {
    navigation.setOptions({ title: roomLabel(room), headerTitle: () => <RoomTitle room={room} /> });
  }, [navigation, room]);

  if (room === MAIN_ROOM) return <Redirect href="/chat" />;
  if (gone) return <Redirect href="/rooms" />;
  return <Chat key={room} room={room} />;
}
