/**
 * 단계적 위임: 신뢰 계기판에서 '맡길 준비됨'이 된 일 종류(답장·재촉)를 사장님이 켜 두면, 도로시가 결재함 초안을
 * 일정 시간(유예) 뒤 직접 보낸다. 유예 동안 결재함에서 [안 보냄]을 누르면 막힌다. 순수 계산 — 저장·보내기는 delegationTask.ts.
 *
 * 안전 장치(하나라도 걸리면 그 초안은 예전처럼 사장님 결재로 남는다):
 * - 성적: 그 종류가 지금도 '준비됨'(최근 60일). 사장님이 고치거나 버리는 일이 늘면 저절로 멈춘다.
 * - 표본 검사: 네 건 중 한 건은 일부러 사장님께 남긴다(성적이 계속 쌓이게).
 * - 내용: 휴대폰 카톡 답장만, 금액·'사장님 확인 필요'가 든 글은 안 됨, 규칙집의 '하지 말 것·내가 직접 볼 것'에 그 상대가 있으면 안 됨.
 * - 시간: 만든 지 30분 지나고 24시간 안, 마닐라 8~20시, 하루 최대 5건.
 * - 미수 독촉(돈)과 대화 중 메시지는 맡길 수 없다.
 */
import { ruleBlocking, type Rule } from './rules';
import { draftCat, type CatStat, type DraftCat } from './trust';
import type { ChatDraft, ChatTurn } from './types';

export type DelegateMode = 'ask' | 'auto';
export type Delegation = Partial<Record<DraftCat, DelegateMode>>;

export const DELEGABLE: readonly DraftCat[] = ['reply', 'nudge', 'notice'];
export const GRACE_MS = 30 * 60_000;
export const AUTO_MAX_AGE_MS = 24 * 3600_000;
export const DAILY_CAP = 5;
export const SPOT_EVERY = 4;
/** 맡긴 뒤엔 표본이 1/4로 줄어서, 성적을 더 긴 기간(60일)으로 본다. */
export const GATE_DAYS = 60;
const OFF = 8 * 3600_000;

export function parseDelegation(raw: unknown): Delegation {
  const out: Delegation = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const cat of DELEGABLE) if ((raw as Record<string, unknown>)[cat] === 'auto') out[cat] = 'auto';
  return out;
}

/** 이 종류를 지금 맡길 수 있는지(켜는 스위치용). */
export function canDelegate(cat: DraftCat, stat: CatStat | undefined): { ok: boolean; why: string } {
  if (!DELEGABLE.includes(cat)) return { ok: false, why: cat === 'dunning' ? '돈이 걸린 일이라 항상 사장님이 봐요' : cat === 'order' ? '주문 전달은 설정의 \u2018바로 보내기\u2019로 따로 맡겨요' : '대화 중 메시지는 항상 사장님이 봐요' };
  if (!stat || !stat.ready) return { ok: false, why: '성적이 ‘맡길 준비됨’이 되면 켤 수 있어요' };
  return { ok: true, why: '' };
}

/** 같은 초안은 늘 같은 답: 네 건 중 한 건은 사장님 표본으로 남긴다. */
export function isSpotCheck(key: string): boolean {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % SPOT_EVERY === 0;
}

const MONEY = /[₱₩$]|\d[\d,.]*\s*(원|만\s*원|페소|peso|php|krw|usd|달러)/i;

/** 초안 내용만 보고 맡기면 안 되는 이유(없으면 null). */
export function contentBlock(d: ChatDraft, rules: readonly Rule[]): string | null {
  if (d.kind !== 'kakao' || (d.app && d.app !== '카카오톡')) return '휴대폰 카톡 답장만 대신 보내요';
  const text = String(d.text ?? '').trim();
  if (!text) return '보낼 글이 비었어요';
  if (MONEY.test(text)) return '금액이 들어 있어요';
  if (/사장님\s*확인/.test(text)) return '사장님 확인이 필요하다고 적혀 있어요';
  const hit = ruleBlocking(rules, [d.who ?? '', d.room], /[\s\S]/);
  if (hit) return `규칙집: ${hit.text}`;
  return null;
}

const manilaHour = (now: number) => new Date(now + OFF).getUTCHours();
export const manilaDay = (t: number) => new Date(t + OFF).toISOString().slice(0, 10);

export type AutoCand = { key: string; turnId: string; draft: ChatDraft & { kind: 'kakao' }; cat: DraftCat; dueAt: number };
export type AutoCtx = {
  modes: Delegation;
  stats: readonly CatStat[];
  rules: readonly Rule[];
  now: number;
  /** 이미 기록된 초안(보냄·안 보냄·묵힘·대신 보냄) — 다시 보내지 않는다. */
  decided: ReadonlySet<string>;
  /** 오늘(마닐라) 이미 대신 보낸 수. */
  sentToday: number;
  /** [보내기]를 눌렀는데 나갔는지 모르는 채 멈춘 초안 id(sendUnsure.ts) — 대신 보내면 두 번 나갈 수 있어 사장님께 남긴다. */
  unsure?: ReadonlySet<string>;
};

/**
 * 이 초안이 맡긴 일로 나갈 수 있는지. 'wait'는 유예 중(나중에 나감), 'send'는 지금 보내도 됨, 'ask'는 사장님 결재.
 * 시간대·하루 한도는 pickAutoSends에서 본다(카드 표시는 그것과 상관없이 '맡긴 일'로 보여 준다).
 */
export function autoVerdict(turn: Pick<ChatTurn, 'id' | 'createdAt'>, d: ChatDraft, ctx: Omit<AutoCtx, 'sentToday'>): { v: 'send' | 'wait' | 'ask'; dueAt: number; why: string } {
  const created = Date.parse(turn.createdAt);
  const dueAt = created + GRACE_MS;
  const no = (why: string) => ({ v: 'ask' as const, dueAt, why });
  if (d.status || !Number.isFinite(created)) return no('이미 처리됨');
  const key = `${turn.id}:${d.id}`;
  if (ctx.decided.has(key)) return no('이미 처리됨');
  if (ctx.unsure?.has(d.id)) return no('보냈는지 확인이 필요한 초안');
  // 송장방 답(2026-12-15)은 맡겨 둔 일이어도 대신 보내지 않는다 — 스티커를 붙인 뒤 답이 바뀌면 재작업이라 늘 사장님이 본다.
  if (d.songjang || /^sj-/.test(d.id)) return no('송장방 답은 항상 사장님이 봐요');
  const cat = draftCat(d);
  if (ctx.modes[cat] !== 'auto') return no('맡기지 않은 일');
  const stat = ctx.stats.find((s) => s.cat === cat);
  if (!canDelegate(cat, stat).ok) return no('성적이 내려가 잠시 멈춤');
  if (ctx.now - created > AUTO_MAX_AGE_MS) return no('너무 오래된 초안');
  const block = contentBlock(d, ctx.rules);
  if (block) return no(block);
  if (isSpotCheck(key)) return no('표본 검사(네 건 중 한 건은 사장님이 봐요)');
  return ctx.now < dueAt ? { v: 'wait', dueAt, why: '' } : { v: 'send', dueAt, why: '' };
}

/** 지금 대신 보낼 초안들(오래된 것부터, 하루 한도까지). */
export function pickAutoSends(chat: readonly ChatTurn[], ctx: AutoCtx): AutoCand[] {
  const h = manilaHour(ctx.now);
  if (h < 8 || h >= 20) return [];
  if (!Object.values(ctx.modes).includes('auto')) return [];
  const out: AutoCand[] = [];
  for (const turn of chat) {
    if (!turn || turn.role !== 'assistant' || !Array.isArray(turn.drafts)) continue;
    for (const d of turn.drafts) {
      if (!d || d.kind !== 'kakao') continue;
      const r = autoVerdict(turn, d, ctx);
      if (r.v === 'send') out.push({ key: `${turn.id}:${d.id}`, turnId: turn.id, draft: d, cat: draftCat(d), dueAt: r.dueAt });
    }
  }
  return out.sort((a, b) => a.dueAt - b.dueAt).slice(0, Math.max(0, DAILY_CAP - ctx.sentToday));
}

/** 카드에 붙일 한 줄(맡긴 일로 나갈 초안만). */
export function autoNote(v: ReturnType<typeof autoVerdict>, now: number): string | null {
  if (v.v === 'ask') return null;
  const d = new Date(Math.max(v.dueAt, now) + OFF);
  const hm = `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return `🤖 맡긴 일 — ${hm} 이후 도로시가 보내요(마닐라 8~20시). 막으려면 [안 보냄]`;
}
