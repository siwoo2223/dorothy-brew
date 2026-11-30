import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Card, Input, Title } from '../components/ui';
import { canOpenPhoneApps, openDialer, openSmsDraft, resolvePhone, type PhoneMatch } from '../lib/contacts';
import { awaitingDueLabel, isAwaiting } from '../lib/feedData';
import { useFollowupDraft } from '../lib/followupDraft';
import { useStore } from '../lib/store';
import type { Followup, Routine, Task, TodoCandidate } from '../lib/types';
import { useTheme } from '../lib/theme';

type Preset = { label: string; at: () => Date | undefined };

const at = (daysFromToday: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  d.setHours(hour, 0, 0, 0);
  return d;
};

const PRESETS: Preset[] = [
  { label: '기한 없음', at: () => undefined },
  { label: '1시간 후', at: () => new Date(Date.now() + 60 * 60 * 1000) },
  { label: '오늘 저녁 9시', at: () => at(0, 21) },
  { label: '내일 아침 9시', at: () => at(1, 9) },
];

export default function Tasks() {
  const t = useTheme();
  const { state, actions } = useStore();
  const draft = useFollowupDraft();
  const [title, setTitle] = useState('');
  const [preset, setPreset] = useState(0);

  const add = async () => {
    if (!title.trim()) return;
    await actions.addTask({ title: title.trim(), dueAt: PRESETS[preset].at()?.toISOString() });
    setTitle('');
    setPreset(0);
  };

  // Pick up to-dos the background check detected from watched rooms while the app was open.
  useFocusEffect(useCallback(() => { actions.reloadTodoCandidates(); }, [actions]));
  const candidates = state.todoCandidates ?? [];

  const byDue = (a: Task, b: Task) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999');
  const open = state.tasks.filter((x) => !x.done).sort(byDue);
  const done = state.tasks.filter((x) => x.done).reverse();
  const openFollowups = (state.followups ?? []).filter((f) => !f.done).reverse();
  const routines = state.routines ?? [];

  // Group open tasks by urgency so the most pressing ones are on top.
  const now = new Date();
  const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999);
  const overdue = open.filter((x) => x.dueAt && new Date(x.dueAt) < now);
  const todayTasks = open.filter((x) => x.dueAt && new Date(x.dueAt) >= now && new Date(x.dueAt) <= endOfToday);
  const upcoming = open.filter((x) => x.dueAt && new Date(x.dueAt) > endOfToday);
  const undated = open.filter((x) => !x.dueAt);

  const taskRow = (task: Task) => (
    <TaskRow key={task.id} task={task} onToggle={() => actions.setTaskDone(task.id, true)} onDelete={() => actions.deleteTask(task.id)} />
  );

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Card>
        <Input value={title} onChangeText={setTitle} placeholder="할 일 추가 (예: 엄마한테 전화)" onSubmitEditing={add} returnKeyType="done" />
        <View style={styles.presets}>
          {PRESETS.map((p, i) => (
            <Pressable
              key={p.label}
              onPress={() => setPreset(i)}
              style={[styles.preset, { borderColor: i === preset ? t.accent : t.border, backgroundColor: i === preset ? t.accent : 'transparent' }]}
            >
              <Text style={{ color: i === preset ? t.accentText : t.text, fontSize: 13 }}>{p.label}</Text>
            </Pressable>
          ))}
        </View>
        <Button label="추가" onPress={add} disabled={!title.trim()} />
        <Body muted>자세한 시간은 도로시에게 말로 부탁해도 돼요. “금요일 오후 3시 치과 예약 알려줘”</Body>
      </Card>

      {candidates.length > 0 && (
        <>
          <Title>📥 도로시가 찾은 할 일 ({candidates.length})</Title>
          <Body muted>카톡 방에서 사장님께 온 요청이에요. 맞으면 등록, 아니면 무시하세요.</Body>
          {candidates.map((c) => (
            <CandidateRow key={c.id} c={c} onApprove={() => actions.approveTodoCandidate(c.id)} onDismiss={() => actions.dismissTodoCandidate(c.id)} />
          ))}
        </>
      )}

      {openFollowups.length > 0 && (
        <>
          <Title>✉️ 회신·부탁 ({openFollowups.length})</Title>
          <Body muted>답장할 사람과 받을 것(상대가 보내 주기로 한 것)이에요. “답장 문구”·“재촉 문구”를 누르면 도로시가 초안을 써서 대화에 올려요(보내기는 사장님이 눌러야 해요).</Body>
          {openFollowups.map((f) => (
            <FollowupRow
              key={f.id}
              followup={f}
              onToggle={() => actions.completeFollowup(f.id)}
              onDelete={() => actions.deleteFollowup(f.id)}
              late={isAwaiting(f) && awaitingDueLabel(f).late}
              onDraft={() => draft.make(f)}
              drafting={draft.busyId === f.id}
            />
          ))}
        </>
      )}

      {routines.length > 0 && (
        <>
          <Title>🔁 반복 알림 ({routines.length})</Title>
          {routines.map((r) => (
            <RoutineRow key={r.id} routine={r} onDelete={() => actions.deleteRoutine(r.id)} />
          ))}
        </>
      )}

      {/* (wave4 PB) 회사 서버의 예약 실행·변화 감시는 따로 화면에. 여기 반복 알림은 이 폰에서 울리기만 한다. */}
      <Pressable onPress={() => router.navigate('/watches')} hitSlop={6} accessibilityRole="link">
        <Text style={{ color: t.accent, fontSize: 14, fontWeight: '700' }}>👀 예약·감시 보기 (바뀌면 알려줘 · 정해진 때 정리)</Text>
      </Pressable>

      {open.length === 0 && <Body muted>할 일이 없어요. 여유로운 하루 보내세요 🌿</Body>}

      {overdue.length > 0 && (
        <>
          <Title>⚠️ 기한 지남 ({overdue.length})</Title>
          {overdue.map(taskRow)}
        </>
      )}
      {todayTasks.length > 0 && (
        <>
          <Title>📍 오늘 ({todayTasks.length})</Title>
          {todayTasks.map(taskRow)}
        </>
      )}
      {upcoming.length > 0 && (
        <>
          <Title>🗓️ 예정 ({upcoming.length})</Title>
          {upcoming.map(taskRow)}
        </>
      )}
      {undated.length > 0 && (
        <>
          <Title>📌 기한 없음 ({undated.length})</Title>
          {undated.map(taskRow)}
        </>
      )}

      {done.length > 0 && <Title>완료 ({done.length})</Title>}
      {done.map((task) => (
        <TaskRow key={task.id} task={task} onToggle={() => actions.setTaskDone(task.id, false)} onDelete={() => actions.deleteTask(task.id)} />
      ))}
    </ScrollView>
  );
}

export function TaskRow({ task, onToggle, onDelete }: { task: Task; onToggle: () => void; onDelete: () => void }) {
  const t = useTheme();
  const overdue = !task.done && task.dueAt && new Date(task.dueAt) < new Date();
  return (
    <View style={[styles.row, { backgroundColor: t.card, borderColor: t.border }]}>
      <Pressable onPress={onToggle} hitSlop={8} style={[styles.check, { borderColor: t.accent, backgroundColor: task.done ? t.accent : 'transparent' }]}>
        {task.done && <Text style={{ color: '#fff', fontSize: 13 }}>✓</Text>}
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text style={{ color: task.done ? t.subtext : t.text, fontSize: 15, textDecorationLine: task.done ? 'line-through' : 'none' }}>{task.title}</Text>
        {task.dueAt && (
          <Text style={{ color: overdue ? t.danger : t.subtext, fontSize: 12 }}>
            {overdue ? '기한 지남 · ' : task.notificationId ? '🔔 ' : ''}
            {new Date(task.dueAt).toLocaleString('ko-KR', { month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })}
          </Text>
        )}
        {task.notes ? <Text style={{ color: t.subtext, fontSize: 12 }}>{task.notes}</Text> : null}
      </View>
      <Pressable onPress={onDelete} hitSlop={8}>
        <Text style={{ color: t.subtext, fontSize: 18 }}>×</Text>
      </Pressable>
    </View>
  );
}

const WEEKDAY_KR = ['', '일', '월', '화', '수', '목', '금', '토']; // expo weekday 1=Sun … 7=Sat
function RoutineRow({ routine, onDelete }: { routine: Routine; onDelete: () => void }) {
  const t = useTheme();
  const when =
    (routine.repeat === 'weekly' ? `매주 ${WEEKDAY_KR[routine.weekday ?? 1]}요일` : '매일') +
    ` ${String(routine.hour).padStart(2, '0')}:${String(routine.minute).padStart(2, '0')}`;
  return (
    <View style={[styles.row, { backgroundColor: t.card, borderColor: t.border }]}>
      <Text style={{ fontSize: 16 }}>🔁</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 15 }}>{routine.title}</Text>
        <Text style={{ color: t.subtext, fontSize: 12 }}>{when}{routine.notificationId ? ' · 🔔' : ' · 알림 꺼짐'}</Text>
      </View>
      <Pressable onPress={onDelete} hitSlop={8}>
        <Text style={{ color: t.subtext, fontSize: 18 }}>×</Text>
      </Pressable>
    </View>
  );
}

export function CandidateRow({ c, onApprove, onDismiss }: { c: TodoCandidate; onApprove: () => void; onDismiss: () => void }) {
  const t = useTheme();
  const when = c.dueAt
    ? new Date(c.dueAt).toLocaleString('ko-KR', { month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })
    : '시각 없음 → 회신 대기';
  // 메일에서 찾은 후보: 어디서 왔는지와, 날짜는 도로시가 메일 글에서 읽은 것임을 밝힌다.
  const from = c.source === 'mail' ? `✉️ ${c.room || c.who}` : c.room || c.who;
  const whenLabel = c.source === 'mail' && c.dueAt ? `${when} (메일 글에서 읽음)` : when;
  return (
    <View style={[styles.row, { backgroundColor: t.card, borderColor: t.accent }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{c.title}</Text>
        <Text style={{ color: t.subtext, fontSize: 12 }}>{[from, c.shipment, whenLabel].filter(Boolean).join(' · ')}</Text>
      </View>
      <Pressable onPress={onApprove} hitSlop={6} style={[styles.draftBtn, { borderColor: t.accent, backgroundColor: t.accent }]}>
        <Text style={{ color: t.accentText, fontSize: 12, fontWeight: '700' }}>등록</Text>
      </Pressable>
      <Pressable onPress={onDismiss} hitSlop={8}>
        <Text style={{ color: t.subtext, fontSize: 18 }}>×</Text>
      </Pressable>
    </View>
  );
}

/** 번호가 하나면 바로, 둘 이상이면 고르게 한 뒤 act(번호)를 부른다. 전화·문자 앱을 띄우기만 한다. */
function pickPhone(phones: PhoneMatch[], act: (number: string) => Promise<boolean>) {
  const run = (n: string) => {
    act(n).then((ok) => {
      if (!ok) Alert.alert('열지 못했어요', '전화·문자 앱을 열 수 없어요.');
    });
  };
  if (phones.length === 1) return run(phones[0].number);
  const two = phones.slice(0, 2);
  Alert.alert(
    '어느 번호로 할까요?',
    phones.length > 2 ? `번호가 ${phones.length}개예요. 다른 번호는 연락처에서 확인해 주세요.` : undefined,
    [...two.map((p) => ({ text: `${p.name ? p.name + ' ' : ''}${p.number}`, onPress: () => run(p.number) })), { text: '취소', style: 'cancel' as const }],
  );
}

export function FollowupRow({
  followup,
  onToggle,
  onDelete,
  onDraft,
  late = false,
  drafting = false,
}: {
  followup: Followup;
  onToggle: () => void;
  onDelete: () => void;
  onDraft: () => void;
  /** 받을 것의 기한이 지났으면 기한 줄을 빨갛게. */
  late?: boolean;
  /** 도로시가 이 줄의 초안을 쓰는 중. */
  drafting?: boolean;
}) {
  const t = useTheme();
  const awaiting = isAwaiting(followup);
  const due = awaiting ? awaitingDueLabel(followup).text : '';
  // 이 사람 번호를 알면(번호가 적혀 있거나 연락처에 있으면) 📞·💬 버튼을 보여 준다. 누르면 앱만 열리고, 걸기·보내기는 사장님이 누른다.
  const [phones, setPhones] = useState<PhoneMatch[]>([]);
  useEffect(() => {
    if (!canOpenPhoneApps()) return;
    let alive = true;
    resolvePhone(followup.who)
      .then((r) => {
        if (alive) setPhones(r.matches);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [followup.who]);
  return (
    <View style={[styles.row, { backgroundColor: t.card, borderColor: t.border }]}>
      <Pressable onPress={onToggle} hitSlop={8} style={[styles.check, { borderColor: t.accent, backgroundColor: 'transparent' }]} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 15 }}>{followup.who}</Text>
        <Text style={{ color: t.subtext, fontSize: 12 }}>
          {awaiting ? '받을 것 · ' : ''}
          {followup.what}
          {followup.source ? ` · ${followup.source}` : ''}
        </Text>
        {!!due && (
          <Text style={{ color: late ? t.danger : t.subtext, fontSize: 12 }} numberOfLines={2}>
            {due}
            {followup.dueNote ? ` · ${followup.dueNote}` : ''}
          </Text>
        )}
      </View>
      {phones.length > 0 && (
        <>
          <Pressable onPress={() => pickPhone(phones, openDialer)} hitSlop={6} accessibilityLabel="전화 앱 열기" style={[styles.iconBtn, { borderColor: t.border }]}>
            <Text style={{ fontSize: 15 }}>📞</Text>
          </Pressable>
          <Pressable onPress={() => pickPhone(phones, (n) => openSmsDraft(n))} hitSlop={6} accessibilityLabel="문자 앱 열기" style={[styles.iconBtn, { borderColor: t.border }]}>
            <Text style={{ fontSize: 15 }}>💬</Text>
          </Pressable>
        </>
      )}
      <Pressable onPress={onDraft} disabled={drafting} hitSlop={6} style={[styles.draftBtn, { borderColor: t.accent, opacity: drafting ? 0.6 : 1 }]}>
        <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }}>{drafting ? '쓰는 중…' : awaiting ? '재촉 문구' : '답장 문구'}</Text>
      </Pressable>
      <Pressable onPress={onDelete} hitSlop={8}>
        <Text style={{ color: t.subtext, fontSize: 18 }}>×</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  preset: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  draftBtn: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
  iconBtn: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
});
