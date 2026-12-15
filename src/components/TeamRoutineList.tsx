import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { runTeamMember } from '../lib/assistant';
import { useStore } from '../lib/store';
import type { TeamMemberId } from '../lib/team';
import { routinesOf, whenLabel } from '../lib/teamRoutine';
import { readRoutineLast, readRoutineOn, runTeamRoutines, setRoutineOn } from '../lib/teamRoutineTask';
import { useTheme } from '../lib/theme';

const ago = (ms: number | undefined) => {
  if (!ms) return '아직 안 돌았음';
  const d = new Date(ms);
  return `마지막 ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 비서 팀 화면: 한 팀의 정기 업무 켜기/끄기와 '지금 돌려 보기'. */
export function TeamRoutineList({ team, onChanged }: { team: TeamMemberId; onChanged?: () => void }) {
  const t = useTheme();
  const { getState, actions } = useStore();
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [last, setLast] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const list = routinesOf(team);

  useEffect(() => {
    let alive = true;
    Promise.all([readRoutineOn(), readRoutineLast()]).then(([o, l]) => {
      if (!alive) return;
      setOn(o);
      setLast(l);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!list.length) return <Text style={{ color: t.subtext, fontSize: 13 }}>정기 업무 없음 — 시킬 때만 일해요.</Text>;

  const toggle = (id: string, v: boolean) => {
    setOn((cur) => ({ ...cur, [id]: v }));
    setRoutineOn(id, v)
      .then(() => onChanged?.())
      .catch(() => {});
  };

  const runNow = (id: string) => {
    setNote('팀원이 일하는 중… 끝나면 대화에 보고서를 올려요(1~2분).');
    runTeamRoutines(
      {
        run: (member, task) => runTeamMember(member, task, getState(), actions),
        post: (text, room) => actions.appendChat({ role: 'assistant', text }, room),
        saveDoc: (doc) => actions.addDocument(doc).id,
      },
      { only: id },
    )
      .then((n) => {
        setNote(n ? '보고서를 대화에 올렸어요.' : '다른 정기 업무가 돌고 있어요. 잠시 뒤 다시 눌러 주세요.');
        readRoutineLast().then(setLast);
        onChanged?.();
      })
      .catch(() => setNote('돌리지 못했어요. 잠시 뒤 다시 눌러 주세요.'));
  };

  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: t.text, fontSize: 13, fontWeight: '800' }}>정기 업무(지침서의 ‘언제’)</Text>
      {list.map((r) => (
        <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontSize: 13 }}>
              {r.label} · {whenLabel(r.when)}
            </Text>
            <Text style={{ color: t.subtext, fontSize: 11 }}>{ago(last[r.id])}</Text>
          </View>
          <Pressable onPress={() => runNow(r.id)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${r.label} 지금 돌려 보기`}>
            <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }}>지금</Text>
          </Pressable>
          <Switch value={!!on[r.id]} onValueChange={(v) => toggle(r.id, v)} trackColor={{ true: t.accent }} accessibilityLabel={`${r.label} 정기 업무`} />
        </View>
      ))}
      {note ? <Text style={{ color: t.subtext, fontSize: 12 }}>{note}</Text> : null}
    </View>
  );
}
