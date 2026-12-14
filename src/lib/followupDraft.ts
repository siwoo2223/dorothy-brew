// 회신 대기·받을 것 한 건의 '답장 문구 / 재촉 문구': 미리 써 둔 요청 글을 입력칸에 넣지 않고, 백그라운드
// 회신 점검(waitingTask)과 같은 Haiku 초안 길(buildDraftPrompt → parseDraftJson)로 그 한 건만 써서 대화에
// 초안 카드가 붙은 도로시 말로 올린다. 보내기는 카드에서 사장님이 [보내기]를 눌러야만(규칙 3).
// 저녁 '내일 할 일' 알림(?plan=1)이 올리는 짧은 정리도 여기서 만든다(API 호출 없이, 이 폰에 있는 것만).
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { describeError, quickHaiku } from './assistant';
import { slotsForDraft } from './freeSlotsStore';
import { rulesBlock, rulesFrom } from './rules';
import { getCalls, getMessages, inboxStatus, type InboxMessage } from './inbox';
import { manilaDayKey } from './manilaTime';
import { useStore, type AppState } from './store';
import type { ChatDraft, ChatTurn, Followup } from './types';
import * as w from './waiting';

const DAY = 86_400_000;
const isAwaiting = (f: Followup) => f.direction === 'awaiting';

/** 그 방 최근 메시지(오래된 것부터, 최대 6개)로 초안 요청용 방 하나를 만든다. 메시지가 없으면 null. */
export function roomFor(f: Followup, msgs: InboxMessage[], now: number): w.WaitingRoom | null {
  const name = (f.via?.kind === 'kakao' && f.via.to) || f.who;
  const mine = msgs.filter((m) => w.sameName(m.conversation || m.sender, name)).sort((a, b) => a.time - b.time).slice(-6);
  const last = mine[mine.length - 1];
  if (!last) return null;
  return {
    key: w.roomKey(last.app, name),
    app: last.app,
    room: name,
    lastAt: last.time,
    lastSender: last.sender,
    group: new Set(mine.map((m) => m.sender)).size > 1,
    recent: mine,
    bizWaitMs: w.businessMsBetween(last.time, now),
  };
}

/** Haiku 답 → 대화에 올릴 도로시 말(초안 카드 포함). 초안이 없으면 이유를 담아 throw. */
export function draftTurn(f: Followup, answer: w.DraftAnswer, room: w.WaitingRoom | null, now: number): Omit<ChatTurn, 'id' | 'createdAt'> {
  const id = `d-${now.toString(36)}-x`;
  if (isAwaiting(f)) {
    const draft = answer.nudges.find((x) => x.id === 'N1')?.draft?.trim();
    if (!draft) throw new Error('재촉 문구를 쓰지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    const thing = f.what.replace(/\s*받기$/, '');
    if (f.via?.kind === 'sms') {
      return { role: 'assistant', text: `${f.who}님께 "${thing}" 재촉 문자 초안이에요. 문자는 여기서 바로 못 보내요 — 복사해서 문자 앱(💬)에서 보내 주세요.\n\n${draft}` };
    }
    let card: ChatDraft;
    if (f.via?.kind === 'gmail') {
      const subject = f.via.subject ? (/^re:/i.test(f.via.subject) ? f.via.subject : `Re: ${f.via.subject}`) : f.what;
      card = { id, kind: 'gmail', to: f.via.to, subject, body: draft, threadId: f.via.threadId, who: f.who, cat: 'nudge' };
    } else card = { id, kind: 'kakao', room: f.via?.to || f.who, text: draft, ...(f.via?.app ? { app: f.via.app } : {}), who: f.who, cat: 'nudge' };
    return { role: 'assistant', text: `${f.who}님께 "${thing}" 재촉 초안이에요. 확인하고 보내기를 눌러 주세요.`, drafts: [card] };
  }
  const a = answer.rooms.find((x) => x.id === 'R1');
  if (!a || a.kind !== 'reply' || !a.draft.trim()) {
    throw new Error(`${f.who} 방은 도로시가 보기엔 지금 답할 말이 없어 보여요(안내·잡담일 수 있어요). 방을 열어 직접 확인해 주세요.`);
  }
  const quote = room ? w.quoteOf(room.recent, room.group) : '';
  const card: ChatDraft = { id, kind: 'kakao', room: room?.room || f.who, text: a.draft.trim(), app: room?.app, who: f.who, followupId: f.id, cat: 'reply', ...(quote ? { quote } : {}) };
  return { role: 'assistant', text: `${f.who}님께 보낼 답장 초안이에요${a.gist ? ` (${a.gist})` : ''}. 확인하고 보내기를 눌러 주세요.`, drafts: [card] };
}

/** 그 한 건의 초안을 써서 대화에 올릴 말을 돌려준다. 못 쓰면 이유를 담아 throw(입력칸엔 아무것도 넣지 않는다). */
export async function followupDraftTurn(f: Followup, state: AppState, now = Date.now()): Promise<Omit<ChatTurn, 'id' | 'createdAt'>> {
  if (state.model === 'local' || state.model === 'server' || !state.apiKey) throw new Error('초안은 Claude 두뇌로 써요. 설정 → 도로시 두뇌에서 Claude를 고르고 API 키를 넣어 주세요.');
  let room: w.WaitingRoom | null = null;
  if (!isAwaiting(f)) {
    const msgs = (await inboxStatus()).messages ? await getMessages(now - w.MAX_WAIT_AGE_MS, 800).catch(() => []) : [];
    room = roomFor(f, msgs, now);
    if (!room) throw new Error(`이 폰에 ${f.who} 방의 최근 메시지가 없어서 무엇에 답할지 몰라요. 방을 열어 직접 답하거나, 무슨 답을 할지 도로시에게 말해 주세요.`);
  }
  // 상대가 "언제 시간 되세요?"라고 물었으면 캘린더 빈 시간을 같이 준다(못 읽으면 평소대로).
  const slots = room ? await slotsForDraft(room.recent.slice(-3).map((m) => String(m.text)), now) : '';
  // 상대가 마감·화물을 물었으면 회사 자료로 답하게(못 읽으면 예전처럼).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { factsForDraft }: typeof import('./draftFactsTask') = require('./draftFactsTask');
  const facts = room ? await factsForDraft([room], now).catch(() => '') : '';
  const prompt = w.buildDraftPrompt({ rooms: room ? [room] : [], nudges: room ? [] : [f], style: state.styleProfile?.guide ?? '', now, slots, rules: rulesBlock(rulesFrom(state.memories ?? [])), facts });
  const text = await quickHaiku(state, prompt.system, prompt.user, 700);
  if (!text.trim()) throw new Error('초안을 받지 못했어요. 잠시 뒤 다시 눌러 주세요.');
  return draftTurn(f, w.parseDraftJson(text), room, now);
}

/** 회신·받을 것 줄의 '답장 문구 / 재촉 문구' 버튼: 쓰는 동안 busyId, 다 쓰면 대화로 가서 초안 카드를 보여 준다. */
export function useFollowupDraft(): { busyId: string | null; make: (f: Followup) => void } {
  const { getState, actions } = useStore();
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const make = (f: Followup) => {
    if (busyId) return;
    setBusyId(f.id);
    followupDraftTurn(f, getState())
      .then((turn) => {
        actions.appendChat(turn);
        router.navigate('/chat');
      })
      .catch((e) => Alert.alert('초안을 못 만들었어요', describeError(e)))
      .finally(() => setBusyId(null));
  };
  return { busyId, make };
}

/** 저녁 알림의 '내일 할 일' 짧은 정리 글(숫자는 이 폰 저장소·통화 기록에서만). 순수 함수. */
export function nightlyPlanText(input: {
  tasks: { title: string; dueAt?: string; done: boolean }[];
  followups: Followup[];
  candidates: number;
  missedCalls: number | null;
  messages: number | null;
  now: number;
}): string {
  const tomorrow = manilaDayKey(new Date(input.now + DAY));
  const today = manilaDayKey(new Date(input.now));
  const open = input.tasks.filter((t) => t && !t.done && t.dueAt && Number.isFinite(Date.parse(t.dueAt)));
  const late = open.filter((t) => manilaDayKey(new Date(Date.parse(t.dueAt!))) <= today && Date.parse(t.dueAt!) < input.now);
  const due = open.filter((t) => manilaDayKey(new Date(Date.parse(t.dueAt!))) === tomorrow);
  const fu = input.followups.filter((f) => f && !f.done);
  const owe = fu.filter((f) => !isAwaiting(f));
  const awaiting = fu.filter((f) => isAwaiting(f) && f.dueAt && manilaDayKey(new Date(Date.parse(f.dueAt))) <= tomorrow);
  const names = (xs: { title: string }[]) => xs.slice(0, 3).map((x) => x.title).join(', ') + (xs.length > 3 ? ` 외 ${xs.length - 3}개` : '');
  const lines = [
    due.length ? `- 내일 할 일 ${due.length}개: ${names(due)}` : '- 내일 기한인 할 일은 없어요',
    late.length ? `- 기한 지난 할 일 ${late.length}개: ${names(late)}` : '',
    owe.length ? `- 답장할 곳 ${owe.length}곳: ${owe.slice(0, 3).map((f) => f.who).join(', ')}${owe.length > 3 ? ' 등' : ''}` : '',
    awaiting.length ? `- 내일까지 받을 것 ${awaiting.length}건: ${awaiting.slice(0, 3).map((f) => `${f.who}(${f.what})`).join(', ')}` : '',
    input.candidates ? `- 등록 전 할 일 후보 ${input.candidates}개` : '',
    input.missedCalls ? `- 오늘 부재중 전화 ${input.missedCalls}통` : '',
    input.messages != null ? `- 지난 24시간 받은 메신저 알림 ${input.messages}개(내용은 아직 안 읽었어요)` : '',
  ].filter(Boolean);
  return `🌙 내일 준비 — 이 폰에 있는 것만 모았어요.\n${lines.join('\n')}\n\n메시지·통화까지 읽고 자세히 정리할까요? 말씀만 해 주세요.`;
}

/** ?plan=1(저녁 알림)이 대화에 올릴 글. API는 부르지 않는다. */
export async function nightlyPlanTurn(state: AppState, now = Date.now()): Promise<string> {
  const status = await inboxStatus().catch(() => null);
  const since = now - DAY;
  const [calls, msgs] = await Promise.all([
    status?.calls ? getCalls(since, 200).catch(() => null) : Promise.resolve(null),
    status?.messages ? getMessages(since, 800).catch(() => null) : Promise.resolve(null),
  ]);
  return nightlyPlanText({
    tasks: state.tasks ?? [],
    followups: state.followups ?? [],
    candidates: (state.todoCandidates ?? []).length,
    missedCalls: calls ? calls.filter((c) => c.type === 'missed' && manilaDayKey(new Date(c.time)) === manilaDayKey(new Date(now))).length : null,
    messages: msgs ? msgs.length : null,
    now,
  });
}
