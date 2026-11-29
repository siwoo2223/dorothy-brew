import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TaskRow } from '../../app/tasks';
import { LAYOUT } from '../../lib/layout';
import { useStore } from '../../lib/store';
import type { Sailing } from '../../lib/types';
import { manilaYmd } from '../../widgets/lines';
import { CCard, CHeader, Chip, cStyles, Muted, SectionHead, TodayLine, useCTheme } from './ui';
import { dueTasks, localYmd, manilaToday, mdw, publishScope, refreshC, todaysEvents, upcomingEvents, useCData } from './data';

const MANILA = 8 * 3600_000;
const hmManila = (ms: number) => new Date(ms + MANILA).toISOString().slice(11, 16);
function dayLabel(ymd: string, today: string): string {
  if (ymd <= today) return '오늘';
  const diff = Math.round((Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return diff === 1 ? '내일' : mdw(ymd);
}
const sailingDate = (s: Sailing) => s.etd || s.cyCutoff || s.docCutoff || s.eta || '';

/**
 * 일정 탭: 구글 캘린더(앱이 받아 둔 캐시 → 연결돼 있으면 새로) · 저장된 출항 스케줄 · 기한 있는 할 일.
 */
export default function AgendaTab() {
  const t = useCTheme();
  const router = useRouter();
  const { state, actions, loaded } = useStore();
  const { agenda } = useCData();
  const a = agenda.data;

  useFocusEffect(
    useCallback(() => {
      refreshC('agenda');
    }, []),
  );

  const events = useMemo(() => upcomingEvents(a, 7), [a]);
  const todayEv = useMemo(() => todaysEvents(a), [a]);
  const { open, overdue } = useMemo(() => dueTasks(state.tasks), [state.tasks]);
  const dated = useMemo(() => [...open].sort((x, y) => (x.dueAt ?? '').localeCompare(y.dueAt ?? '')), [open]);
  const today = localYmd();
  const sailings = useMemo(
    () =>
      (state.sailings ?? [])
        .filter((s) => !!s && (s.etd ?? '') >= today)
        .sort((x, y) => {
          // 부킹했거나 직접 넣은 배를 먼저, 그다음 날짜 순.
          const mine = (s: Sailing) => (s.booked || s.source !== 'auto' ? 0 : 1);
          return mine(x) - mine(y) || sailingDate(x).localeCompare(sailingDate(y));
        })
        .slice(0, 6),
    [state.sailings, today],
  );
  const nextEtd = sailings.map((s) => s.etd ?? '').filter(Boolean).sort()[0];

  const todayText = [
    a?.connected ? `오늘 일정 ${todayEv.length}` : agenda.state === 'off' ? '캘린더 연결 전' : agenda.state === 'error' ? '일정 못 불러옴' : '일정 불러오는 중',
    `기한 지난 할 일 ${overdue.length}`,
    nextEtd ? `다음 출항 ${mdw(nextEtd)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  useEffect(() => {
    const lines = [`[오늘] ${todayText}`];
    if (a && a.connected) for (const e of events.slice(0, 15)) lines.push(`- 일정: ${e.allDay ? `${e.start.slice(0, 10)} 종일` : new Date(e.startMs).toLocaleString('ko-KR')} ${e.title}${e.location ? ` @${e.location}` : ''}`);
    for (const s of sailings) {
      lines.push(`- 출항 스케줄: ${s.carrier} ${s.voyageNo ?? ''} ${s.from ?? ''}→${s.to ?? ''} 서류 ${s.docCutoff ?? '?'} 반입 ${s.cyCutoff ?? '?'} 출항 ${s.etd ?? '?'} 도착 ${s.eta ?? '?'}${s.booked ? ' (부킹함)' : ''}`);
    }
    for (const x of dated.slice(0, 15)) lines.push(`- 할 일: ${x.title} 기한 ${x.dueAt}`);
    publishScope('agenda', `7일 일정 ${a ? events.length : 0}건`, lines);
  }, [a, events, sailings, dated, todayText]);

  if (!loaded) return <View style={{ flex: 1, backgroundColor: t.bg }}><CHeader title="일정" /><ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /></View>;

  const todayManila = manilaToday();
  const asOf = a && !a.live && a.savedAt ? `${manilaYmd(a.savedAt).slice(5).replace('-', '/')} ${hmManila(a.savedAt)} 기준 (구글에 새로 못 물어봤어요)` : '';

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CHeader title="일정" />
      <TodayLine text={todayText} danger={overdue.length > 0} />
      <ScrollView
        contentContainerStyle={cStyles.scroll}
        refreshControl={<RefreshControl refreshing={agenda.loading} onRefresh={() => refreshC('agenda', true)} tintColor={t.accent} colors={[t.accent]} />}
      >
        <SectionHead title="캘린더 · 앞으로 7일" />
        {agenda.state === 'off' ? (
          <CCard onPress={() => router.navigate('/settings')}>
            <Muted>
              {LAYOUT === 'c'
                ? '구글 캘린더가 연결되지 않았어요. v2 시험판에서는 구글 연결이 안 될 수 있어요. 일정은 기존 도로시에서 보세요.'
                : '구글 캘린더가 연결되지 않았어요. 설정 → 구글 연결에서 연결해 주세요. ›'}
            </Muted>
          </CCard>
        ) : !a ? (
          agenda.state === 'error' ? <Muted>일정을 못 불러왔어요. 아래로 당겨서 다시 시도해 주세요.</Muted> : <ActivityIndicator style={{ marginVertical: 12 }} color={t.accent} />
        ) : events.length === 0 ? (
          <CCard><Muted>{`앞으로 7일 일정이 없어요 👍${asOf ? `\n${asOf}` : ''}`}</Muted></CCard>
        ) : (
          <CCard style={{ paddingVertical: 4 }}>
            {events.slice(0, 12).map((e, i) => {
              const day = e.allDay ? e.start.slice(0, 10) : manilaYmd(e.startMs);
              return (
                <View key={e.id} style={[styles.evRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}>
                  <View style={{ width: 82 }}>
                    <Text style={{ color: day <= todayManila ? t.accent : t.text, fontSize: 13, fontWeight: '800' }}>{dayLabel(day, todayManila)}</Text>
                    <Text style={{ color: t.subtext, fontSize: 12 }}>{e.allDay ? '종일' : e.started ? '진행 중' : hmManila(e.startMs)}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 14, fontWeight: '600' }} numberOfLines={2}>{e.title}</Text>
                    {!!e.location && <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={1}>{e.location}</Text>}
                  </View>
                </View>
              );
            })}
          </CCard>
        )}
        {!!asOf && events.length > 0 && <Muted>{asOf}</Muted>}
        {a?.partial && <Muted>일부 구글 계정은 일정을 못 불러왔어요.</Muted>}

        <SectionHead title="출항 스케줄" more="전체" onMore={() => router.navigate('/schedule')} />
        {sailings.length === 0 ? (
          <CCard onPress={() => router.navigate('/schedule')}>
            <Muted>저장된 다가오는 출항이 없어요. 출항 스케줄에서 선사 새로고침을 누르거나, 대화에 스케줄 사진을 보내면 저장돼요. ›</Muted>
          </CCard>
        ) : (
          sailings.map((s) => (
            <CCard key={s.id} onPress={() => router.navigate('/schedule')}>
              <View style={cStyles.row}>
                <Text style={[cStyles.title, { color: t.text, flex: 1 }]} numberOfLines={1}>{`${s.carrier}${s.voyageNo ? ` ${s.voyageNo}` : ''}`}</Text>
                <Chip text={s.booked ? '부킹함' : s.source === 'auto' ? '선사 스케줄' : '직접 저장'} tone={s.booked || s.source !== 'auto' ? 'acc' : 'plain'} />
              </View>
              {!!(s.from || s.to) && <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={1}>{`${s.from ?? '?'} → ${s.to ?? '?'}${s.vessel ? ` · ${s.vessel}` : ''}`}</Text>}
              <Text style={{ color: t.text, fontSize: 12 }} numberOfLines={2}>
                {[s.docCutoff ? `서류 ${mdw(s.docCutoff)}` : '', s.cyCutoff ? `반입 ${mdw(s.cyCutoff)}` : '', s.etd ? `출항 ${mdw(s.etd)}` : '', s.eta ? `도착 ${mdw(s.eta)}` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </CCard>
          ))
        )}

        <SectionHead title={`기한 있는 할 일 ${dated.length}`} more="할 일 전체" onMore={() => router.navigate('/tasks')} />
        {dated.length === 0 ? (
          <Muted>기한 있는 할 일이 없어요.</Muted>
        ) : (
          dated.slice(0, 15).map((x) => <TaskRow key={x.id} task={x} onToggle={() => actions.setTaskDone(x.id, true)} onDelete={() => actions.deleteTask(x.id)} />)
        )}
        {dated.length > 15 && (
          <Pressable onPress={() => router.navigate('/tasks')} hitSlop={6}>
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>{`외 ${dated.length - 15}개 · 할 일 전체 보기 ›`}</Text>
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  evRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 9 },
});
