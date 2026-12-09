import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CandidateRow, FollowupRow } from '../../app/tasks';
import { type CallRecord } from '../../lib/calls';
import { openDialer, openSmsDraft } from '../../lib/contacts';
import { awaitingDueLabel, isAwaiting } from '../../lib/feedData';
import { useFollowupDraft } from '../../lib/followupDraft';
import { useStore } from '../../lib/store';
import { CCard, CHeader, cStyles, Muted, SectionHead, TodayLine, useCTheme } from './ui';
import { publishScope, refreshC, unhandledMissed, useCData } from './data';

const hm = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const dayHm = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? hm(ms) : `어제 ${hm(ms)}`;
};

/**
 * 연락 탭: 회신 대기 · 받을 것(상대가 줄 것) · 부재중 전화(24시간) · 카톡에서 찾은 할 일 후보. 📞·💬는 전화·문자 앱을 번호만 채워
 * 여는 것이고, 걸기·보내기는 사장님이 직접 누른다. 등록/무시도 사장님이 고른다.
 */
export default function ContactTab() {
  const t = useCTheme();
  const router = useRouter();
  const { state, actions, loaded } = useStore();
  const draft = useFollowupDraft();
  const { calls } = useCData();

  useFocusEffect(
    useCallback(() => {
      refreshC('calls');
      actions.reloadTodoCandidates?.();
    }, [actions]),
  );

  const followups = useMemo(() => (state.followups ?? []).filter((f) => !f.done && !isAwaiting(f)).reverse(), [state.followups]);
  // 받을 것: 기한 가까운 순(기한 없는 건 뒤로).
  const awaiting = useMemo(
    () => (state.followups ?? []).filter((f) => !f.done && isAwaiting(f)).sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999')),
    [state.followups],
  );
  const candidates = useMemo(() => state.todoCandidates ?? [], [state.todoCandidates]);
  const memQueue = state.memoryQueue ?? [];
  const missed = useMemo(() => unhandledMissed(calls.data, state.followups), [calls.data, state.followups]);

  const todayText = `회신 대기 ${followups.length}${awaiting.length ? ` · 받을 것 ${awaiting.length}` : ''} · 부재중 ${calls.data ? missed.length : '…'} · 등록 대기 ${candidates.length}`;

  useEffect(() => {
    const lines = [`[오늘] ${todayText}`];
    for (const f of followups.slice(0, 20)) lines.push(`- 회신 대기: ${f.who} — ${f.what}${f.source ? ` (${f.source})` : ''}`);
    for (const f of awaiting.slice(0, 10)) lines.push(`- 받을 것(상대가 줄 것): ${f.who} — ${f.what}${f.dueAt ? ` 기한 ${f.dueAt}` : ''}${f.dueNote ? ` (${f.dueNote})` : ''}`);
    for (const c of missed.slice(0, 10)) lines.push(`- 부재중 전화: ${c.name || c.number || '모르는 번호'} ${new Date(c.time).toLocaleString('ko-KR')}`);
    for (const c of candidates.slice(0, 10)) lines.push(`- 등록 대기 할 일: ${c.title} (${c.room || c.who})${c.dueAt ? ` 기한 ${c.dueAt}` : ''}`);
    publishScope('contact', `회신 대기 ${followups.length}명`, lines);
  }, [followups, awaiting, missed, candidates, todayText]);

  const addCallback = (c: CallRecord) => {
    const who = c.name || c.number || '모르는 번호';
    actions.addFollowup({ who, what: '전화 회신', source: '부재중 전화' });
    Alert.alert('회신 대기 등록', `${who}에게 전화 회신을 '회신 대기'에 넣었어요.`);
  };

  if (!loaded) return <View style={{ flex: 1, backgroundColor: t.bg }}><CHeader title="연락" /><ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /></View>;

  const empty = !followups.length && !awaiting.length && !candidates.length && !missed.length;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CHeader title="연락" />
      <TodayLine text={todayText} />
      <ScrollView
        contentContainerStyle={cStyles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={calls.loading}
            onRefresh={() => {
              refreshC('calls', true);
              actions.reloadTodoCandidates?.();
            }}
            tintColor={t.accent}
            colors={[t.accent]}
          />
        }
      >
        {followups.length > 0 && <SectionHead title={`회신 대기 ${followups.length}`} more="할 일 전체" onMore={() => router.navigate('/tasks')} />}
        {followups.map((f) => (
          <FollowupRow
            key={f.id}
            followup={f}
            onToggle={() => actions.completeFollowup(f.id)}
            onDelete={() => actions.deleteFollowup(f.id)}
            onDraft={() => draft.make(f)}
            drafting={draft.busyId === f.id}
          />
        ))}

        {awaiting.length > 0 && <SectionHead title={`받을 것 ${awaiting.length}`} />}
        {awaiting.length > 0 && <Muted>상대가 보내 주기로 한 것이에요. 상대가 그 방에서 답하면 도로시가 알아채는 대로 빠져요.</Muted>}
        {awaiting.map((f) => {
          const due = awaitingDueLabel(f);
          return (
            <FollowupRow
              key={f.id}
              followup={f}
              late={due.late}
              onToggle={() => actions.completeFollowup(f.id)}
              onDelete={() => actions.deleteFollowup(f.id)}
              onDraft={() => draft.make(f)}
              drafting={draft.busyId === f.id}
            />
          );
        })}

        {missed.length > 0 && <SectionHead title={`부재중 전화 · 24시간 ${missed.length}`} />}
        {missed.length > 0 && (
          <CCard style={{ paddingVertical: 2 }}>
            {missed.slice(0, 12).map((c, i) => (
              <View key={c.id} style={[styles.callRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{c.name || c.number || '모르는 번호'}</Text>
                  <Text style={{ color: t.subtext, fontSize: 12 }}>{`${c.type === 'rejected' ? '거절' : '부재중'} · ${dayHm(c.time)}${c.name && c.number ? ` · ${c.number}` : ''}`}</Text>
                </View>
                {!!c.number && (
                  <>
                    {/* 전화·문자 앱을 번호가 채워진 채로 열기만 한다(걸기·보내기는 사장님이 직접). */}
                    <Pressable onPress={() => openDialer(c.number)} hitSlop={6} accessibilityLabel="전화 앱 열기" style={[styles.iconBtn, { borderColor: t.border }]}>
                      <Text style={{ fontSize: 15 }}>📞</Text>
                    </Pressable>
                    <Pressable onPress={() => openSmsDraft(c.number)} hitSlop={6} accessibilityLabel="문자 앱 열기" style={[styles.iconBtn, { borderColor: t.border }]}>
                      <Text style={{ fontSize: 15 }}>💬</Text>
                    </Pressable>
                  </>
                )}
                <Pressable onPress={() => addCallback(c)} hitSlop={6} style={[styles.regBtn, { borderColor: t.accent }]}>
                  <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }}>회신 등록</Text>
                </Pressable>
              </View>
            ))}
          </CCard>
        )}

        {candidates.length > 0 && <SectionHead title={`카톡에서 찾은 할 일 ${candidates.length}`} />}
        {candidates.length > 0 && <Muted>맞으면 등록, 아니면 ×로 무시하세요.</Muted>}
        {candidates.map((c) => (
          <CandidateRow key={c.id} c={c} onApprove={() => actions.approveTodoCandidate(c.id)} onDismiss={() => actions.dismissTodoCandidate(c.id)} />
        ))}

        {/* 도로시가 알아낸 '확인할 기억': 연락은 아니라서 맨 아래 조용한 한 줄. */}
        {memQueue.length > 0 && (
          <CCard onPress={() => router.navigate('/memory')} label={`확인할 기억 ${memQueue.length}개`} style={{ paddingVertical: 10 }}>
            <Muted>🧐 확인할 기억 {memQueue.length}개 · {memQueue[memQueue.length - 1].content} — 맞는지 확인 ›</Muted>
          </CCard>
        )}

        {calls.state === 'error' && <Muted>통화 기록을 못 불러왔어요.</Muted>}
        {empty && calls.data && <Muted>지금 답할 연락이 없어요 👍</Muted>}
        {empty && !calls.data && calls.loading && <ActivityIndicator style={{ marginTop: 20 }} color={t.accent} />}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  callRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  iconBtn: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  regBtn: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 5 },
});
