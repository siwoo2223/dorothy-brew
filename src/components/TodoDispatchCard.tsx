import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { ChoiceSheet, type Choice } from './ChoiceSheet';
import { DIVISIONS, MAX_TEAM_TASKS, TEAM } from '../lib/team';
import {
  allowedMembers,
  itemLine,
  MAX_ITEMS,
  planProblem,
  planTeams,
  setRowTeam,
  toggleRow,
  type Assignee,
  type PlanRow,
  type TodoDispatchAction,
  type TodoPlan,
} from '../lib/todoDispatch';
import { useTheme } from '../lib/theme';

type Phase = 'ready' | 'working' | 'cancelled';

const who = (to: Assignee | null) => {
  if (to === 'owner') return '🙋 사장님이 직접';
  if (!to) return '❔ 팀 고르기';
  const m = TEAM.find((x) => x.id === to);
  return m ? `${m.emoji} ${m.name}` : to;
};

/**
 * 할 일 나눠 주기 확인 카드(대화 안). 도로시가 나눈 계획을 보여 주고, 사장님이 체크를 빼거나 팀을 바꾼 뒤
 * [진행]을 눌러야만 팀원들이 돈다(팀원은 읽기·조사·초안만 — 보내기·저장 없음). 팀이 돌 때 AI 사용료가 든다.
 */
export function TodoDispatchCard({
  action,
  onCancel,
  onRun,
}: {
  action: TodoDispatchAction;
  onCancel: (a: TodoDispatchAction) => void;
  /** [진행]: 고친 계획으로 팀을 돌린다. onStatus = 팀원별 지금 하는 일 한 줄. */
  onRun: (a: TodoDispatchAction, plan: TodoPlan, onStatus: (line: string) => void) => Promise<void>;
}) {
  const t = useTheme();
  const [plan, setPlan] = useState<TodoPlan>(action.plan);
  const [phase, setPhase] = useState<Phase>('ready');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [picking, setPicking] = useState<PlanRow | null>(null);
  const busy = phase === 'working';
  const problem = planProblem(plan);
  const teams = planTeams(plan).length;

  const run = async () => {
    if (busy || problem) return;
    setPhase('working');
    setError('');
    setStatus('팀원들이 지침을 읽는 중…');
    try {
      await onRun(action, plan, setStatus);
    } catch (e) {
      setPhase('ready');
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const cancel = () => {
    setPhase('cancelled');
    onCancel(action);
  };

  if (phase === 'cancelled') return null;

  const choices = (row: PlanRow): Choice[] => [
    ...allowedMembers(row.item).map((m) => ({
      icon: m.emoji,
      label: m.name,
      hint: DIVISIONS.find((d) => d.id === m.division)?.name,
      onPress: () => setPlan((p) => setRowTeam(p, row.item.id, m.id)),
    })),
    { icon: '🙋', label: '사장님이 직접', hint: '팀에 안 보내요', onPress: () => setPlan((p) => setRowTeam(p, row.item.id, 'owner')) },
  ];

  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: t.accent }]}>
      <Text style={[styles.title, { color: t.text }]}>📋 할 일 이렇게 나눠 줄까요?</Text>
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 17 }}>체크를 빼면 이번엔 안 해요. 팀 이름을 누르면 바꿔요.</Text>
      {plan.rows.map((r) => (
        <View key={r.item.id} style={[styles.rowItem, { borderTopColor: t.border }]}>
          <Pressable
            onPress={() => setPlan((p) => toggleRow(p, r.item.id))}
            disabled={busy || (!r.on && r.to === null)}
            hitSlop={6}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: r.on }}
            accessibilityLabel={r.item.text}
            style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}
          >
            <Text style={{ fontSize: 17, color: r.on ? t.accent : t.subtext }}>{r.on ? '☑' : '☐'}</Text>
            <Text style={{ flex: 1, color: r.on ? t.text : t.subtext, fontSize: 14, lineHeight: 20 }}>{itemLine(r.item, 110)}</Text>
          </Pressable>
          <Pressable
            onPress={() => setPicking(r)}
            disabled={busy}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`${r.item.text} 맡을 팀 바꾸기, 지금 ${who(r.to)}`}
            style={[styles.chip, { borderColor: t.border, backgroundColor: t.bg }]}
          >
            <Text style={{ color: r.to ? t.text : t.accent, fontSize: 13, fontWeight: '700' }}>
              {who(r.to)}
              {r.by === 'dorothy' ? ' · 도로시' : ''} ▾
            </Text>
          </Pressable>
        </View>
      ))}
      {plan.left > 0 && (
        <Text style={{ color: t.subtext, fontSize: 12 }}>
          ⏭️ 남은 {plan.left}개는 다음에 해요(한 번에 {MAX_ITEMS}개·{MAX_TEAM_TASKS}팀까지).
        </Text>
      )}
      {plan.recent > 0 && <Text style={{ color: t.subtext, fontSize: 12 }}>최근에 맡긴 {plan.recent}개는 뺐어요.</Text>}
      {busy && <Text style={{ color: t.text, fontSize: 13, lineHeight: 19 }}>{status || '팀원들이 일하는 중…'}</Text>}
      {!!problem && !busy && <Text style={{ color: t.danger, fontSize: 13 }}>{problem}</Text>}
      {!!error && <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{error}</Text>}
      <View style={styles.row}>
        {busy ? (
          <ActivityIndicator size="small" color={t.accent} style={{ flex: 1 }} />
        ) : (
          <Pressable
            onPress={run}
            disabled={!!problem}
            accessibilityRole="button"
            style={[styles.btn, { backgroundColor: t.accent }, !!problem && { opacity: 0.5 }]}
          >
            <Text style={[styles.btnText, { color: t.accentText }]}>진행{teams ? ` (팀 ${teams}곳)` : ''}</Text>
          </Pressable>
        )}
        {!busy && (
          <Pressable onPress={cancel} accessibilityRole="button" style={[styles.btn, { backgroundColor: t.bg, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth }]}>
            <Text style={[styles.btnText, { color: t.subtext }]}>취소</Text>
          </Pressable>
        )}
      </View>
      <Text style={{ color: t.subtext, fontSize: 11, lineHeight: 16 }}>
        [진행]을 눌러야 팀이 움직여요(AI 사용료가 들어요, 1~2분). 팀원은 알아보고 초안만 써요. 보내기는 늘 사장님 확인 카드로 따로 올라와요.
      </Text>
      <ChoiceSheet
        visible={!!picking}
        title="누가 맡을까요?"
        message={picking ? picking.item.text : undefined}
        choices={picking ? choices(picking) : []}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 6, marginTop: 4 },
  title: { fontSize: 15, fontWeight: '800', marginBottom: 2 },
  rowItem: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, gap: 6 },
  chip: { alignSelf: 'flex-end', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 },
  row: { flexDirection: 'row', gap: 8, marginTop: 8, alignItems: 'center' },
  btn: { flex: 1, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', minHeight: 40 },
  btnText: { fontSize: 14, fontWeight: '700' },
});
