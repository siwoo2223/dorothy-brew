import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Card, Title } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { TeamRoutineList } from '../components/TeamRoutineList';
import { useStore } from '../lib/store';
import { DIVISIONS, toolTrail } from '../lib/team';
import { readTeamLog, type TeamRunEntry } from '../lib/teamLog';
import { routineById } from '../lib/teamRoutine';
import { KIND_LABEL, progressLine, STATUS_LABEL, type TeamProgress } from '../lib/teamProgress';
import { teamProgressNow } from '../lib/teams';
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
  const [teamOpen, setTeamOpen] = useState<string | null>(null);
  const [progress, setProgress] = useState<TeamProgress[]>([]);
  const { state } = useStore();
  const { tasks, followups } = state;

  const reload = useCallback(() => {
    readTeamLog().then(setRuns);
    teamProgressNow({ tasks, followups }).then(setProgress).catch(() => {});
  }, [tasks, followups]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      readTeamLog().then((v) => live && setRuns(v));
      teamProgressNow({ tasks, followups }).then((v) => live && setProgress(v)).catch(() => {});
      return () => {
        live = false;
      };
    }, [tasks, followups]),
  );

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Card>
        <Title>👥 비서 팀 팀별 진행 (팀장: 도로시)</Title>
        {DIVISIONS.map((d) => (
          <View key={d.id} style={{ marginTop: 8 }}>
            <Text style={{ color: t.text, fontSize: 15, fontWeight: '800' }}>
              {d.emoji} {d.name}
            </Text>
            {progress
              .filter((p) => p.division === d.name)
              .map((p) => {
                const isOpen = teamOpen === p.id;
                return (
                  <Pressable key={p.id} onPress={() => setTeamOpen(isOpen ? null : p.id)} hitSlop={4} style={{ paddingLeft: 8, paddingVertical: 4 }} accessibilityRole="button">
                    <Text style={{ color: t.text, fontSize: 14, lineHeight: 21 }}>
                      {p.emoji} <Text style={{ fontWeight: '800' }}>{p.name}</Text> · {STATUS_LABEL[p.status]}
                    </Text>
                    <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>{progressLine(p)}</Text>
                    {isOpen ? (
                      <View style={{ marginTop: 4, gap: 2 }}>
                        {p.autos.some((a) => !routineById(a.id)) ? (
                          <Text style={{ color: t.text, fontSize: 13, lineHeight: 19 }}>
                            자동 업무:{' '}
                            {p.autos
                              .filter((a) => !routineById(a.id))
                              .map((a) => `${a.on ? '✅' : '⏸️'} ${a.name}`)
                              .join('  ')}
                          </Text>
                        ) : null}
                        <TeamRoutineList team={p.id} onChanged={reload} />
                        {p.last ? (
                          <Text style={{ color: t.text, fontSize: 13, lineHeight: 19 }}>
                            최근 가동: {p.last.task}
                            {p.last.report ? ` → ${p.last.report}` : ''}
                          </Text>
                        ) : null}
                        {p.items.slice(0, 8).map((it) => (
                          <Text key={it.id} style={{ color: t.text, fontSize: 13, lineHeight: 19 }} numberOfLines={2}>
                            · [{KIND_LABEL[it.kind]}] {it.text}
                          </Text>
                        ))}
                        {p.items.length > 8 ? <Text style={{ color: t.subtext, fontSize: 12 }}>…{p.items.length - 8}개 더</Text> : null}
                        {!p.items.length ? <Text style={{ color: t.subtext, fontSize: 13 }}>지금 맡은 열린 일은 없어요.</Text> : null}
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
          </View>
        ))}
        <Body muted>
          팀을 누르면 자동 업무·맡은 일·최근 가동이 보여요(맡은 일은 할 일·회신 대기를 낱말로 나눈 추정이에요). 같은 판이 Leo-Brain 위키/팀/팀별 진행에도 3시간마다 적혀요.{'\n'}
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
