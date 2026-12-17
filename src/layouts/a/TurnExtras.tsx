/**
 * A 화면이 대화에 올린 말 아래에 붙는 것(대화 화면이 말풍선 바로 아래에 그린다):
 *  - 아침 인사: 브리핑 항목 줄 — 누르면 그 화면(마감·출항 → 출항 스케줄, 입금·미수 → 미수금 …).
 *  - 할 일 후보: 체크 줄 + [할 일 N개 추가] · [고치기] · [나중에]. 체크한 것만 할 일(시각 없으면 회신 대기)로 넣고,
 *    체크를 뺀 건 후보에서 뺀다. [나중에]는 접어 두기만 한다(할 일 화면·서랍에 그대로).
 *    줄마다 [완료]: 이미 한 일이면 체크 없이 한 번에 완료된 할 일로 남긴다(줄이 그어지고 '최근 완료한 일'에 보임).
 * 아무것도 저절로 보내거나 넣지 않는다.
 */
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Input } from '../../components/ui';
import { plain } from '../../lib/briefItems';
import { formatManila, manilaDayKey } from '../../lib/manilaTime';
import { useStore } from '../../lib/store';
import { useTheme, type Theme } from '../../lib/theme';
import type { ChatTurn, TodoCandidate } from '../../lib/types';
import { AIcon } from './icons';
import { briefItemHref } from './logic';
import { setTodoTurnLater, useTodoLater } from './state';

/** 이 말 아래에 그릴 게 있는지(대화 화면이 묻는다). */
export function hasTurnExtras(t: ChatTurn): boolean {
  return t.role === 'assistant' && (!!t.morning || (Array.isArray(t.todoIds) && t.todoIds.length > 0));
}

export function TurnExtras({ item }: { item: ChatTurn }) {
  if (item.morning) return <MorningRows day={item.morning.day} items={Array.isArray(item.morning.items) ? item.morning.items : []} />;
  if (Array.isArray(item.todoIds) && item.todoIds.length) return <TodoBlock turnId={item.id} ids={item.todoIds} />;
  return null;
}

const TAG: Record<string, string> = {
  '/schedule': '출항·마감',
  '/receivables': '돈',
  '/finance': '돈',
  '/company': '화물',
  '/tasks': '할 일',
  '/memory': '기억',
  '/expenses': '지출',
  '/today': '오늘',
};

function MorningRows({ day, items }: { day: string; items: string[] }) {
  const t = useTheme();
  const isToday = day === manilaDayKey();
  const rows = items.filter((x) => typeof x === 'string' && plain(x));
  if (!rows.length && !isToday) return null;
  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
      {rows.map((text, i) => {
        const href = briefItemHref(text);
        return (
          <Pressable
            key={`${i}-${text.slice(0, 12)}`}
            onPress={() => router.navigate(href as Href)}
            accessibilityRole="button"
            accessibilityLabel={`${plain(text)} — ${TAG[href] ?? '화면'} 열기`}
            style={({ pressed }) => [styles.mrow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }, { opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={[styles.tag, { backgroundColor: t.accentSoft }]}>
              <Text style={{ color: t.accent, fontSize: 11, fontWeight: '800' }} numberOfLines={1}>
                {TAG[href] ?? '오늘'}
              </Text>
            </View>
            <Text style={{ color: t.text, fontSize: 14, lineHeight: 20, flex: 1 }} numberOfLines={3}>
              {plain(text)}
            </Text>
            <AIcon name="chev" size={16} color={t.subtext} />
          </Pressable>
        );
      })}
      {isToday && (
        <Pressable
          onPress={() => router.navigate({ pathname: '/today', params: { brief: '1' } })}
          accessibilityRole="button"
          style={({ pressed }) => [styles.mrow, rows.length > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={{ color: t.subtext, fontSize: 13, fontWeight: '700', flex: 1 }}>아침 정리 전체 보기</Text>
          <AIcon name="chev" size={16} color={t.subtext} />
        </Pressable>
      )}
    </View>
  );
}

const whenOf = (c: TodoCandidate) => (c.dueAt && formatManila(c.dueAt) ? `${formatManila(c.dueAt)}까지` : '시각 없음 → 회신 대기로');

function TodoBlock({ turnId, ids }: { turnId: string; ids: string[] }) {
  const t = useTheme();
  const { state, actions } = useStore();
  const later = useTodoLater();
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState<{ id: string; title: string }[]>([]);

  const pending = state.todoCandidates ?? [];
  const cands = ids.map((id) => pending.find((c) => c && c.id === id)).filter((c): c is TodoCandidate => !!c);
  if (!cands.length && !finished.length) return null; // 다 처리함(여기서든 할 일 화면에서든)

  if (later.has(turnId)) {
    return (
      <View style={[styles.quiet, { borderColor: t.border }]}>
        <Text style={{ color: t.subtext, fontSize: 12, flex: 1 }}>나중에 볼 할 일 {cands.length}개 · 할 일 화면과 서랍에 남아 있어요</Text>
        <Pressable onPress={() => setTodoTurnLater(turnId, false)} hitSlop={8} accessibilityRole="button">
          <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>다시 보기</Text>
        </Pressable>
      </View>
    );
  }

  const picked = cands.filter((c) => !off[c.id]);
  const titleOf = (c: TodoCandidate) => (titles[c.id] ?? c.title).trim() || c.title;

  const finish = (c: TodoCandidate) => {
    if (busy) return;
    const task = actions.completeTodoCandidate(c.id, { title: titleOf(c) });
    if (task) setFinished((f) => [...f, { id: task.id, title: task.title }]);
  };

  const add = async () => {
    if (busy || !picked.length) return;
    setBusy(true);
    try {
      const done: string[] = [];
      for (const c of picked) {
        const title = titleOf(c);
        await actions.approveTodoCandidate(c.id, { title });
        done.push(`${title}${c.dueAt ? '' : ' (회신 대기)'}`);
      }
      // 체크를 뺀 건 '이건 할 일이 아니에요'로 본다(후보에서 뺌 — 할 일 화면의 무시와 같다).
      const rest = cands.filter((c) => off[c.id]);
      for (const c of rest) actions.dismissTodoCandidate(c.id);
      actions.appendChat({
        role: 'assistant',
        text: `✅ 할 일에 넣었어요: ${done.join(', ')}${rest.length ? `\n체크를 뺀 ${rest.length}개는 뺐어요.` : ''}`,
      });
      setEditing(false);
    } catch (e) {
      Alert.alert('할 일을 넣지 못했어요', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border, paddingBottom: 10 }]}>
      {cands.map((c, i) => {
        const on = !off[c.id];
        return (
          <View key={c.id} style={[styles.trow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}>
            <Pressable
              onPress={() => setOff((o) => ({ ...o, [c.id]: on }))}
              hitSlop={10}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${titleOf(c)} ${on ? '넣기' : '빼기'}`}
              style={[styles.cbx, on ? { backgroundColor: t.accent, borderColor: t.accent } : { borderColor: t.subtext }]}
            >
              {on && <AIcon name="check" size={13} color={t.accentText} />}
            </Pressable>
            <View style={{ flex: 1, minWidth: 0 }}>
              {editing ? (
                <Input
                  value={titles[c.id] ?? c.title}
                  onChangeText={(v) => setTitles((x) => ({ ...x, [c.id]: v }))}
                  style={{ paddingVertical: 6, fontSize: 14 }}
                  accessibilityLabel="할 일 고치기"
                />
              ) : (
                <Text style={{ color: on ? t.text : t.subtext, fontSize: 14, fontWeight: '700', textDecorationLine: on ? 'none' : 'line-through' }} numberOfLines={2}>
                  {titleOf(c)}
                </Text>
              )}
              <Text style={{ color: t.subtext, fontSize: 12, marginTop: 1 }} numberOfLines={2}>
                {[c.source === 'call' ? c.room : c.who || c.room, c.shipment, whenOf(c)].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Pressable
              onPress={() => finish(c)}
              disabled={busy}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`${titleOf(c)} 완료`}
              style={({ pressed }) => [styles.done, { borderColor: t.accent, opacity: busy ? 0.45 : pressed ? 0.7 : 1 }]}
            >
              <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>완료</Text>
            </Pressable>
          </View>
        );
      })}
      {finished.map((f, i) => (
        <View key={f.id} style={[styles.trow, (i > 0 || cands.length > 0) && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}>
          <View style={[styles.cbx, { backgroundColor: t.subtext, borderColor: t.subtext }]}>
            <AIcon name="check" size={13} color={t.card} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: t.subtext, fontSize: 14, fontWeight: '700', textDecorationLine: 'line-through' }} numberOfLines={2}>
              {f.title}
            </Text>
            <Text style={{ color: t.subtext, fontSize: 12, marginTop: 1 }}>완료 · 최근 완료한 일에 넣었어요</Text>
          </View>
        </View>
      ))}
      {picked.length < cands.length && (
        <Text style={{ color: t.subtext, fontSize: 12, marginTop: 2 }}>체크를 뺀 {cands.length - picked.length}개는 넣을 때 후보에서 빠져요</Text>
      )}
      {cands.length > 0 && (
        <View style={styles.btns}>
          <Btn t={t} primary label={busy ? '' : `할 일 ${picked.length}개 추가`} onPress={add} disabled={busy || !picked.length} busy={busy} />
          <Btn t={t} label={editing ? '다 고쳤어요' : '고치기'} onPress={() => setEditing((e) => !e)} disabled={busy} />
          <Btn t={t} ghost label="나중에" onPress={() => setTodoTurnLater(turnId, true)} disabled={busy} />
        </View>
      )}
    </View>
  );
}

function Btn({ t, label, onPress, primary, ghost, disabled, busy }: { t: Theme; label: string; onPress: () => void; primary?: boolean; ghost?: boolean; disabled?: boolean; busy?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.btn,
        primary ? { backgroundColor: t.accent, borderColor: t.accent } : ghost ? { borderColor: 'transparent' } : { borderColor: t.border, backgroundColor: t.card },
        { opacity: disabled && !busy ? 0.45 : pressed ? 0.75 : 1 },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={t.accentText} />
      ) : (
        <Text style={{ color: primary ? t.accentText : ghost ? t.subtext : t.text, fontSize: 13, fontWeight: '800' }}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 4, maxWidth: '100%' },
  mrow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 10, minHeight: 44 },
  tag: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, maxWidth: 72 },
  trow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 9 },
  done: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 32, alignItems: 'center', justifyContent: 'center', marginTop: -3 },
  cbx: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  btns: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  btn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, minHeight: 36, minWidth: 64, alignItems: 'center', justifyContent: 'center' },
  quiet: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
});
