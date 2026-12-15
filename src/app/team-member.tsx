import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Markdown } from '../components/Markdown';
import { LevelBar } from '../components/TeamLevel';
import { TeamMascot } from '../components/TeamMascot';
import { SongjangCard } from '../components/SongjangCard';
import { TeamRoutineList } from '../components/TeamRoutineList';
import { PIXEL_FONT } from '../lib/skins';
import { unreadCount } from '../lib/rooms';
import { useStore } from '../lib/store';
import { teamMember, toolTrail, type TeamMemberId } from '../lib/team';
import { readTeamLog, type TeamRunEntry } from '../lib/teamLog';
import { nextRank, RANKS, rankOf, TEAM_XP, type TeamLevel } from '../lib/teamLevel';
import { bubbleText, inkOf, moodOf, TEAM_LOOK } from '../lib/teamLook';
import { STATUS_LABEL, type ProgressItem, type TeamProgress } from '../lib/teamProgress';
import { routineById } from '../lib/teamRoutine';
import { teamLevelsNow, teamProgressNow } from '../lib/teams';
import { useTheme } from '../lib/theme';

const when = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const KIND: Record<ProgressItem['kind'], { label: string; bg: string; fg: string }> = {
  owe: { label: '답할 것', bg: '#FFE9D6', fg: '#A84A00' },
  awaiting: { label: '받을 것', bg: '#E2ECFF', fg: '#2F5BB7' },
  task: { label: '할 일', bg: '#E3F6E5', fg: '#2E7D32' },
};

type RunView = { at: string; task: string; ok: boolean; text: string; ms: number; tools?: string[] };

/**
 * 비서 팀원 한 명(/team-member?id=logistics): 귀여운 캐릭터·레벨과 함께 ⓪지금까지 한 일(보고서·끝낸 할 일·회신) ①지금 하고 있는 것 ②해야 할 일 ③꺼져 있는 자동 업무
 * ④정기 업무 켜기 ⑤할 수 있는 것 ⑥이렇게 시켜 보세요(누르면 대화로) ⑦최근 보고서. 읽기만 — 켜기·시키기는 사장님이 누를 때만.
 */
export default function TeamMemberScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ id?: string }>();
  const member = teamMember(params.id);
  const { state } = useStore();
  const { tasks, followups } = state;
  const [p, setP] = useState<TeamProgress | null>(null);
  const [lv, setLv] = useState<TeamLevel | null>(null);
  const [reports, setReports] = useState<RunView[]>([]);
  const [openReport, setOpenReport] = useState(0);

  useLayoutEffect(() => {
    navigation.setOptions({ title: member ? `${member.emoji} ${member.name}` : '비서 팀' });
  }, [navigation, member]);

  const load = useCallback(
    (id: TeamMemberId, alive: () => boolean) => {
      teamProgressNow({ tasks, followups })
        .then((list) => alive() && setP(list.find((x) => x.id === id) ?? null))
        .catch(() => {});
      teamLevelsNow({ tasks, followups })
        .then((all) => alive() && setLv(all[id]))
        .catch(() => {});
      readTeamLog().then((runs: TeamRunEntry[]) => {
        if (!alive()) return;
        const mine = runs.flatMap((r) => r.members.filter((m) => m.id === id).map((m) => ({ at: r.at, task: m.task, ok: m.ok, text: m.text, ms: m.ms, tools: m.tools })));
        setReports(mine.slice(0, 3));
      });
    },
    [tasks, followups],
  );

  // 안드로이드 뒤로 가기: 대화가 아니라 비서 팀 화면으로.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        router.navigate('/team');
        return true;
      });
      return () => sub.remove();
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      if (!member) return;
      let live = true;
      load(member.id, () => live);
      return () => {
        live = false;
      };
    }, [member, load]),
  );

  if (!member) {
    return (
      <View style={[styles.container, { flex: 1, alignItems: 'center', justifyContent: 'center' }]}>
        <Text style={{ color: t.subtext }}>어느 팀인지 모르겠어요. 비서 팀 화면에서 다시 골라 주세요.</Text>
      </View>
    );
  }

  const look = TEAM_LOOK[member.id];
  const soft = t.dark ? `${look.color}2E` : look.soft;
  const autos = (p?.autos ?? []).filter((a) => !routineById(a.id));
  const routines = (p?.autos ?? []).filter((a) => routineById(a.id));
  const doing = [...autos.filter((a) => a.on), ...routines.filter((a) => a.on)];
  const items = p?.items ?? [];
  const unread = unreadCount(state.rooms?.turns?.[member.id], state.rooms?.info?.[member.id]?.seenAt);
  const order: ProgressItem['kind'][] = ['owe', 'awaiting', 'task'];
  const sorted = [...items].sort((a, z) => order.indexOf(a.kind) - order.indexOf(z.kind));

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* 캐릭터 */}
      <View style={[styles.hero, { backgroundColor: soft, borderColor: `${look.color}66` }]}>
        <View style={[styles.bubble, { backgroundColor: t.card, borderColor: `${look.color}66` }]}>
          <Text style={{ color: t.text, fontSize: 13, fontFamily: PIXEL_FONT }}>{p ? bubbleText(p) : '…'}</Text>
        </View>
        <TeamMascot id={member.id} color={look.color} mood={p ? moodOf(p.status) : 'idle'} size={112} badge={member.emoji} />
        <Text style={{ color: t.text, fontSize: 24, fontFamily: PIXEL_FONT, fontWeight: '700', marginTop: 12 }}>{look.nickname}</Text>
        <Text style={{ color: t.subtext, fontSize: 13 }}>
          {p?.division ?? ''} 부서 · {member.name}
        </Text>
        <Text style={{ color: t.text, fontSize: 14, textAlign: 'center', marginTop: 6, lineHeight: 20 }}>{look.intro}</Text>
        {lv ? (
          <View style={{ alignSelf: 'stretch', marginTop: 10, gap: 4 }}>
            <LevelBar info={lv} color={look.color} cells={12} big />
            <Text style={{ color: t.subtext, fontSize: 12, textAlign: 'center', fontFamily: PIXEL_FONT }}>
              {rankOf(lv.level).icon} {rankOf(lv.level).name} · {lv.max ? '최고 레벨이에요!' : `다음 레벨까지 ${lv.need - lv.into}`}
              {lv.today ? ` · 오늘 +${lv.today}` : ''}
            </Text>
          </View>
        ) : null}
        {p ? (
          <View style={[styles.chip, { backgroundColor: t.card, marginTop: 8 }]}>
            <Text style={{ color: t.text, fontSize: 12, fontWeight: '800' }}>{STATUS_LABEL[p.status]}</Text>
          </View>
        ) : null}
      </View>

      {/* 팀 대화방: 이 팀원과 바로 이야기(읽기·조사만, 보낼 글은 팀장 도로시가 확인 카드로). */}
      <Pressable
        onPress={() => router.push({ pathname: '/room', params: { id: member.id } })}
        accessibilityRole="button"
        accessibilityLabel={`${member.name} 대화방${unread ? `, 안 읽은 말 ${unread}개` : ''}`}
        style={({ pressed }) => [styles.talk, { backgroundColor: look.color, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={{ color: '#fff', fontSize: 16, fontWeight: '800' }}>💬 {member.name}과 대화{unread ? ` · 새 말 ${unread}` : ''}</Text>
      </Pressable>

      {lv ? (
        <Section icon="🏅" title="지금까지 한 일" color={look.color}>
          <Row left="📝" text={`보고서 ${lv.reports}번`} sub={`맡긴 일을 끝내고 돌려준 보고서 · 한 번에 +${TEAM_XP.report}`} />
          <Row left="✅" text={`끝낸 할 일 ${lv.tasks}개`} sub={`이 팀 일로 나뉜 할 일 · 하나에 +${TEAM_XP.task}`} />
          <Row left="💬" text={`처리한 회신 ${lv.followups}개`} sub={`답할 것·받을 것 · 하나에 +${TEAM_XP.followup}`} />
          {lv.autoJobs.length ? (
            <Row
              left="⚙️"
              text={`자동 업무 ${lv.autos}건`}
              sub={`${lv.autoJobs.map((j) => `${j.name} ${j.n}`).join(' · ')} · 한 건에 +${TEAM_XP.auto}`}
            />
          ) : null}
          <Text style={{ color: t.text, fontSize: 13, fontWeight: '800', marginTop: 2 }}>
            모은 경험치 {lv.xp}
            {lv.today ? ` · 오늘 +${lv.today}` : ''}
          </Text>
          {nextRank(lv.level) ? (
            <Text style={{ color: t.subtext, fontSize: 12 }}>
              다음 이름: {nextRank(lv.level)?.icon} {nextRank(lv.level)?.name} (Lv.{nextRank(lv.level)?.from}) · 최고 Lv.99
            </Text>
          ) : null}
          <View style={styles.ranks}>
            {RANKS.map((r) => {
              const here = rankOf(lv.level).from === r.from;
              const ahead = r.from > lv.level;
              return (
                <View key={r.name} style={[styles.rank, { borderColor: here ? look.color : t.border, backgroundColor: here ? soft : t.card, opacity: ahead ? 0.6 : 1 }]}>
                  <Text style={{ color: here ? t.text : t.subtext, fontSize: 11, fontFamily: PIXEL_FONT, fontWeight: here ? '700' : '400' }}>
                    {r.icon} {r.name} Lv{r.from}
                  </Text>
                </View>
              );
            })}
          </View>
          <Text style={[styles.note, { color: t.subtext }]}>일을 맡길수록, 할 일·회신을 끝낼수록, 자동 업무가 일할수록 레벨이 올라요(최고 99). 할 일·회신은 낱말로 팀을 나눈 추정이라 다른 팀 몫이 섞일 수 있어요.</Text>
        </Section>
      ) : null}

      <Section icon="🟢" title="지금 하고 있어요" color={look.color}>
        {doing.length ? (
          doing.map((a) => (
            <Row key={a.id} left={routineById(a.id) ? '⏰' : '⚙️'} text={a.name.replace(/^정기: /, '')} sub={routineById(a.id) ? '정기 업무 · 켜짐' : '자동 업무 · 켜짐'} />
          ))
        ) : (
          <Text style={[styles.muted, { color: t.subtext }]}>지금은 맡겨 둔 자동 일이 없어요. 아래 ‘정기 업무’를 켜거나 ‘이렇게 시켜 보세요’를 눌러 보세요.</Text>
        )}
        {p?.last ? (
          <Row left={p.last.ok ? '📝' : '⚠️'} text={`마지막 가동 ${when(p.last.at)}`} sub={`${p.last.task}${p.last.report ? ` → ${p.last.report}` : ''}`} />
        ) : null}
      </Section>

      {member.id === 'logistics' ? <SongjangCard onChanged={() => load(member.id, () => true)} /> : null}

      <Section icon="📋" title={`해야 할 일 ${items.length}개`} color={look.color}>
        {sorted.length ? (
          sorted.slice(0, 15).map((it) => (
            <View key={it.id} style={styles.itemRow}>
              <View style={[styles.kind, { backgroundColor: KIND[it.kind].bg }]}>
                <Text style={{ color: KIND[it.kind].fg, fontSize: 11, fontWeight: '900' }}>{KIND[it.kind].label}</Text>
              </View>
              <Text style={{ color: t.text, fontSize: 13, lineHeight: 19, flex: 1 }} numberOfLines={3}>
                {it.text}
              </Text>
            </View>
          ))
        ) : (
          <Text style={[styles.muted, { color: t.subtext }]}>지금 이 팀이 맡은 열린 일은 없어요 🎉</Text>
        )}
        {sorted.length > 15 ? <Text style={[styles.muted, { color: t.subtext }]}>…{sorted.length - 15}개 더</Text> : null}
        {sorted.length ? <Text style={[styles.note, { color: t.subtext }]}>할 일·회신 대기를 낱말로 나눈 추정이라 다른 팀 일이 섞일 수 있어요.</Text> : null}
      </Section>

      {autos.some((a) => !a.on) ? (
        <Section icon="⏸️" title="꺼져 있는 자동 업무" color={look.color}>
          {autos
            .filter((a) => !a.on)
            .map((a) => (
              <Row key={a.id} left="⏸️" text={a.name} sub="켜면 도로시가 알아서 챙겨요" />
            ))}
          <Pressable onPress={() => router.navigate('/settings')} accessibilityRole="link" hitSlop={6}>
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '800', marginTop: 4 }}>설정에서 켜기 ›</Text>
          </Pressable>
        </Section>
      ) : null}

      <Section icon="⏰" title="정기 업무" color={look.color}>
        <TeamRoutineList team={member.id} onChanged={() => load(member.id, () => true)} />
        {routines.length ? <Text style={[styles.note, { color: t.subtext }]}>켜 두면 그 시각이 지나 앱을 열 때 돌고 보고서가 대화에 올라와요(한 번에 AI 사용료가 들어요).</Text> : null}
      </Section>

      <Section icon="✨" title="할 수 있어요" color={look.color}>
        <View style={styles.chips}>
          {look.can.map((c) => (
            <View key={c} style={[styles.canChip, { backgroundColor: soft, borderColor: `${look.color}55` }]}>
              <Text style={{ color: t.text, fontSize: 12, fontWeight: '700' }}>{c}</Text>
            </View>
          ))}
        </View>
      </Section>

      <Section icon="💬" title="이렇게 시켜 보세요" color={look.color}>
        {look.ask.map((q) => (
          <Pressable
            key={q}
            onPress={() => router.navigate({ pathname: '/chat', params: { ask: q } })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.ask, { borderColor: look.color, backgroundColor: pressed ? soft : t.card }]}
          >
            <Text style={{ color: t.text, fontSize: 13, flex: 1 }}>“{q}”</Text>
            <Text style={{ color: t.dark ? look.color : inkOf(look.color), fontSize: 13, fontWeight: '900' }}>보내기 ›</Text>
          </Pressable>
        ))}
        <Text style={[styles.note, { color: t.subtext }]}>누르면 대화로 바로 보내져요. 팀원은 읽기·조사·초안만 하고, 보내기·저장은 늘 확인 카드로 올라와요.</Text>
      </Section>

      <Section icon="📝" title="최근 보고서" color={look.color}>
        {reports.length ? (
          reports.map((r, i) => {
            const isOpen = openReport === i;
            return (
              <View key={`${r.at}-${i}`} style={[styles.report, { borderColor: `${look.color}44` }]}>
                <Pressable onPress={() => setOpenReport(isOpen ? -1 : i)} hitSlop={6}>
                  <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>
                    {when(r.at)} · {Math.max(1, Math.round(r.ms / 1000))}초{r.ok ? '' : ' · 실패'}
                  </Text>
                  <Text style={{ color: t.text, fontSize: 13, fontWeight: '700', marginTop: 2 }} numberOfLines={isOpen ? undefined : 2}>
                    맡긴 일: {r.task.split('\n').find((l) => l.trim() && !l.startsWith('[정기')) ?? r.task.split('\n')[0]}
                  </Text>
                  <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800', marginTop: 4 }}>{isOpen ? '접기' : '보고서 펼치기'}</Text>
                </Pressable>
                {isOpen ? (
                  <View style={{ marginTop: 6 }}>
                    <Text style={{ color: t.subtext, fontSize: 11, marginBottom: 4 }}>쓴 도구: {toolTrail(r.tools) || '없음'}</Text>
                    <Markdown text={r.text || '(빈 보고서)'} color={t.text} size={14} />
                  </View>
                ) : null}
              </View>
            );
          })
        ) : (
          <Text style={[styles.muted, { color: t.subtext }]}>아직 보고서가 없어요. 위 ‘이렇게 시켜 보세요’를 눌러 첫 일을 맡겨 보세요.</Text>
        )}
      </Section>
    </ScrollView>
  );
}

function Section({ icon, title, color, children }: { icon: string; title: string; color: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={[styles.section, { backgroundColor: t.card, borderColor: t.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <View style={[styles.iconDot, { backgroundColor: `${color}22` }]}>
          <Text style={{ fontSize: 15 }}>{icon}</Text>
        </View>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '900' }}>{title}</Text>
      </View>
      <View style={{ gap: 6 }}>{children}</View>
    </View>
  );
}

function Row({ left, text, sub }: { left: string; text: string; sub?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
      <Text style={{ fontSize: 15, width: 22 }}>{left}</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 14, fontWeight: '700' }}>{text}</Text>
        {sub ? (
          <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 17 }} numberOfLines={3}>
            {sub}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 48 },
  talk: { borderRadius: 16, paddingVertical: 14, alignItems: 'center' },
  hero: { alignItems: 'center', borderRadius: 26, borderWidth: 1.5, paddingVertical: 18, paddingHorizontal: 16 },
  bubble: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 6 },
  chip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  section: { borderRadius: 20, borderWidth: 1, padding: 14 },
  iconDot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  itemRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  kind: { borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, marginTop: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  ranks: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  rank: { borderWidth: 1.5, paddingHorizontal: 6, paddingVertical: 3 },
  canChip: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  ask: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 12, paddingVertical: 10 },
  report: { borderRadius: 14, borderWidth: 1, padding: 10 },
  muted: { fontSize: 13, lineHeight: 19 },
  note: { fontSize: 11, lineHeight: 16 },
});

