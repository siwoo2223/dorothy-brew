import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Card } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { LevelBar } from '../components/TeamLevel';
import { TeamMascot } from '../components/TeamMascot';
import { PIXEL_FONT } from '../lib/skins';
import { teamUnread } from '../lib/rooms';
import { useStore } from '../lib/store';
import { DIVISIONS, toolTrail, type TeamMemberId } from '../lib/team';
import { readTeamLog, type TeamRunEntry } from '../lib/teamLog';
import { teamTotal, topTeam, type TeamLevel } from '../lib/teamLevel';
import { bubbleText, LEADER_LOOK, moodCounts, moodOf, TEAM_LOOK } from '../lib/teamLook';
import type { TeamProgress } from '../lib/teamProgress';
import { routineById } from '../lib/teamRoutine';
import { teamLevelsNow, teamProgressNow } from '../lib/teams';
import { useTheme } from '../lib/theme';

const when = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * 비서 팀(/team): 팀장 도로시와 팀원 10명을 귀여운 캐릭터로. 캐릭터 표정·움직임이 지금 상태(일하는 중·할 일 있음·쉬는 중)를
 * 보여 주고, 캐릭터 아래 레벨 막대는 지금까지 한 일(teamLevel.ts, 팀장은 팀 전체 합). 누르면 그 팀 화면(/team-member?id=…)에서 하는 일·해야 할 일·할 수 있는 것·정기 업무·보고서를 본다.
 * 아래에는 최근 가동 기록(이 폰에만, 최근 20번). 팀원은 읽기·조사·초안만 한다(보내기·저장은 팀장이 확인 카드로).
 */
export default function Team() {
  const t = useTheme();
  const [runs, setRuns] = useState<TeamRunEntry[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [progress, setProgress] = useState<TeamProgress[]>([]);
  const [levels, setLevels] = useState<Partial<Record<TeamMemberId, TeamLevel>>>({});
  const { state } = useStore();
  const { tasks, followups } = state;
  const unread = teamUnread(state.rooms);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      readTeamLog().then((v) => live && setRuns(v));
      teamProgressNow({ tasks, followups }).then((v) => live && setProgress(v)).catch(() => {});
      teamLevelsNow({ tasks, followups }).then((v) => live && setLevels(v)).catch(() => {});
      return () => {
        live = false;
      };
    }, [tasks, followups]),
  );

  const counts = moodCounts(progress);
  const openCount = tasks.filter((x) => !x.done).length + followups.filter((x) => !x.done).length;
  const total = teamTotal(levels);
  const top = topTeam(levels);
  const soft = (c: string, light: string) => (t.dark ? `${c}2E` : light);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* 팀장 */}
      <View style={[styles.hero, { backgroundColor: soft(LEADER_LOOK.color, LEADER_LOOK.soft), borderColor: `${LEADER_LOOK.color}55` }]}>
        <TeamMascot id="leader" color={LEADER_LOOK.color} mood={counts.working ? 'working' : 'idle'} size={80} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: t.text, fontSize: 19, fontFamily: PIXEL_FONT, fontWeight: '700' }}>우리 비서 팀</Text>
          <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 18 }}>팀장 도로시 · {LEADER_LOOK.intro}</Text>
          <View style={{ marginTop: 2 }}>
            <LevelBar info={total} color={LEADER_LOOK.color} cells={10} />
          </View>
          <Text style={{ color: t.subtext, fontSize: 12 }}>
            팀 전체 레벨{total.today ? ` · 오늘 +${total.today}` : ''}
            {top ? ` · 🏆 1등 ${TEAM_LOOK[top].nickname} Lv.${levels[top]?.level ?? 1}` : ''}
          </Text>
          <View style={styles.pills}>
            <Pill bg="#E3F6E5" fg="#2E7D32" label={`✨ 일하는 중 ${counts.working}`} />
            <Pill bg="#FFF0E0" fg="#B04500" label={`📋 할 일 있음 ${counts.waiting}`} />
            <Pill bg="#ECEEF3" fg="#5F6577" label={`💤 쉬는 중 ${counts.idle}`} />
          </View>
        </View>
      </View>
      <Pressable
        onPress={() => router.navigate({ pathname: '/chat', params: { ask: '할 일 정리해서 팀에 나눠줘' } })}
        disabled={!openCount}
        accessibilityRole="button"
        accessibilityLabel={`할 일 나눠 주기, 열린 일 ${openCount}개`}
        style={({ pressed }) => [styles.dispatch, { backgroundColor: t.accent, opacity: !openCount ? 0.5 : pressed ? 0.85 : 1 }]}
      >
        <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '800' }}>📋 할 일 나눠 주기</Text>
        <Text style={{ color: t.accentText, fontSize: 12, marginTop: 2 }}>
          {openCount ? `열린 일 ${openCount}개를 도로시가 팀별로 나눠요 · [진행]을 눌러야 팀이 움직여요` : '지금 열린 할 일·회신 대기가 없어요'}
        </Text>
      </Pressable>
      <Text style={{ color: t.subtext, fontSize: 12, textAlign: 'center' }}>팀을 누르면 하는 일 · 해야 할 일 · 할 수 있는 것이 보여요</Text>

      {DIVISIONS.map((d) => {
        const members = progress.filter((p) => p.division === d.name);
        if (!members.length) return null;
        return (
          <View key={d.id} style={{ gap: 8 }}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '900', marginTop: 4 }}>
              {d.emoji} {d.name} 부서
            </Text>
            <View style={styles.grid}>
              {members.map((p) => {
                const look = TEAM_LOOK[p.id];
                const autos = p.autos.filter((a) => !routineById(a.id));
                const routines = p.autos.filter((a) => routineById(a.id));
                const lv = levels[p.id];
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => router.push({ pathname: '/team-member', params: { id: p.id } })}
                    accessibilityRole="button"
                    accessibilityLabel={`${p.name} 자세히${lv ? `, 레벨 ${lv.level}` : ''}`}
                    style={({ pressed }) => [
                      styles.tile,
                      { backgroundColor: soft(look.color, look.soft), borderColor: `${look.color}55`, transform: [{ scale: pressed ? 0.97 : 1 }] },
                    ]}
                  >
                    <View style={[styles.bubble, { backgroundColor: t.card, borderColor: `${look.color}66` }]}>
                      <Text style={{ color: t.text, fontSize: 11, fontFamily: PIXEL_FONT }} numberOfLines={1}>
                        {bubbleText(p)}
                      </Text>
                    </View>
                    <TeamMascot id={p.id} color={look.color} mood={moodOf(p.status)} size={64} badge={p.emoji} />
                    <Text style={{ color: t.text, fontSize: 16, fontFamily: PIXEL_FONT, fontWeight: '700', marginTop: 8 }}>{look.nickname}</Text>
                    <Text style={{ color: t.subtext, fontSize: 12 }}>{p.name}</Text>
                    {lv ? (
                      <View style={{ alignSelf: 'stretch', marginTop: 6, paddingHorizontal: 4 }}>
                        <LevelBar info={lv} color={look.color} />
                      </View>
                    ) : null}
                    <View style={styles.stats}>
                      {autos.length ? <Stat label={`⚙️ ${autos.filter((a) => a.on).length}/${autos.length}`} /> : null}
                      {routines.length ? <Stat label={`⏰ ${routines.filter((a) => a.on).length}/${routines.length}`} /> : null}
                      <Stat label={`📋 ${p.items.length}`} />
                    </View>
                    {/* 팀 대화방: 이 팀원과 바로 이야기. 안 읽은 말이 있으면 수. */}
                    <Pressable
                      onPress={() => router.push({ pathname: '/room', params: { id: p.id } })}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={`${p.name} 대화방${unread[p.id] ? `, 안 읽은 말 ${unread[p.id]}개` : ''}`}
                      style={({ pressed }) => [styles.talk, { backgroundColor: unread[p.id] ? look.color : t.card, borderColor: look.color, opacity: pressed ? 0.8 : 1 }]}
                    >
                      <Text style={{ color: unread[p.id] ? '#fff' : t.text, fontSize: 12, fontWeight: '800' }}>
                        💬 대화{unread[p.id] ? ` ${unread[p.id]}` : ''}
                      </Text>
                    </Pressable>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}

      <Card>
        <Body muted>
          Lv = 지금까지 한 일(보고서 +20 · 끝낸 할 일 +10 · 처리한 회신 +15 · 자동 업무 1건 +5, 최고 Lv.99). ⚙️ 자동 업무 켜짐/전체 · ⏰ 정기 업무 켜짐/전체 · 📋 맡은 일(할 일·답할 것·받을 것을 낱말로 나눈 추정).{'\n'}
          도로시에게 &quot;물류운영팀은 FROZEN25, 정산팀은 이번 달 미수 정리해&quot;처럼 말해도 나눠 맡겨요. [할 일 나눠 주기]는 열린 할 일·회신 대기를 급한 것부터 한 번에 8개까지 팀별로 나눠요(개인 일은 개인 팀에만). 팀원은 읽기·조사·초안만 하고, 보내기·저장은 늘 사장님 확인 카드로 올라와요.
        </Body>
      </Card>

      <Text style={{ color: t.text, fontSize: 16, fontWeight: '900', marginTop: 4 }}>📝 최근 가동 기록</Text>
      {runs.length === 0 && (
        <Card>
          <Body muted>아직 팀을 가동한 기록이 없어요. 팀을 눌러 &quot;이렇게 시켜 보세요&quot;를 눌러 보세요.</Body>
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

function Pill({ bg, fg, label }: { bg: string; fg: string; label: string }) {
  return (
    <View style={{ backgroundColor: bg, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '800' }}>{label}</Text>
    </View>
  );
}

function Stat({ label }: { label: string }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: t.card, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 }}>
      <Text style={{ color: t.text, fontSize: 11, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 40 },
  talk: { marginTop: 8, borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 5 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 22, borderWidth: 1.5, padding: 16 },
  dispatch: { borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  tile: { width: '48.5%', alignItems: 'center', borderRadius: 20, borderWidth: 1.5, paddingTop: 10, paddingBottom: 12, paddingHorizontal: 8 },
  bubble: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 4, maxWidth: '100%' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4, marginTop: 6 },
});
