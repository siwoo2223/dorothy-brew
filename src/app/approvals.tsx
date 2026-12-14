import { router } from 'expo-router';
import { useMemo, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { OriginalQuote } from '../components/OriginalQuote';
import { Mascot } from '../components/pixel';
import { Card } from '../components/ui';
import { logActivity } from '../lib/activityLog';
import { approvalGroups, nudgeAsk, type CandApproval, type DraftApproval, type LateApproval, type MemApproval } from '../lib/approvals';
import { handOffToChat } from '../lib/draftHandoff';
import { mailRouteLine } from '../lib/mailCard';
import { OCR_TAG, looksGarbled } from '../lib/officeInbox';
import { useStore } from '../lib/store';
import { recordDraftDropped } from '../lib/trustLog';
import { useTheme } from '../lib/theme';
import { useAutoNotes } from '../lib/useAutoNotes';

const pad = (n: number) => String(n).padStart(2, '0');
/** '12/10 14:00' (이 폰 시각). */
const mdhm = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const ago = (ms: number) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  return m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`;
};

/**
 * 결재함: 도로시가 준비해 둔 것을 사장님이 한 화면에서 승인·보류한다.
 * 보내기(카톡·메일)는 여기서 하지 않는다 — [대화에서 보내기]로 그 말의 확인 카드로 가서 사장님이 누른다(보내는 길은 하나만).
 * 등록·기억·정리처럼 이 폰 안에서 끝나는 것은 여기서 바로 처리한다.
 */
export default function Approvals() {
  const t = useTheme();
  const { state, actions, loaded } = useStore();
  const g = useMemo(
    () => approvalGroups({ chat: state.chat, followups: state.followups, todoCandidates: state.todoCandidates, memoryQueue: state.memoryQueue }),
    [state.chat, state.followups, state.todoCandidates, state.memoryQueue],
  );
  const autoNoteOf = useAutoNotes(state.memories, state.chat);

  const openCustomer = (name: string) => router.navigate({ pathname: '/customer', params: { name } });
  const openDraft = (d: DraftApproval) => router.navigate({ pathname: '/chat', params: { turn: d.turnId } });
  const dropDraft = (d: DraftApproval) => {
    actions.setChatDraftStatus(d.turnId, d.draft.id, 'cancelled');
    recordDraftDropped(d.turnId, d.draft).catch(() => {});
    logActivity({ kind: 'cancelled', what: `안 보냄 — ${d.who || '초안'} (결재함)`, turnId: d.turnId }).catch(() => {});
  };
  const nudge = (l: LateApproval) => {
    handOffToChat({ text: nudgeAsk(l.who, l.what), focus: true });
    router.navigate('/chat');
  };
  const approveAllCands = () =>
    Alert.alert('할 일 후보 모두 등록', `${g.cands.length}개를 모두 할 일·회신 대기로 넣을까요?`, [
      { text: '취소', style: 'cancel' },
      {
        text: '모두 등록',
        // 하나씩 차례로(동시에 넣으면 할 일 목록을 서로 덮어쓸 수 있다).
        onPress: async () => {
          for (const c of g.cands) await actions.approveTodoCandidate(c.id).catch(() => {});
        },
      },
    ]);
  const approveAllMems = () =>
    Alert.alert('확인할 기억 모두 맞아요', `${g.mems.length}개를 모두 기억에 넣을까요?`, [
      { text: '취소', style: 'cancel' },
      { text: '모두 넣기', onPress: () => g.mems.forEach((m) => actions.approveQueuedMemory(m.id)) },
    ]);

  if (!loaded) return <View style={{ flex: 1, backgroundColor: t.bg }} />;

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.container}>
      <View style={styles.head}>
        <Mascot size={44} framed mood={g.total ? 'idle' : 'happy'} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.headTitle, { color: t.text, fontFamily: t.font }]}>{g.total ? `결정 기다리는 것 ${g.total}건` : '결재할 게 없어요'}</Text>
          <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 19, fontFamily: t.bodyFont }}>
            {g.total ? '도로시가 준비해 둔 것이에요. 보내는 건 늘 사장님이 대화의 확인 카드에서 눌러야 나가요.' : '도로시가 준비한 초안·후보·기억을 모두 처리했어요.'}
          </Text>
          <Pressable onPress={() => router.navigate('/trust')} accessibilityRole="link" hitSlop={8}>
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700', marginTop: 4, fontFamily: t.bodyFont }}>🛡️ 도로시 초안 성적 보기 ›</Text>
          </Pressable>
        </View>
      </View>

      {g.drafts.length ? (
        <Group title="✉️ 보낼 초안" count={g.drafts.length}>
          {g.drafts.map((d) => (
            <DraftItem key={d.key} d={d} note={autoNoteOf({ id: d.turnId, createdAt: new Date(d.createdAt).toISOString() }, d.draft)}>
              <Act label="대화에서 보내기" primary onPress={() => openDraft(d)} />
              <Act label="안 보냄" onPress={() => dropDraft(d)} />
              {/* 사장님이 부탁한 메일 카드는 거래처 이름이 아니라 받는 주소뿐이라, 빈 거래처 화면으로 보내지 않는다(#230). */}
              {d.who && (d.draft.who || d.draft.kind !== 'gmail' || d.draft.cat !== 'chat') ? <Act label="거래처" onPress={() => openCustomer(d.who)} /> : null}
            </DraftItem>
          ))}
        </Group>
      ) : null}

      {g.late.length ? (
        <Group title="⏰ 기한 지난 받을 것" count={g.late.length}>
          {g.late.map((l) => (
            <Item key={l.key} title={`${l.who} · ${l.what}`} sub={`${mdhm(l.dueAt)}까지였어요`} tone="danger">
              <Act label="재촉 초안 쓰기" primary onPress={() => nudge(l)} />
              <Act label="받았어요" onPress={() => actions.completeFollowup(l.id)} />
              <Act label="거래처" onPress={() => openCustomer(l.who)} />
            </Item>
          ))}
        </Group>
      ) : null}

      {g.cands.length ? (
        <Group title="📥 할 일 후보" count={g.cands.length} onAll={g.cands.length > 1 ? approveAllCands : undefined}>
          {g.cands.map((c: CandApproval) => (
            <Item key={c.key} title={c.title} sub={[c.who, c.dueAt ? `${mdhm(Date.parse(c.dueAt))}까지` : '시각 없음 → 회신 대기로', c.from].filter(Boolean).join(' · ')}>
              <Act label="등록" primary onPress={() => actions.approveTodoCandidate(c.id).catch(() => {})} />
              <Act label="버리기" onPress={() => actions.dismissTodoCandidate(c.id)} />
            </Item>
          ))}
        </Group>
      ) : null}

      {g.mems.length ? (
        <Group title="🧠 확인할 기억" count={g.mems.length} onAll={g.mems.length > 1 ? approveAllMems : undefined}>
          {g.mems.map((m: MemApproval) => (
            <Item key={m.key} title={m.content} sub={m.category}>
              <Act label="맞아요" primary onPress={() => actions.approveQueuedMemory(m.id)} />
              <Act label="아니에요" onPress={() => actions.dismissQueuedMemory(m.id)} />
            </Item>
          ))}
        </Group>
      ) : null}
    </ScrollView>
  );
}

function Group({ title, count, onAll, children }: { title: string; count: number; onAll?: () => void; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.groupHead}>
        <Text style={[styles.groupTitle, { color: t.subtext, fontFamily: t.font }]}>
          {title} {count}
        </Text>
        {onAll ? (
          <Pressable onPress={onAll} hitSlop={8} accessibilityRole="button">
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700', fontFamily: t.font }}>모두 승인</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function Item({ title, sub, tone, children }: { title: string; sub?: string; tone?: 'danger'; children: ReactNode }) {
  const t = useTheme();
  return (
    <Card style={{ gap: 8, padding: 14 }}>
      <Text style={{ color: tone === 'danger' ? t.danger : t.text, fontSize: 15, fontWeight: '700', lineHeight: 21, fontFamily: t.font }}>{title}</Text>
      {sub ? (
        <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 18, fontFamily: t.bodyFont }} numberOfLines={3}>
          {sub}
        </Text>
      ) : null}
      <View style={styles.acts}>{children}</View>
    </Card>
  );
}

/**
 * 2026-12-10 #224 - 보낼 초안 카드: 제목 → 회색 상대 원문(누르면 접기/펼치기, 없으면 '원문 없음') → 도로시 답장 문구 → 버튼.
 * 상대가 무슨 말을 했는지 보고 승인하게.
 */
function DraftItem({ d, note, children }: { d: DraftApproval; note?: string | null; children: ReactNode }) {
  const t = useTheme();
  const title = `${d.who || '받는 사람 모름'} ${d.draft.cat === 'order' ? '주문 전달' : d.draft.cat === 'notice' ? '진행 안내' : d.draft.cat === 'chat' ? '보낼 메일' : d.nudge ? '재촉' : '답장'}${d.draft.kind === 'gmail' && d.draft.cat !== 'chat' ? ' (메일)' : ''}`;
  return (
    <Card style={{ gap: 8, padding: 14 }}>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: '700', lineHeight: 21, fontFamily: t.font }}>{title}</Text>
      <OriginalQuote
        quote={d.original}
        label={d.originalLabel}
        target={
          (d.original && !looksGarbled(d.original) && !d.original.includes(OCR_TAG.trim())) || d.nudge
            ? undefined
            : d.draft.kind === 'gmail'
              ? { kind: 'gmail', to: d.draft.to, threadId: d.draft.threadId }
              : d.draft.kind === 'kakao'
                ? { kind: 'kakao', room: d.draft.room }
                : undefined
        }
      />
      <Text style={{ color: t.text, fontSize: 14, lineHeight: 20, fontFamily: t.bodyFont }} numberOfLines={4}>
        {d.preview}
      </Text>
      <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>{ago(d.createdAt)} 준비</Text>
      {d.draft.kind === 'gmail' ? <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 17, fontFamily: t.bodyFont }}>{mailRouteLine(d.draft)}</Text> : null}
      {note ? <Text style={{ color: t.accent, fontSize: 13, lineHeight: 19, fontWeight: '700', fontFamily: t.bodyFont }}>{note}</Text> : null}
      <View style={styles.acts}>{children}</View>
    </Card>
  );
}

function Act({ label, onPress, primary = false }: { label: string; onPress: () => void; primary?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.act,
        { backgroundColor: primary ? t.accent : t.accentSoft, opacity: pressed ? 0.75 : 1 },
        t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: t.edge },
      ]}
    >
      <Text style={{ color: primary ? t.accentText : t.accent, fontSize: 14, fontWeight: '700', fontFamily: t.font }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 18, paddingBottom: 40 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headTitle: { fontSize: 18, fontWeight: '800' },
  groupHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 },
  groupTitle: { fontSize: 13, fontWeight: '800' },
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  act: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9, minHeight: 40, justifyContent: 'center' },
});
