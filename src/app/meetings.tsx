import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { ChoiceSheet } from '../components/ChoiceSheet';
import { Markdown } from '../components/Markdown';
import { setChatScope } from '../lib/chatScope';
import { handOffToChat } from '../lib/draftHandoff';
import { formatManila } from '../lib/manilaTime';
import { plainText } from '../lib/markdown';
import { processMeeting } from '../lib/meetingAi';
import {
  audioExists,
  deleteMeeting,
  isProcessingNow,
  isRecordingActive,
  listMeetings,
  patchMeeting,
  readInterruptedRecording,
  subscribeMeetings,
  type Meeting,
} from '../lib/meetings';
import { buildMeetingContext, clock, durationLabel, meetingTitle, summaryHeadline } from '../lib/meetingText';
import { useStore } from '../lib/store';
import { useTheme, type Theme } from '../lib/theme';

/**
 * 회의 기록: 목록(맨 위 '새 회의 녹음') → 누르면 상세(요약 위, 받아쓰기 아래 — 길게 눌러 골라 복사).
 * 상세에서 공유·복사, '도로시에게 묻기'(이 회의를 숨은 자료로 붙여 대화를 연다 — 보내기는 사장님이 직접),
 * 제목 바꾸기·다시 정리·지우기. ?id=<회의> 로 열면 바로 상세(정리 끝 알림이 이렇게 연다).
 */

/** 기록이 바뀔 때마다(정리 단계·제목·새 회의) 다시 읽는다. */
function useMeetingList(): Meeting[] | null {
  const [list, setList] = useState<Meeting[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      listMeetings().then((l) => {
        if (alive) setList(l);
      });
    };
    load();
    const off = subscribeMeetings(load);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return list;
}

const stalled = (m: Meeting) => m.status === 'processing' && !isProcessingNow(m.id);

function statusText(m: Meeting): { text: string; tone: 'busy' | 'warn' | 'ok' } {
  if (m.status === 'processing' && !stalled(m)) return { text: `정리 중 · ${m.stage ?? '준비 중'}…`, tone: 'busy' };
  if (stalled(m)) return { text: '정리가 중간에 멈췄어요 — [다시 정리]를 눌러 주세요', tone: 'warn' };
  if (m.status === 'failed') return { text: `정리하지 못했어요 — ${m.error ?? '이유를 모르겠어요'}`, tone: 'warn' };
  return { text: summaryHeadline(m.summary) || '요약 없음', tone: 'ok' };
}

export default function MeetingsScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const list = useMeetingList();
  if (id) return <MeetingDetail id={id} list={list} />;
  return <MeetingList list={list} />;
}

function MeetingList({ list }: { list: Meeting[] | null }) {
  const t = useTheme();
  const [interrupted, setInterrupted] = useState(false);
  const [recording, setRecording] = useState(isRecordingActive());
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setRecording(isRecordingActive());
      readInterruptedRecording().then((r) => {
        if (alive) setInterrupted(!!r);
      });
      return () => {
        alive = false;
      };
    }, []),
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={styles.page}>
      <Pressable
        onPress={() => router.navigate('/meeting')}
        accessibilityRole="button"
        style={({ pressed }) => [styles.newBtn, { backgroundColor: recording ? t.danger : t.accent, opacity: pressed ? 0.88 : 1 }]}
      >
        <Text style={{ fontSize: 22 }}>🎙️</Text>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '800' }}>{recording ? '녹음 중 — 눌러서 돌아가기' : '새 회의 녹음'}</Text>
          {!recording && <Text style={{ color: t.accentText, opacity: 0.85, fontSize: 12 }}>받아쓰고 결정 사항·할 일까지 정리해요</Text>}
        </View>
      </Pressable>

      {interrupted && !recording && (
        <Pressable onPress={() => router.navigate('/meeting')} style={[styles.card, { backgroundColor: t.card, borderColor: t.warn }]}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>지난 녹음이 저장되지 않고 끝났어요</Text>
          <Text style={{ color: t.subtext, fontSize: 13 }}>눌러서 살리거나 버릴 수 있어요 ›</Text>
        </Pressable>
      )}

      {list === null ? (
        <ActivityIndicator color={t.accent} style={{ marginTop: 30 }} />
      ) : list.length === 0 ? (
        <View style={{ paddingVertical: 30, paddingHorizontal: 8, gap: 6 }}>
          <Text style={{ color: t.text, fontSize: 16, fontWeight: '700', textAlign: 'center' }}>아직 회의 기록이 없어요</Text>
          <Text style={{ color: t.subtext, fontSize: 14, lineHeight: 21, textAlign: 'center' }}>
            회의나 미팅 때 &apos;새 회의 녹음&apos;을 누르면 도로시가 받아쓰고 결정 사항·할 일을 정리해 드려요. 나중에 대화에서 &quot;어제 회의에서 뭐라고 했지?&quot;처럼 물어봐도 돼요.
          </Text>
        </View>
      ) : (
        list.map((m) => <MeetingRow key={m.id} m={m} t={t} />)
      )}
    </ScrollView>
  );
}

function MeetingRow({ m, t }: { m: Meeting; t: Theme }) {
  const s = statusText(m);
  return (
    <Pressable
      onPress={() => router.setParams({ id: m.id })}
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 }]}
    >
      <Text style={{ color: t.text, fontSize: 16, fontWeight: '700' }} numberOfLines={1}>{meetingTitle(m)}</Text>
      <Text style={{ color: t.subtext, fontSize: 12 }}>
        {formatManila(m.startedAt)} · {durationLabel(m.durationSec)}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {s.tone === 'busy' && <ActivityIndicator size="small" color={t.accent} />}
        <Text style={{ color: s.tone === 'warn' ? t.danger : s.tone === 'busy' ? t.accent : t.text, fontSize: 14, flex: 1 }} numberOfLines={2}>
          {s.text}
        </Text>
      </View>
      {!!m.todosFound && m.status === 'done' && <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }}>할 일 후보 {m.todosFound}개</Text>}
    </Pressable>
  );
}

/** 공유·복사용 글(마크다운 기호 빼고). */
function shareText(m: Meeting): string {
  const head = `${meetingTitle(m)}\n${formatManila(m.startedAt)} · ${durationLabel(m.durationSec)}`;
  const sum = m.summary?.trim() ? plainText(m.summary) : '';
  const tr = m.transcript?.trim() ? `[받아쓰기]\n${m.transcript.trim()}` : '';
  return [head, sum, tr].filter(Boolean).join('\n\n');
}

/** 긴 받아쓰기를 몇 덩어리로 나눠 그린다(한 덩어리가 너무 크면 안드로이드에서 느려진다). */
function chunks(text: string, size = 2500): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur.length + line.length > size && cur) {
      out.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + line;
  }
  if (cur) out.push(cur);
  return out;
}

function MeetingDetail({ id, list }: { id: string; list: Meeting[] | null }) {
  const t = useTheme();
  const { getState } = useStore();
  const m = list?.find((x) => x.id === id) ?? null;
  const [hasAudio, setHasAudio] = useState(false);
  const [more, setMore] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    audioExists(m?.audioUri).then((ok) => {
      if (alive) setHasAudio(ok);
    });
    return () => {
      alive = false;
    };
  }, [m?.audioUri]);

  const back = useCallback(() => router.setParams({ id: undefined }), []);
  // 안드로이드 뒤로 가기: 상세 → 목록.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        back();
        return true;
      });
      return () => sub.remove();
    }, [back]),
  );

  const parts = useMemo(() => chunks(m?.transcript?.trim() ?? ''), [m?.transcript]);

  if (list === null) return <ActivityIndicator color={t.accent} style={{ marginTop: 40 }} />;
  if (!m) {
    return (
      <View style={[styles.page, { flex: 1, backgroundColor: t.bg, alignItems: 'center', gap: 10, paddingTop: 40 }]}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '700' }}>이 회의 기록을 찾을 수 없어요</Text>
        <Pressable onPress={back} style={[styles.smallBtn, { backgroundColor: t.accentSoft }]}>
          <Text style={{ color: t.accent, fontWeight: '700' }}>회의 목록으로</Text>
        </Pressable>
      </View>
    );
  }

  const s = statusText(m);
  const busy = m.status === 'processing' && !stalled(m);
  const canRetry = !busy && hasAudio && (m.status !== 'done' || !!m.note);

  const retry = () => {
    if (!hasAudio) {
      Alert.alert('녹음 파일이 없어요', '이 폰에 녹음 파일이 없어 다시 정리할 수 없어요.');
      return;
    }
    void processMeeting(m.id, getState());
  };

  const ask = () => {
    setChatScope({ label: `🎙️ 회의 기준 · ${meetingTitle(m)}`, context: buildMeetingContext(m, formatManila(m.startedAt)), outside: true });
    handOffToChat({ focus: true }); // 입력칸에 키보드만 — 보내기는 사장님이 직접
    router.navigate('/chat');
  };

  const copy = async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      await Clipboard.setStringAsync(shareText(m));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      Share.share({ message: shareText(m) }).catch(() => {});
    }
  };

  const remove = () => {
    Alert.alert('이 회의 기록을 지울까요?', '요약·받아쓰기·녹음 파일이 모두 지워지고 되살릴 수 없어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '지우기',
        style: 'destructive',
        onPress: async () => {
          await deleteMeeting(m.id).catch(() => Alert.alert('지우지 못했어요', '잠시 뒤 다시 해 주세요.'));
          back();
        },
      },
    ]);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={styles.page}>
      <Pressable onPress={back} hitSlop={8} style={{ alignSelf: 'flex-start', paddingVertical: 2 }} accessibilityLabel="회의 목록으로">
        <Text style={{ color: t.accent, fontSize: 14, fontWeight: '700' }}>‹ 회의 목록</Text>
      </Pressable>

      <View style={{ gap: 4 }}>
        <Text selectable style={{ color: t.text, fontSize: 21, fontWeight: '800', letterSpacing: -0.3 }}>{meetingTitle(m)}</Text>
        <Text style={{ color: t.subtext, fontSize: 13 }}>
          {formatManila(m.startedAt)} · {durationLabel(m.durationSec)}
          {m.engine === 'company' ? ' · 회사 서버로 받아씀' : ''}
        </Text>
      </View>

      {s.tone !== 'ok' && (
        <View style={[styles.card, { backgroundColor: t.card, borderColor: s.tone === 'warn' ? t.danger : t.border, flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
          {busy && <ActivityIndicator color={t.accent} />}
          <Text style={{ color: s.tone === 'warn' ? t.danger : t.text, fontSize: 14, flex: 1, lineHeight: 20 }}>{s.text}</Text>
        </View>
      )}
      {(!!m.recNote || (!!m.note && m.status !== 'processing')) && (
        <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
          참고: {[m.recNote, m.status !== 'processing' ? m.note : ''].filter(Boolean).join(' · ')}
        </Text>
      )}
      {canRetry && (
        <Pressable onPress={retry} style={[styles.smallBtn, { backgroundColor: t.accentSoft, alignSelf: 'flex-start' }]}>
          <Text style={{ color: t.accent, fontWeight: '800' }}>🔁 다시 정리</Text>
        </Pressable>
      )}

      <View style={styles.actions}>
        <ActionBtn t={t} icon="💬" label="도로시에게 묻기" onPress={ask} disabled={!m.summary && !m.transcript} />
        <ActionBtn t={t} icon="📤" label="공유" onPress={() => Share.share({ message: shareText(m) }).catch(() => {})} disabled={!m.summary && !m.transcript} />
        <ActionBtn t={t} icon={copied ? '✅' : '📋'} label={copied ? '복사됨' : '복사'} onPress={copy} disabled={!m.summary && !m.transcript} />
        <ActionBtn t={t} icon="⋯" label="더보기" onPress={() => setMore(true)} />
      </View>

      {hasAudio && m.audioUri ? <AudioRow uri={m.audioUri} t={t} /> : null}

      {!!m.summary?.trim() && (
        <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
          <Markdown text={m.summary} color={t.text} />
        </View>
      )}
      {!!m.todosFound && m.status === 'done' && (
        <Pressable onPress={() => router.navigate('/tasks')} style={[styles.card, { backgroundColor: t.accentSoft, borderColor: t.accentSoft }]}>
          <Text style={{ color: t.accent, fontSize: 14, fontWeight: '700' }}>✅ 할 일 후보 {m.todosFound}개를 올렸어요 — 할 일 화면에서 등록·무시를 골라 주세요 ›</Text>
        </Pressable>
      )}

      <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }}>받아쓰기</Text>
        {parts.length ? (
          <>
            <Text style={{ color: t.subtext, fontSize: 12 }}>자동 받아쓰기라 이름·숫자가 틀릴 수 있어요. 길게 눌러 골라 복사할 수 있어요.</Text>
            {parts.map((p, i) => (
              <Text key={i} selectable style={{ color: t.text, fontSize: 15, lineHeight: 23 }}>
                {p}
              </Text>
            ))}
          </>
        ) : (
          <Text style={{ color: t.subtext, fontSize: 14 }}>{busy ? '받아쓰는 중이에요…' : '받아쓰기가 아직 없어요.'}</Text>
        )}
      </View>

      <ChoiceSheet
        visible={more}
        title={meetingTitle(m)}
        onClose={() => setMore(false)}
        choices={[
          {
            icon: '✎',
            label: '제목 바꾸기',
            onPress: () => {
              setName(m.title);
              setRenaming(true);
            },
          },
          ...(hasAudio && !busy ? [{ icon: '🔁', label: '다시 정리', hint: '요약·받아쓰기를 새로 받아요', onPress: retry }] : []),
          { icon: '🗑️', label: '지우기', hint: '요약·받아쓰기·녹음 파일 모두', onPress: remove },
        ]}
      />

      <Modal visible={renaming} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setRenaming(false)}>
        <View style={styles.modalWrap}>
          <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border, width: '100%', maxWidth: 420 }]}>
            <Text style={{ color: t.text, fontSize: 17, fontWeight: '800' }}>회의 제목</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="예: 담당자 부킹 회의"
              placeholderTextColor={t.subtext}
              maxLength={80}
              autoFocus
              style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.bg }]}
            />
            <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
              <Pressable onPress={() => setRenaming(false)} style={[styles.smallBtn, { backgroundColor: t.accentSoft }]}>
                <Text style={{ color: t.accent, fontWeight: '700' }}>취소</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  setRenaming(false);
                  await patchMeeting(m.id, { title: name.trim().slice(0, 80) }).catch(() => Alert.alert('바꾸지 못했어요', '잠시 뒤 다시 해 주세요.'));
                }}
                style={[styles.smallBtn, { backgroundColor: t.accent }]}
              >
                <Text style={{ color: t.accentText, fontWeight: '800' }}>저장</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function ActionBtn({ t, icon, label, onPress, disabled }: { t: Theme; icon: string; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.action, { backgroundColor: t.card, borderColor: t.border, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 }]}
    >
      <Text style={{ fontSize: 18 }}>{icon}</Text>
      <Text style={{ color: t.text, fontSize: 11, fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 녹음 다시 듣기(숫자·이름을 직접 확인할 때). */
function AudioRow({ uri, t }: { uri: string; t: Theme }) {
  const player = useAudioPlayer({ uri });
  const st = useAudioPlayerStatus(player);
  const toggle = () => {
    try {
      if (st.playing) player.pause();
      else {
        if (st.duration > 0 && st.currentTime >= st.duration - 0.5) void player.seekTo(0);
        player.play();
      }
    } catch {
      // 재생 실패는 조용히
    }
  };
  const back15 = () => {
    try {
      void player.seekTo(Math.max(0, st.currentTime - 15));
    } catch {
      // noop
    }
  };
  return (
    <View style={[styles.card, styles.audio, { backgroundColor: t.card, borderColor: t.border }]}>
      <Pressable onPress={toggle} accessibilityLabel={st.playing ? '녹음 멈춤' : '녹음 듣기'} style={[styles.play, { backgroundColor: t.accent }]}>
        <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '800' }}>{st.playing ? '❚❚' : '▶'}</Text>
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 14, fontWeight: '700' }}>녹음 듣기</Text>
        <Text style={{ color: t.subtext, fontSize: 12, fontVariant: ['tabular-nums'] }}>
          {clock(st.currentTime)} / {st.duration > 0 ? clock(st.duration) : '--:--'}
        </Text>
      </View>
      <Pressable onPress={back15} hitSlop={8} accessibilityLabel="15초 뒤로" style={[styles.smallBtn, { backgroundColor: t.accentSoft }]}>
        <Text style={{ color: t.accent, fontWeight: '700' }}>-15초</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12, paddingBottom: 40 },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14 },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 6 },
  smallBtn: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, minHeight: 62, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: 4 },
  audio: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  play: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  modalWrap: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', paddingHorizontal: 16, paddingTop: 120 },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
});
