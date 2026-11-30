import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ChatKeyboardFrame } from '../components/ChatKeyboardFrame';

import { Body, Button, Card, Input, Title } from '../components/ui';
import { openTurn } from '../lib/citeLink';
import { dayLabel, memorySourceLabel, memoryTurnRef, searchMemories } from '../lib/recall';
import { useStore } from '../lib/store';
import { useTheme, type Theme } from '../lib/theme';
import type { Memory } from '../lib/types';

/**
 * 기억 화면: 도로시가 아는 사장님에 대한 사실. 찾기 · 눌러서 고치기 · 출처(언제 어느 대화에서) · ×로 지우기(되돌리기),
 * 도로시가 스스로 알아낸 '확인할 기억'(맞으면 저장, 아니면 ×), 긴 대화를 접어 둔 요약 고치기.
 */
export default function MemoryScreen() {
  const t = useTheme();
  const router = useRouter();
  const { state, actions } = useStore();
  const params = useLocalSearchParams<{ id?: string }>();
  const [category, setCategory] = useState('');
  const [content, setContent] = useState('');
  const [query, setQuery] = useState('');
  // ×로 지운 바로 뒤 잠깐 '되돌리기'(원래 자리로).
  const [snack, setSnack] = useState<{ memory: Memory; index: number } | null>(null);
  const snackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (snackTimer.current) clearTimeout(snackTimer.current);
  }, []);

  const memories = useMemo(() => state.memories ?? [], [state.memories]);
  const queue = state.memoryQueue ?? [];

  const add = () => {
    if (!content.trim()) return;
    actions.addMemory(category.trim() || '기타', content.trim(), { kind: 'said', ref: 'manual', at: new Date().toISOString() });
    setContent('');
    setCategory('');
  };

  const remove = (m: Memory) => {
    const index = (actions.getMemories() ?? []).findIndex((x) => x.id === m.id);
    if (!actions.deleteMemory(m.id)) return;
    setSnack({ memory: m, index });
    if (snackTimer.current) clearTimeout(snackTimer.current);
    snackTimer.current = setTimeout(() => setSnack(null), 6000);
  };
  const undoRemove = () => {
    if (!snack) return;
    actions.restoreMemory(snack.memory, snack.index);
    setSnack(null);
  };
  const showSource = (m: Memory) => {
    const ref = memoryTurnRef(m);
    if (ref) openTurn(ref, state.chat, () => router.navigate('/chat'));
  };

  const shown = useMemo(() => (query.trim() ? searchMemories(memories, query) : memories), [memories, query]);
  const groups = useMemo(() => {
    const g = new Map<string, Memory[]>();
    for (const m of shown) g.set(m.category || '기타', [...(g.get(m.category || '기타') ?? []), m]);
    return [...g.entries()];
  }, [shown]);

  // '보기'로 열었을 때(대화의 '기억했어요 · 보기'): 그 기억을 맨 위에 보여 준다.
  const focusId = typeof params.id === 'string' ? params.id : '';
  const focused = focusId ? memories.find((m) => m.id === focusId) : undefined;
  const focusedInQueue = focusId && !focused ? queue.some((m) => m.id === focusId) : false;

  return (
    <View style={{ flex: 1 }}>
      {/* 아래쪽 기억을 고칠 때 자판이 입력칸을 가리지 않게 키보드만큼 아래를 비운다(안드로이드는 고르는 칸으로 스크롤해 줌). */}
      <ChatKeyboardFrame>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Body muted>도로시가 알고 있는 사장님에 대한 사실이에요. 글을 누르면 고칠 수 있고, ×로 지워요. 모두 이 휴대폰에만 저장돼요.</Body>

        {focused && (
          <Card style={{ borderColor: t.accent, borderWidth: 1 }}>
            <View style={styles.headRow}>
              <Title>방금 바뀐 기억</Title>
              <View style={{ flex: 1 }} />
              <Pressable onPress={() => router.navigate('/chat')} hitSlop={8} accessibilityRole="button">
                <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>‹ 대화로</Text>
              </Pressable>
              <Pressable onPress={() => router.setParams({ id: undefined })} hitSlop={8} accessibilityRole="button" accessibilityLabel="닫기">
                <Text style={{ color: t.subtext, fontSize: 18, paddingHorizontal: 4 }}>×</Text>
              </Pressable>
            </View>
            <MemoryRow t={t} m={focused} first onSave={(patch) => actions.updateMemory(focused.id, patch)} onDelete={() => remove(focused)} onSource={() => showSource(focused)} />
          </Card>
        )}

        {queue.length > 0 && (
          <Card style={focusedInQueue ? { borderColor: t.accent, borderWidth: 1 } : undefined}>
            <Title>🧐 확인할 기억 {queue.length}</Title>
            <Body muted>도로시가 메시지·통화·읽은 글에서 알아낸 거예요. 맞으면 저장, 아니면 ×. 저장한 것만 기억해요.</Body>
            {[...queue].reverse().map((q, i) => (
              <QueueRow
                key={q.id}
                t={t}
                m={q}
                first={i === 0}
                onApprove={(patch) => actions.approveQueuedMemory(q.id, patch)}
                onDismiss={() => actions.dismissQueuedMemory(q.id)}
              />
            ))}
            {queue.length >= 2 && (
              <Pressable
                onPress={() => [...queue].forEach((q) => actions.approveQueuedMemory(q.id))}
                hitSlop={6}
                accessibilityRole="button"
                style={({ pressed }) => ({ alignSelf: 'flex-start', opacity: pressed ? 0.6 : 1, paddingVertical: 4 })}
              >
                <Text style={{ color: t.subtext, fontSize: 13, textDecorationLine: 'underline' }}>모두 맞아요 · {queue.length}개 저장</Text>
              </Pressable>
            )}
          </Card>
        )}

        {memories.length > 0 && <Input value={query} onChangeText={setQuery} placeholder="🔎 기억 찾기 (예: 가나푸드, FROZEN, 가족)" returnKeyType="search" />}

        {!query.trim() && (
          <Card>
            <Title>➕ 기억 추가</Title>
            <Input value={category} onChangeText={setCategory} placeholder="분류 (예: 가족, 건강, 취향)" />
            <Input value={content} onChangeText={setContent} placeholder="기억할 내용 (예: 커피는 디카페인만 마심)" multiline />
            <Button label="기억하기" onPress={add} disabled={!content.trim()} />
          </Card>
        )}

        {!query.trim() && <SummaryCard t={t} text={state.chatSummary ?? ''} onSave={actions.setChatSummaryText} />}

        {memories.length > 0 && (
          <Text style={{ color: t.subtext, fontSize: 13, fontWeight: '700', paddingHorizontal: 4 }}>
            {query.trim() ? `"${query.trim()}" ${shown.length}개 찾음` : `기억 ${memories.length}개 · ${groups.length}개 분류`}
          </Text>
        )}

        {memories.length === 0 && queue.length === 0 && (
          <Card>
            <Body muted>아직 쌓인 기억이 없어요. 도로시에게 사장님에 대해 이야기해 보세요. 설정의 ‘🧠 나 자동 파악’을 켜두면 스스로 알아낸 것을 여기 ‘확인할 기억’으로 물어봐요.</Body>
          </Card>
        )}

        {groups.map(([cat, items]) => (
          <Card key={cat}>
            <View style={styles.headRow}>
              <View style={[styles.dot, { backgroundColor: t.accent }]} />
              <Title>{cat}</Title>
              <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>{items.length}</Text>
            </View>
            {items.map((m, i) => (
              <MemoryRow key={m.id} t={t} m={m} first={i === 0} onSave={(patch) => actions.updateMemory(m.id, patch)} onDelete={() => remove(m)} onSource={() => showSource(m)} />
            ))}
          </Card>
        ))}
      </ScrollView>
      </ChatKeyboardFrame>

      {snack && (
        <View style={[styles.snack, { backgroundColor: t.text }]}>
          <Text style={{ color: t.bg, fontSize: 14, flexShrink: 1 }} numberOfLines={1}>
            지웠어요 · {snack.memory.content}
          </Text>
          <Pressable onPress={undoRemove} hitSlop={10} accessibilityRole="button">
            <Text style={{ color: t.bg, fontSize: 14, fontWeight: '800', textDecorationLine: 'underline' }}>되돌리기</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** 기억 한 줄: 글(누르면 고치기) · 출처 줄(대화면 누르면 그 대화로) · ×. */
function MemoryRow({ t, m, first, onSave, onDelete, onSource }: { t: Theme; m: Memory; first: boolean; onSave: (p: { category: string; content: string }) => void; onDelete: () => void; onSource: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.content);
  const [cat, setCat] = useState(m.category);
  const ref = memoryTurnRef(m);
  const start = () => {
    setText(m.content);
    setCat(m.category);
    setEditing(true);
  };
  const save = () => {
    const c = text.trim();
    if (!c) return;
    onSave({ content: c, category: cat.trim() || m.category || '기타' });
    setEditing(false);
  };
  return (
    <View style={[!first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border, paddingTop: 10, marginTop: 2 }, { gap: 6 }]}>
      {editing ? (
        <>
          <Input value={text} onChangeText={setText} multiline autoFocus placeholder="기억할 내용" />
          <Input value={cat} onChangeText={setCat} placeholder="분류" />
          <View style={styles.btnRow}>
            <Pill t={t} label="저장" strong onPress={save} disabled={!text.trim()} />
            <Pill t={t} label="취소" onPress={() => setEditing(false)} />
          </View>
        </>
      ) : (
        <View style={styles.row}>
          <Pressable onPress={start} style={{ flex: 1 }} accessibilityRole="button" accessibilityHint="눌러서 고치기">
            <Text style={{ color: t.text, fontSize: 15, lineHeight: 22 }}>{m.content}</Text>
          </Pressable>
          <Pressable onPress={onDelete} hitSlop={10} accessibilityRole="button" accessibilityLabel="기억 지우기">
            <Text style={{ color: t.subtext, fontSize: 20 }}>×</Text>
          </Pressable>
        </View>
      )}
      {!editing && (
        <Pressable onPress={onSource} disabled={!ref} hitSlop={4} style={{ alignSelf: 'flex-start' }}>
          <Text style={{ color: ref ? t.accent : t.subtext, fontSize: 12 }}>
            {memorySourceLabel(m)}
            {ref ? ' ›' : ''}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** 확인할 기억 한 줄: [저장] [고치기] [×]. */
function QueueRow({ t, m, first, onApprove, onDismiss }: { t: Theme; m: Memory; first: boolean; onApprove: (p?: { category: string; content: string }) => void; onDismiss: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.content);
  const day = dayLabel(m.source?.at || m.createdAt);
  return (
    <View style={[!first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border, paddingTop: 10 }, { gap: 6 }]}>
      {editing ? (
        <Input value={text} onChangeText={setText} multiline autoFocus />
      ) : (
        <Text style={{ color: t.text, fontSize: 15, lineHeight: 22 }}>{m.content}</Text>
      )}
      <Text style={{ color: t.subtext, fontSize: 12 }}>{[m.category, day].filter(Boolean).join(' · ')}</Text>
      <View style={styles.btnRow}>
        {editing ? (
          <>
            <Pill t={t} label="이대로 저장" strong onPress={() => onApprove({ category: m.category, content: text.trim() })} disabled={!text.trim()} />
            <Pill t={t} label="취소" onPress={() => setEditing(false)} />
          </>
        ) : (
          <>
            <Pill t={t} label="맞아요" strong onPress={() => onApprove()} />
            <Pill t={t} label="고치기" onPress={() => setEditing(true)} />
            <Pill t={t} label="아니에요" onPress={onDismiss} />
          </>
        )}
      </View>
    </View>
  );
}

/** 긴 대화를 접어 둔 요약: 보기 · 고치기. 비어 있으면 안 보인다. */
function SummaryCard({ t, text, onSave }: { t: Theme; text: string; onSave: (s: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  if (!text.trim() && !editing) return null;
  return (
    <Card>
      <View style={styles.headRow}>
        <Title>🗂️ 긴 대화 요약</Title>
        <View style={{ flex: 1 }} />
        {!editing && (
          <Pressable
            onPress={() => {
              setDraft(text);
              setEditing(true);
            }}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>고치기</Text>
          </Pressable>
        )}
      </View>
      <Body muted>대화가 길어지면 도로시가 앞부분을 이렇게 접어서 기억해요. 틀린 곳은 고쳐 주세요.</Body>
      {editing ? (
        <>
          <Input value={draft} onChangeText={setDraft} multiline autoFocus style={{ minHeight: 140, textAlignVertical: 'top' }} />
          <View style={styles.btnRow}>
            <Pill
              t={t}
              label="저장"
              strong
              onPress={() => {
                onSave(draft);
                setEditing(false);
              }}
            />
            <Pill t={t} label="취소" onPress={() => setEditing(false)} />
          </View>
        </>
      ) : (
        <Text style={{ color: t.text, fontSize: 14, lineHeight: 21 }}>{text}</Text>
      )}
    </Card>
  );
}

function Pill({ t, label, onPress, strong, disabled }: { t: Theme; label: string; onPress: () => void; strong?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.pill,
        { borderColor: strong ? t.accent : t.border, backgroundColor: strong ? t.accent : 'transparent', opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
      ]}
    >
      <Text style={{ color: strong ? t.accentText : t.text, fontSize: 13, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 80 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
  snack: { position: 'absolute', left: 16, right: 16, bottom: 16, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
});
