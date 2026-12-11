import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Card, Title } from '../components/ui';
import { aiCallEnabled } from '../lib/aiCall';
import { companyConfigured } from '../lib/company';
import { handOffToChat } from '../lib/draftHandoff';
import * as google from '../lib/google';
import { pcState } from '../lib/pcRemote';
import { useStore } from '../lib/store';
import { buildSuggestions, type Suggestion } from '../lib/suggestions';
import { useTheme } from '../lib/theme';

/**
 * 둘러보기(#245 ⑥): 캘린더·할 일·회신 대기·기억을 보고 맡기실 만한 일을 카드로 보여 준다.
 * [맡기기]는 대화 입력칸에 부탁 글을 넣기만 한다(사장님이 ↑를 눌러야 보냄). 전화·발송·주문·예약은 그 뒤에도
 * 각각 확인 카드를 눌러야만 실행된다.
 */
export default function ExploreScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const { state } = useStore();
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);

  useLayoutEffect(() => {
    navigation.setOptions({ title: '둘러보기' });
  }, [navigation]);

  const load = useCallback(async () => {
    setLoading(true);
    const now = Date.now();
    let events: google.CalendarEvent[] = [];
    let calNote = '';
    try {
      if ((await google.connectedEmails()).length) events = await google.listEvents(new Date(now), new Date(now + 14 * 86400000), 50);
      else calNote = '구글 캘린더가 연결돼 있지 않아 일정은 보지 못했어요.';
    } catch {
      calNote = '캘린더를 읽지 못해 일정 제안은 빠졌어요.';
    }
    const [callOn, pcOn] = await Promise.all([
      aiCallEnabled().catch(() => false),
      companyConfigured()
        ? pcState()
            .then((s) => s.enabled && !s.stopped)
            .catch(() => false)
        : Promise.resolve(false),
    ]);
    setList(buildSuggestions({ events, tasks: state.tasks, followups: state.followups, memories: state.memories, now, aiCallOn: callOn, pcOn }));
    setNote(calNote);
    setLoading(false);
  }, [state.tasks, state.followups, state.memories]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const delegate = (s: Suggestion) => {
    handOffToChat({ text: s.prompt, focus: true });
    router.navigate('/chat');
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <Card>
        <Title>🔭 맡기실 만한 일</Title>
        <Body muted>일정·할 일·답장 대기·기억을 보고 골랐어요. [맡기기]를 누르면 대화 입력칸에 부탁 글이 들어가요(보내기는 사장님이 ↑). 전화·발송·주문·예약은 그 뒤에도 확인 카드를 눌러야만 진행돼요.</Body>
        {!!note && <Body muted>{note}</Body>}
      </Card>
      {list?.map((s) => (
        <Card key={s.id}>
          <View style={styles.row}>
            <Text style={styles.icon}>{s.icon}</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>{s.title}</Text>
              <Text style={{ color: t.subtext, fontSize: 12 }}>{s.why}</Text>
            </View>
          </View>
          <Button label="맡기기" variant="ghost" onPress={() => delegate(s)} />
        </Card>
      ))}
      <Button label="🔌 앱·서비스 연결 보기" variant="ghost" onPress={() => router.navigate('/connections')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { fontSize: 26 },
});
