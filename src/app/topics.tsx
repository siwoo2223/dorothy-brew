import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, BackHandler, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Body, Button, Input } from '../components/ui';
import { setChatScope } from '../lib/chatScope';
import { openTurn } from '../lib/citeLink';
import { cachedDevRequests } from '../lib/devRequest';
import { handOffToChat } from '../lib/draftHandoff';
import { dayLabel, whenLabel } from '../lib/recall';
import { newId, useStore } from '../lib/store';
import { useTheme, type Theme } from '../lib/theme';
import { archiveTurns, topicStore } from '../lib/topicStore';
import {
  addFolder,
  deleteFolder,
  devRefs,
  editFolder,
  emptyTopicData,
  exchangeLine,
  exchangesOf,
  fileExchanges,
  findFolder,
  folderContextParts,
  folderCounts,
  folderList,
  folderRows,
  folderScopeLabel,
  joinTurns,
  moveExchange,
  relatedItems,
  restoreBuiltins,
  turnBody,
  type DevRow,
  type Filed,
  type TopicData,
  type TopicFolder,
  type TopicResult,
} from '../lib/topics';
import type { ChatTurn } from '../lib/types';

const SAVE_FAILED = '저장하지 못했어요. 잠시 후 다시 해 주세요.';
const SHOW = 5;
type Editor = { id: string | null; name: string; keywords: string; error: string };

/**
 * 주제별 대화(/topics, #236): 도로시와 나눈 대화를 주제 폴더로 나눠 본다. 폴더에 넣는 건 낱말 규칙(AI를 부르지 않아 비용이 없고,
 * 폰 밖으로 아무것도 나가지 않는다). 폴더를 열면 그 주제의 대화와, 같은 낱말에 걸리는 열린 할 일·회신 대기·개발 요청 번호가 함께 보인다.
 * 사장님은 폴더를 만들고·이름과 낱말을 고치고·지우고, 대화를 다른 폴더로 옮길 수 있다(직접 옮긴 것이 규칙보다 먼저).
 * 폴더를 지워도 대화는 지워지지 않는다. 대화 화면은 그대로 한 줄기다 — 여기는 정리해서 보는 두 번째 화면.
 */
export default function TopicsScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ folder?: string }>();
  const { state, getState } = useStore();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<TopicData>(emptyTopicData);
  const [note, setNote] = useState('');
  const [devRows, setDevRows] = useState<DevRow[]>([]);
  const [devAt, setDevAt] = useState('');
  // 마지막으로 나눈 대화의 모습(보관함 열쇠·개수·끝 턴). 같으면 다시 합치지도 나누지도 않는다.
  const seen = useRef('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [detail, setDetail] = useState<string | null>(null);

  // 화면에 들어올 때 한 번만 읽는다(대화가 바뀔 때마다 다시 나누지 않게, 그때의 대화를 그대로 들고 있는다).
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const chat = getState().chat ?? [];
      // 팀별 대화방의 말도 같이 나눈다(목록 줄에 [○○ 방]으로 보인다).
      const roomTurns = Object.values(getState().rooms?.turns ?? {}).flat();
      const end = chat[chat.length - 1];
      archiveTurns(chat[0]?.id ?? 'none')
        .then((old) => {
          if (!live) return;
          const sig = `${chat[0]?.id ?? 'none'}|${old.length}|${chat.length}|${end?.id ?? ''}|${end?.updatedAt ?? ''}|${end?.text.length ?? 0}|${roomTurns.length}|${roomTurns.reduce((m, x) => (x.createdAt > m ? x.createdAt : m), '')}`;
          if (sig !== seen.current) {
            seen.current = sig;
            setTurns(joinTurns(old, chat, roomTurns));
          }
          setReady(true);
        })
        .catch(() => {});
      topicStore
        .read()
        .then((r) => {
          if (!live) return;
          setData(r.data);
          setNote(
            r.broken
              ? '저장해 둔 폴더 설정을 읽지 못해서 기본 폴더로 보여 드려요. 원본은 지우지 않고 따로 둬요.'
              : r.partial
                ? '저장해 둔 폴더 설정 중 일부를 읽지 못했어요. 읽은 것만 보여 드리고, 원본은 지우지 않고 따로 둬요.'
                : '',
          );
        })
        .catch(() => live && setNote('폴더 설정을 못 불러왔어요. 기본 폴더로 보여 드려요.'));
      cachedDevRequests()
        .then((c) => {
          if (!live) return;
          setDevRows(c?.rows ?? []);
          setDevAt(typeof c?.at === 'string' ? c.at : '');
        })
        .catch(() => {});
      return () => {
        live = false;
      };
    }, [getState]),
  );

  const folders = useMemo(() => folderList(data), [data]);
  const filed = useMemo(() => fileExchanges(exchangesOf(turns), data), [turns, data]);
  const counts = useMemo(() => folderCounts(filed), [filed]);
  const open = findFolder(folders, params.folder);
  const openId = open ? open.id : null;
  const rows = useMemo(() => (openId ? folderRows(filed, openId) : []), [filed, openId]);
  const related = useMemo(() => (openId ? relatedItems(openId, data, { tasks: state.tasks ?? [], followups: state.followups ?? [] }) : null), [openId, data, state.tasks, state.followups]);
  const devs = useMemo(() => (openId ? devRefs(rows, openId, devRows) : []), [rows, openId, devRows]);
  const shown = detail ? (filed.find((f) => f.ex.id === detail) ?? null) : null;

  useLayoutEffect(() => {
    navigation.setOptions({ title: open ? open.name : '주제별 대화' });
  }, [navigation, open]);

  const toList = () => router.setParams({ folder: '' });
  // 폴더를 연 채로 뒤로 가기를 누르면 폴더 목록으로(목록에서는 평소처럼).
  useFocusEffect(
    useCallback(() => {
      if (!openId) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        router.setParams({ folder: '' });
        return true;
      });
      return () => sub.remove();
    }, [openId]),
  );

  const apply = async (fn: (cur: TopicData) => TopicResult): Promise<TopicResult> => {
    try {
      const r = await topicStore.update(fn);
      if (r.ok) setData(r.data);
      return r;
    } catch {
      return { ok: false, error: SAVE_FAILED };
    }
  };

  const saveEditor = async () => {
    if (!editor) return;
    const id = editor.id;
    const newFolderId = `f-${newId()}`;
    const r = await apply((cur) => (id ? editFolder(cur, id, editor) : addFolder(cur, { id: newFolderId, name: editor.name, keywords: editor.keywords })));
    if (!r.ok) {
      setEditor({ ...editor, error: r.error });
      return;
    }
    setEditor(null);
  };

  const remove = (f: TopicFolder) => {
    const n = counts[f.id]?.count ?? 0;
    Alert.alert(`'${f.name}' 폴더를 지울까요?`, `폴더만 지워요. 안에 있던 대화 ${n}개는 지워지지 않고, 다른 폴더(안 맞으면 기타)에 다시 보여요.${f.builtin ? ' 기본 폴더는 나중에 되살릴 수 있고, 이 폴더로 직접 옮겨 둔 대화도 그때 돌아와요.' : ' 이 폴더로 직접 옮겨 둔 기록은 함께 지워져서, 그 대화들은 다시 자동으로 나뉘어요.'}`, [
      { text: '취소', style: 'cancel' },
      {
        text: '폴더 지우기',
        style: 'destructive',
        onPress: () => {
          apply((cur) => deleteFolder(cur, f.id))
            .then((r) => {
              if (r.ok) toList();
              else Alert.alert('지우지 못했어요', r.error);
            })
            .catch(() => {});
        },
      },
    ]);
  };

  const move = (exId: string, folderId: string | null) => {
    apply((cur) => moveExchange(cur, exId, folderId))
      .then((r) => {
        if (!r.ok) Alert.alert('옮기지 못했어요', r.error);
      })
      .catch(() => {});
  };

  const ask = (f: TopicFolder) => {
    const ctx = folderContextParts(f.name, rows, (iso) => whenLabel(iso));
    setChatScope({ label: folderScopeLabel(f.name, rows.length, ctx.included), context: ctx.text, outside: true });
    handOffToChat({ focus: true }); // 입력칸에 키보드만 — 무엇을 물을지는 사장님이 직접
    router.navigate('/chat');
  };

  const overlays = (
    <>
      <EditorSheet t={t} editor={editor} onChange={setEditor} onSave={saveEditor} />
      <ExchangeSheet
        t={t}
        item={shown}
        folders={folders}
        isLive={!!shown && (!!shown.ex.turns[0]?.room || (state.chat ?? []).some((x) => x.id === shown.ex.id))}
        onClose={() => setDetail(null)}
        onMove={move}
        onOpenChat={(id) => {
          setDetail(null);
          // 팀 대화방의 말이면 그 방으로.
          const room = shown?.ex.turns[0]?.room;
          if (room) router.navigate({ pathname: '/room', params: { id: room } });
          else openTurn(id, getState().chat ?? [], () => router.navigate('/chat'));
        }}
      />
    </>
  );

  if (!open) {
    return (
      <>
        <ScrollView contentContainerStyle={styles.container}>
          <Body muted>도로시와 나눈 대화를 주제별로 나눠 봐요. 낱말로 자동으로 나누는 거라(AI 비용 없음) 틀릴 수 있어요 — 대화를 눌러 다른 폴더로 옮기면 그대로 기억해요.</Body>
          {!!note && <Text style={{ color: t.danger, fontSize: 13 }}>{note}</Text>}
          {!ready && <Body muted>지난 대화를 불러오는 중…</Body>}
          {folders.map((f) => {
            const c = counts[f.id];
            return (
              <Pressable
                key={f.id}
                onPress={() => router.setParams({ folder: f.id })}
                accessibilityRole="button"
                accessibilityLabel={`${f.name} 폴더, 대화 ${c?.count ?? 0}개`}
                style={({ pressed }) => [styles.folder, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }} numberOfLines={1}>
                    {f.name}
                  </Text>
                  <Text style={{ color: t.subtext, fontSize: 12.5 }} numberOfLines={1}>
                    {f.keywords.length ? `낱말: ${f.keywords.join(', ')}` : f.hint}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ color: t.text, fontSize: 15, fontWeight: '800' }}>{c?.count ?? 0}</Text>
                  <Text style={{ color: t.subtext, fontSize: 11.5 }}>{c?.lastAt ? dayLabel(c.lastAt) : '아직 없음'}</Text>
                </View>
              </Pressable>
            );
          })}
          <Button label="＋ 새 폴더 만들기" variant="ghost" onPress={() => setEditor({ id: null, name: '', keywords: '', error: '' })} />
          {data.hidden.length > 0 && (
            <Pressable
              onPress={() => {
                apply((cur) => ({ ok: true, data: restoreBuiltins(cur) })).catch(() => {});
              }}
              hitSlop={8}
              accessibilityRole="button"
              style={{ alignSelf: 'center', paddingVertical: 8 }}
            >
              <Text style={{ color: t.subtext, fontSize: 13 }}>지운 기본 폴더 {data.hidden.length}개 되살리기</Text>
            </Pressable>
          )}
        </ScrollView>
        {overlays}
      </>
    );
  }

  const first = rows.length ? rows[rows.length - 1].ex.at : '';
  const last = rows.length ? rows[0].ex.lastAt : '';
  const head = (
    <View style={{ gap: 10, paddingBottom: 4 }}>
      <Pressable onPress={toList} hitSlop={8} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
        <Text style={{ color: t.accent, fontSize: 14, fontWeight: '800' }}>‹ 폴더 목록</Text>
      </Pressable>
      <Text style={{ color: t.subtext, fontSize: 13 }}>
        대화 {rows.length}개{first && last ? ` · ${dayLabel(first)} ~ ${dayLabel(last)}` : ''}
        {open.keywords.length ? ` · 낱말: ${open.keywords.join(', ')}` : ''}
      </Text>
      {!!note && <Text style={{ color: t.danger, fontSize: 13 }}>{note}</Text>}
      <View style={styles.actions}>
        <Chip t={t} label="이름·낱말 고치기" onPress={() => setEditor({ id: open.id, name: open.name, keywords: open.keywords.join(', '), error: '' })} />
        {!open.fixed && <Chip t={t} label="폴더 지우기" onPress={() => remove(open)} />}
        {rows.length > 0 && <Chip t={t} label="이 폴더 기준으로 도로시에게 묻기" onPress={() => ask(open)} />}
      </View>

      {!!related && related.tasks.length > 0 && (
        <Section t={t} title={`열린 할 일 ${related.tasks.length}개`} sub="낱말로 찾은 것" onPress={() => router.navigate('/tasks')}>
          {related.tasks.slice(0, SHOW).map((x) => (
            <Line key={x.id} t={t} text={x.title} right={x.dueAt ? dayLabel(x.dueAt) : ''} />
          ))}
          {related.tasks.length > SHOW && <Line t={t} text={`외 ${related.tasks.length - SHOW}개 — 할 일에서 보기`} muted />}
        </Section>
      )}
      {!!related && related.followups.length > 0 && (
        <Section t={t} title={`회신 대기 ${related.followups.length}개`} sub={open.id === 'reply' ? '열린 것 전부' : '낱말로 찾은 것'} onPress={() => router.navigate('/tasks')}>
          {related.followups.slice(0, SHOW).map((x) => (
            <Line key={x.id} t={t} text={`${x.kind === 'awaiting' ? '받을 것' : '답할 것'} · ${x.text}`} right={x.dueAt ? dayLabel(x.dueAt) : ''} />
          ))}
          {related.followups.length > SHOW && <Line t={t} text={`외 ${related.followups.length - SHOW}개 — 할 일에서 보기`} muted />}
        </Section>
      )}
      {(devs.length > 0 || open.id === 'dev') && (
        <Section t={t} title={`개발 요청 ${devs.length}개`} sub={devAt ? `${dayLabel(devAt)}에 받아 둔 상태` : '아직 받아 둔 목록이 없어요'} onPress={() => router.navigate('/feedback')}>
          {devs.slice(0, SHOW * 2).map((d) => (
            <Line key={d.number} t={t} text={`#${d.number}${d.title ? ` ${d.title}` : ''}`} right={d.label} muted={!d.known} />
          ))}
          {devs.length > SHOW * 2 && <Line t={t} text={`외 ${devs.length - SHOW * 2}개 — 개발 요청에서 보기`} muted />}
          <Line t={t} text="여기를 눌러 개발 요청 화면을 열면 최신 상태를 받아 와요." muted />
        </Section>
      )}
      <Text style={{ color: t.subtext, fontSize: 12.5, fontWeight: '800', marginTop: 4 }}>대화 (최근 것부터 · 누르면 전체 보기·옮기기)</Text>
    </View>
  );

  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.ex.id}
        contentContainerStyle={styles.container}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        ListHeaderComponent={head}
        ListEmptyComponent={<Body muted>{ready ? '이 폴더에는 아직 대화가 없어요. 다른 폴더의 대화를 눌러 여기로 옮길 수 있어요.' : '지난 대화를 불러오는 중…'}</Body>}
        renderItem={({ item }) => <ExchangeRow t={t} item={item} onPress={() => setDetail(item.ex.id)} />}
      />
      {overlays}
    </>
  );
}

function ExchangeRow({ t, item, onPress }: { t: Theme; item: Filed; onPress: () => void }) {
  const ex = item.ex;
  const reply = ex.kind === 'ask' && ex.turns.length > 1 ? exchangeLine({ ...ex, turns: ex.turns.slice(1) }, 70) : '';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.row, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}>
      <Text style={{ color: t.subtext, fontSize: 11.5 }}>
        {whenLabel(ex.at)}
        {item.why === 'manual' ? ' · 직접 옮김' : ''}
      </Text>
      <Text style={{ color: t.text, fontSize: 14.5, lineHeight: 20 }} numberOfLines={2}>
        {ex.kind === 'ask' ? '' : '도로시: '}
        {exchangeLine(ex)}
      </Text>
      {!!reply && (
        <Text style={{ color: t.subtext, fontSize: 12.5 }} numberOfLines={1}>
          도로시: {reply}
        </Text>
      )}
    </Pressable>
  );
}

function Chip({ t, label, onPress, on }: { t: Theme; label: string; onPress: () => void; on?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on }}
      style={({ pressed }) => [styles.chip, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accentSoft : t.card, opacity: pressed ? 0.75 : 1 }]}
    >
      <Text style={{ color: on ? t.accent : t.text, fontSize: 13, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

function Section({ t, title, sub, onPress, children }: { t: Theme; title: string; sub: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={[styles.section, { backgroundColor: t.card, borderColor: t.border }]}>
      <Text style={{ color: t.text, fontSize: 13.5, fontWeight: '800' }}>
        {title} <Text style={{ color: t.subtext, fontSize: 11.5, fontWeight: '400' }}>· {sub}</Text>
      </Text>
      {children}
    </Pressable>
  );
}

function Line({ t, text, right, muted }: { t: Theme; text: string; right?: string; muted?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Text style={{ flex: 1, color: muted ? t.subtext : t.text, fontSize: 13.5 }} numberOfLines={1}>
        {text}
      </Text>
      {!!right && <Text style={{ color: t.subtext, fontSize: 12 }}>{right}</Text>}
    </View>
  );
}

/** 새 폴더 · 이름과 낱말 고치기. */
function EditorSheet({ t, editor, onChange, onSave }: { t: Theme; editor: Editor | null; onChange: (e: Editor | null) => void; onSave: () => void }) {
  const insets = useSafeAreaInsets();
  const close = () => onChange(null);
  return (
    <Modal visible={!!editor} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <View style={[styles.dim, { paddingTop: insets.top + 56 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="닫기" />
        {!!editor && (
          <View style={[styles.sheet, { backgroundColor: t.card, borderColor: t.border }]}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }}>{editor.id ? '폴더 고치기' : '새 폴더'}</Text>
            <Input value={editor.name} onChangeText={(name) => onChange({ ...editor, name, error: '' })} placeholder="폴더 이름 (예: 세부 창고)" maxLength={16} accessibilityLabel="폴더 이름" />
            <Input
              value={editor.keywords}
              onChangeText={(keywords) => onChange({ ...editor, keywords, error: '' })}
              placeholder="이 낱말이 나오면 여기로 (쉼표로 나눠서)"
              multiline
              accessibilityLabel="폴더 낱말"
            />
            <Text style={{ color: t.subtext, fontSize: 12.5 }}>사장님 말에 이 낱말이 들어 있으면 이 폴더에 넣어요. 비워 두면 직접 옮긴 대화만 들어와요.</Text>
            {!!editor.error && <Text style={{ color: t.danger, fontSize: 13 }}>{editor.error}</Text>}
            <Button label="저장" onPress={onSave} />
            <Button label="취소" variant="ghost" onPress={close} />
          </View>
        )}
      </View>
    </Modal>
  );
}

/** 대화 한 묶음 전체(보관함으로 간 옛 대화도 여기서 그대로 읽는다) + 폴더 옮기기. */
function ExchangeSheet({
  t,
  item,
  folders,
  isLive,
  onClose,
  onMove,
  onOpenChat,
}: {
  t: Theme;
  item: Filed | null;
  folders: TopicFolder[];
  isLive: boolean;
  onClose: () => void;
  onMove: (exId: string, folderId: string | null) => void;
  onOpenChat: (turnId: string) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!item} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={[styles.dim, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 16 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="닫기" />
        {!!item && (
          <View style={[styles.sheet, { backgroundColor: t.card, borderColor: t.border, flexShrink: 1 }]}>
            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 10 }}>
              {item.ex.turns.map((x) => (
                <View key={x.id} style={{ gap: 2 }}>
                  <Text style={{ color: t.subtext, fontSize: 11.5, fontWeight: '700' }}>
                    {x.role === 'user' ? '사장님' : '도로시'} · {whenLabel(x.createdAt)}
                  </Text>
                  <Text selectable style={{ color: t.text, fontSize: 14.5, lineHeight: 21 }}>
                    {turnBody(x)}
                  </Text>
                </View>
              ))}
              <Text style={{ color: t.subtext, fontSize: 12.5, fontWeight: '800', marginTop: 6 }}>폴더 옮기기</Text>
              <View style={styles.actions}>
                {folders.map((f) => (
                  <Chip key={f.id} t={t} label={f.name} on={f.id === item.folder} onPress={() => f.id !== item.folder && onMove(item.ex.id, f.id)} />
                ))}
              </View>
              {item.why === 'manual' && (
                <Pressable onPress={() => onMove(item.ex.id, null)} hitSlop={8} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
                  <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>직접 옮긴 것 풀기(다시 자동으로)</Text>
                </Pressable>
              )}
            </ScrollView>
            {isLive ? <Button label="대화 화면에서 보기" variant="ghost" onPress={() => onOpenChat(item.ex.id)} /> : <Text style={{ color: t.subtext, fontSize: 12 }}>오래된 대화라 휴대폰 보관함에서 읽어 온 거예요.</Text>}
            <Button label="닫기" onPress={onClose} />
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8, paddingBottom: 48 },
  folder: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, minHeight: 56 },
  row: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7, minHeight: 34, justifyContent: 'center' },
  section: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 16, justifyContent: 'flex-start' },
  sheet: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 16, gap: 10 },
});
