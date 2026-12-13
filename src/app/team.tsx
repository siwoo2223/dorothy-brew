import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Card, Title } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { DIVISIONS, TEAM, toolTrail } from '../lib/team';
import { readTeamLog, type TeamRunEntry } from '../lib/teamLog';
import { useTheme } from '../lib/theme';

const when = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * 비서 팀 기록: 팀장 도로시가 팀원(물류·킹스푸드·영업홍보·조사)에게 나눠 준 일과 팀원 보고서. 최근 20번, 이 폰에만.
 * 팀원은 읽기·조사·초안만 한다(보내기·저장은 팀장이 확인 카드로).
 */
export default function Team() {
  const t = useTheme();
  const [runs, setRuns] = useState<TeamRunEntry[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      readTeamLog().then((v) => live && setRuns(v));
      return () => {
        live = false;
      };
    }, []),
  );

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Card>
        <Title>👥 비서 팀 (팀장: 도로시)</Title>
        {DIVISIONS.map((d) => (
          <View key={d.id} style={{ marginTop: 6 }}>
            <Text style={{ color: t.text, fontSize: 15, fontWeight: '800' }}>
              {d.emoji} {d.name}
            </Text>
            {TEAM.filter((m) => m.division === d.id).map((m) => (
              <Text key={m.id} style={{ color: t.text, fontSize: 14, lineHeight: 21, paddingLeft: 8 }}>
                {m.emoji} <Text style={{ fontWeight: '800' }}>{m.name}</Text> — {m.role.split(/[.:]/)[0]}
              </Text>
            ))}
          </View>
        ))}
        <Body muted>
          도로시에게 &quot;물류운영팀은 FROZEN17, 정산팀은 이번 달 미수 정리해&quot;, &quot;부업팀 전체 가동해서 이번 주 할 일 뽑아&quot;처럼 말하면 나눠 맡겨요. 부서끼리 자료는 섞지 않아요. 팀원은 읽기·조사·초안만 하고, 보내기·저장은 늘 사장님 확인 카드로 올라와요.
        </Body>
      </Card>

      {runs.length === 0 && (
        <Card>
          <Body muted>아직 팀을 가동한 기록이 없어요.</Body>
        </Card>
      )}

      {runs.map((r) => {
        const isOpen = open === r.id;
        return (
          <Card key={r.id}>
            <Pressable onPress={() => setOpen(isOpen ? null : r.id)} hitSlop={6}>
              <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>
                {when(r.at)} · 팀원 {r.members.length}명{r.members.some((m) => !m.ok) ? ' · 일부 실패' : ''}
              </Text>
              {r.members.map((m) => (
                <Text key={m.id} style={{ color: t.text, fontSize: 14, lineHeight: 21, marginTop: 2 }} numberOfLines={isOpen ? undefined : 1}>
                  {m.emoji} {m.name}: {m.task.split('\n')[0]}
                </Text>
              ))}
              <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700', marginTop: 6 }}>{isOpen ? '접기' : '보고서 보기'}</Text>
            </Pressable>
            {isOpen &&
              r.members.map((m) => (
                <View key={m.id} style={{ marginTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.subtext, paddingTop: 8 }}>
                  <Text style={{ color: t.text, fontSize: 15, fontWeight: '800' }}>
                    {m.emoji} {m.name} · {Math.max(1, Math.round(m.ms / 1000))}초{m.ok ? '' : ' · 실패'}
                  </Text>
                  <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18, marginTop: 2 }}>맡긴 일: {m.task}</Text>
                  <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18, marginBottom: 4 }}>
                    쓴 도구: {toolTrail(m.tools) || '없음(가진 정보로만 답함)'}
                  </Text>
                  <Markdown text={m.text || '(빈 보고서)'} color={t.text} size={14} />
                </View>
              ))}
          </Card>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
});
