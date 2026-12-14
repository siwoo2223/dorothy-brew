/**
 * 결재함: 도로시가 준비해 두고 사장님 결정을 기다리는 것들을 한곳에(순수 계산 — 화면은 app/approvals.tsx).
 *
 * - 보낼 초안: 도로시가 먼저 써 둔 답장·재촉(48시간 안, 아직 보내지도 취소하지도 않은 것). 보내기는 대화 화면의 확인 카드에서만.
 * - 기한 지난 받을 것: 상대가 아직 안 준 것 — 재촉할지, 이미 받았는지.
 * - 할 일 후보: 메시지·통화·메일에서 찾은, 등록 전 할 일.
 * - 확인할 기억: 도로시가 알아낸 사실 — 맞으면 기억에 넣는다.
 * 서랍의 '확인 기다리는 것'(layouts/a/logic.waitingItems)과 같은 규칙으로 고른다(초안 기한·정리된 회신 빼기).
 */
import type { AppState } from './store';
import type { ChatDraft } from './types';
import { mailName, sameName } from './waiting';

export const DRAFT_TTL_MS = 48 * 3600_000;

export type DraftApproval = {
  kind: 'draft';
  key: string;
  turnId: string;
  draft: ChatDraft;
  who: string;
  preview: string;
  nudge: boolean;
  createdAt: number;
  /** #224: 카드 위쪽 회색 줄. 답장이면 상대 원문, 재촉이면 무엇을 받을지. 찾지 못하면 ''(화면에 '원문 없음'). */
  original: string;
  /** original의 머리말('상대 원문' / '받을 것'). */
  originalLabel: string;
};
export type LateApproval = { kind: 'late'; key: string; id: string; who: string; what: string; dueAt: number };
export type CandApproval = { kind: 'cand'; key: string; id: string; title: string; who: string; dueAt?: string; from: string };
export type MemApproval = { kind: 'mem'; key: string; id: string; category: string; content: string };
export type Approval = DraftApproval | LateApproval | CandApproval | MemApproval;

export type ApprovalGroups = { drafts: DraftApproval[]; late: LateApproval[]; cands: CandApproval[]; mems: MemApproval[]; total: number };

type S = Pick<AppState, 'chat' | 'followups' | 'todoCandidates' | 'memoryQueue'>;
const arr = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v.filter((x) => x != null) : []);
const t = (iso?: string) => (iso ? Date.parse(iso) : NaN);
const clip = (s: string, n: number) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};

export function approvalGroups(s: S, now = Date.now()): ApprovalGroups {
  const followups = arr(s.followups);
  const openAwaiting = followups.filter((f) => !f.done && f.direction === 'awaiting');

  const drafts: DraftApproval[] = [];
  const nudged: string[] = [];
  for (const turn of arr(s.chat)) {
    if (turn.role !== 'assistant' || !Array.isArray(turn.drafts)) continue;
    const at = t(turn.createdAt);
    if (!(now - at < DRAFT_TTL_MS)) continue;
    for (const d of turn.drafts) {
      if (!d || d.status || d.kind === 'brainNote') continue;
      // 사장님이 부탁한 메일 카드(cat 'chat')는 거래처 이름이 없다: '이름 <주소>'면 이름만, 아니면 주소를 제목에 쓴다.
      const who = String(d.who || (d.kind === 'kakao' ? d.room : d.kind === 'gmail' ? (d.cat === 'chat' && mailName(d.to)) || d.to : '') || '').trim();
      // 먼저 보내는 글(주문 전달·화물 진행 안내)은 받을 것과 상관없이 늘 보인다.
      // 사장님이 부탁해 만든 메일 카드(#230, cat 'chat')도 회신 대기와 상관없이 보낼 때까지 보인다.
      const proactive = d.cat === 'order' || d.cat === 'notice' || (d.cat === 'chat' && d.kind === 'gmail');
      const nudge = !d.followupId && !proactive;
      if (proactive) {
        // 받을 것·회신 대기와 무관
      } else if (d.followupId) {
        // 사장님이 직접 답해 회신 대기가 이미 빠졌으면 더 기다리는 게 아니다.
        if (followups.find((x) => x.id === d.followupId)?.done) continue;
      } else if (who && !openAwaiting.some((f) => sameName(f.who, who))) continue; // 재촉할 것을 이미 받음
      if (nudge && who) nudged.push(who);
      const body = d.kind === 'gmail' ? `${d.subject} — ${d.body}` : d.kind === 'kakao' ? d.text : '';
      // 재촉 초안은 상대 원문이 아니라 사장님이 기다리는 것을 보여 준다(그 상대의 열린 받을 것).
      const owed = nudge ? openAwaiting.find((f) => sameName(f.who, who)) : undefined;
      const quote = String(d.quote ?? '').trim();
      const original = quote || (owed ? `${owed.what}${owed.dueNote ? ` (${owed.dueNote})` : ''}` : '');
      const originalLabel = d.cat === 'order' ? '주문 원문' : d.cat === 'notice' ? '화물 상태' : quote || !owed ? '상대 원문' : '받을 것';
      drafts.push({ kind: 'draft', key: `d-${turn.id}-${d.id}`, turnId: turn.id, draft: d, who, preview: clip(body, 160), nudge, createdAt: at, original, originalLabel });
    }
  }
  drafts.sort((a, b) => a.createdAt - b.createdAt); // 오래 기다린 것부터

  const late: LateApproval[] = openAwaiting
    .filter((f) => Number.isFinite(t(f.dueAt)) && t(f.dueAt) <= now && !nudged.some((w) => sameName(w, f.who)))
    .map((f) => ({ kind: 'late' as const, key: `aw-${f.id}`, id: f.id, who: f.who, what: f.what, dueAt: t(f.dueAt) }))
    .sort((a, b) => a.dueAt - b.dueAt);

  const cands: CandApproval[] = arr(s.todoCandidates).map((c) => ({
    kind: 'cand' as const,
    key: `c-${c.id}`,
    id: c.id,
    title: c.title,
    who: c.who,
    dueAt: c.dueAt,
    from: [c.source === 'call' ? '통화' : c.source === 'mail' ? '메일' : c.source === 'meeting' ? '회의' : '', c.room].filter(Boolean).join(' · '),
  }));

  const mems: MemApproval[] = arr(s.memoryQueue).map((m) => ({ kind: 'mem' as const, key: `m-${m.id}`, id: m.id, category: m.category || '기타', content: m.content }));

  return { drafts, late, cands, mems, total: drafts.length + late.length + cands.length + mems.length };
}

/** 기한 지난 받을 것을 재촉할 때 도로시에게 부탁할 말(입력칸에 넣기만 — 보내기는 사장님이). */
export const nudgeAsk = (who: string, what: string) => `${who}에게 ${what} 아직 못 받았어. 정중하게 재촉하는 메시지 초안 써 줘.`;
