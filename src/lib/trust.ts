/**
 * 신뢰 계기판: 도로시가 쓴 초안이 어떻게 됐는지(그대로 보냄 / 고쳐서 보냄 / 안 보냄 / 묵힘)를 일 종류별로 세어,
 * "이 일은 맡겨도 되나"를 감이 아니라 숫자로 보게 한다. 순수 계산 — 기록·읽기는 trustLog.ts, 화면은 app/trust.tsx.
 *
 * - 종류(cat): reply(답장) · nudge(재촉) · dunning(미수 독촉) · chat(대화 중에 쓴 메시지·메일) · notice(화물 진행 안내).
 * - 고쳐서 보냄: 원래 초안과 보낸 글의 닮은 정도(similarity)가 0.95 미만. 띄어쓰기·문장 부호·이모지만 다른 건 그대로로 본다.
 * - 묵힘: 결재 기한(48시간)이 지나도록 보내지도 버리지도 않은 초안 — 쓸모없었다는 신호라 따로 센다.
 * - 위임 준비: 최근 30일 표본 20건 이상, 그대로 보냄 90% 이상, 버림+묵힘 10% 이하면 '맡길 준비됨'.
 * - 대신 보냄(auto): 맡긴 일이라 도로시가 직접 보낸 것. 사장님이 보지 않았으니 성적(표본·비율)에는 넣지 않고 따로 센다.
 */
import type { ChatDraft, ChatTurn } from './types';

export type DraftCat = 'reply' | 'nudge' | 'dunning' | 'chat' | 'order' | 'notice';
export type Outcome = 'asis' | 'edited' | 'dropped' | 'expired' | 'auto';
export type TrustEntry = {
  /** turnId:draftId 또는 chat:actionId — 같은 초안을 두 번 세지 않게. */
  key: string;
  at: number;
  cat: DraftCat;
  outcome: Outcome;
  /** 고쳐서 보낸 경우 닮은 정도(0~1). */
  ratio?: number;
  /** 고쳐서 보낸 경우만: 원래 초안과 보낸 글(이 폰에만, 짧게). 도로시가 무엇을 틀리는지 보려고. */
  before?: string;
  after?: string;
};

export const CAT_LABEL: Record<DraftCat, string> = { reply: '답장', nudge: '재촉', dunning: '미수 독촉', chat: '대화 중 메시지', order: '주문 전달', notice: '화물 진행 안내' };
export const EDIT_THRESHOLD = 0.95;
export const READY_MIN = 20;
export const READY_ASIS = 0.9;
export const READY_WASTE = 0.1;
export const LOG_MAX = 600;
const DRAFT_TTL_MS = 48 * 3600_000;

const norm = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim();
/** 비교용: 띄어쓰기·문장 부호·이모지 차이는 고친 걸로 보지 않는다(뜻이 같으니). */
const core = (s: string) => norm(s).toLowerCase().replace(/[\s.,!?~…·:;'"()\[\]\-]|\p{Extended_Pictographic}/gu, '');

/** 두 글의 닮은 정도(1 = 같음). 레벤슈타인 거리 / 긴 쪽 길이. 공백·문장 부호·이모지 차이는 무시. */
export function similarity(a: string, b: string): number {
  const x = core(a);
  const y = core(b);
  if (x === y) return 1;
  if (!x.length || !y.length) return 0;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return Math.max(0, 1 - prev[y.length] / Math.max(x.length, y.length));
}

/** 보낸 결과 한 건. 고쳤으면 원문·보낸 글을 짧게 남긴다. */
export function sentEntry(key: string, cat: DraftCat, before: string, after: string, at: number): TrustEntry {
  const ratio = Math.round(similarity(before, after) * 100) / 100;
  if (ratio >= EDIT_THRESHOLD) return { key, at, cat, outcome: 'asis' };
  return { key, at, cat, outcome: 'edited', ratio, before: norm(before).slice(0, 300), after: norm(after).slice(0, 300) };
}

/** 초안의 종류. 만들 때 적어 둔 cat이 우선, 예전 초안은 id·연결로 짐작. */
export function draftCat(d: Pick<ChatDraft, 'id' | 'followupId'> & { cat?: DraftCat }): DraftCat {
  if (d.cat) return d.cat;
  if (/-dun\d+$/.test(d.id)) return 'dunning';
  return d.followupId ? 'reply' : 'nudge';
}

/** 초안의 글(메일은 제목+본문). */
export function draftText(d: ChatDraft): string {
  return d.kind === 'gmail' ? `${d.subject}\n${d.body}` : d.text;
}

/** 결재 기한이 지나도록 손대지 않은 초안을 '묵힘'으로. 이미 기록된 key는 건너뜀. */
export function sweepExpired(chat: readonly ChatTurn[], known: ReadonlySet<string>, now: number): TrustEntry[] {
  const out: TrustEntry[] = [];
  for (const turn of chat) {
    if (!turn || turn.role !== 'assistant' || !Array.isArray(turn.drafts)) continue;
    const at = Date.parse(turn.createdAt);
    if (!Number.isFinite(at) || now - at < DRAFT_TTL_MS) continue;
    for (const d of turn.drafts) {
      if (!d || d.status || d.kind === 'brainNote') continue;
      const key = `${turn.id}:${d.id}`;
      if (known.has(key)) continue;
      out.push({ key, at: at + DRAFT_TTL_MS, cat: draftCat(d), outcome: 'expired' });
    }
  }
  return out;
}

/** 새 기록을 합친다(같은 key는 새것이 이김, 오래된 것부터 잘라 LOG_MAX건). */
export function mergeLog(log: readonly TrustEntry[], add: readonly TrustEntry[]): TrustEntry[] {
  const byKey = new Map<string, TrustEntry>();
  for (const e of [...log, ...add]) if (e && e.key) byKey.set(e.key, e);
  return [...byKey.values()].sort((a, b) => a.at - b.at).slice(-LOG_MAX);
}

export type CatStat = {
  cat: DraftCat;
  /** 사장님이 본 표본(대신 보냄 제외). */
  n: number;
  asis: number;
  edited: number;
  dropped: number;
  expired: number;
  /** 맡긴 일이라 도로시가 대신 보낸 수(성적엔 안 들어감). */
  auto: number;
  asisRate: number;
  wasteRate: number;
  ready: boolean;
};

/** 최근 days일 종류별 성적. 표본이 없는 종류는 빼고, 많은 순. */
export function trustStats(log: readonly TrustEntry[], now: number, days = 30): CatStat[] {
  const since = now - days * 86_400_000;
  const by = new Map<DraftCat, CatStat>();
  for (const e of log) {
    if (!e || e.at < since) continue;
    const s = by.get(e.cat) ?? { cat: e.cat, n: 0, asis: 0, edited: 0, dropped: 0, expired: 0, auto: 0, asisRate: 0, wasteRate: 0, ready: false };
    if (!(e.outcome in s)) continue;
    s[e.outcome]++;
    if (e.outcome !== 'auto') s.n++;
    by.set(e.cat, s);
  }
  return [...by.values()]
    .map((s) => {
      const asisRate = s.n ? s.asis / s.n : 0;
      const wasteRate = s.n ? (s.dropped + s.expired) / s.n : 0;
      return { ...s, asisRate, wasteRate, ready: s.n >= READY_MIN && asisRate >= READY_ASIS && wasteRate <= READY_WASTE };
    })
    .sort((a, b) => b.n - a.n);
}

/** 한 줄 평가. */
export function verdict(s: CatStat): string {
  if (s.ready) return '맡길 준비가 됐어요';
  if (s.n < READY_MIN) return `표본 ${s.n}/${READY_MIN}건 — 더 지켜봐요`;
  if (s.wasteRate > READY_WASTE) return '안 쓰는 초안이 많아요 — 고를 기준을 다듬어야 해요';
  return '고쳐 보내는 일이 많아요 — 말투·내용을 더 배워야 해요';
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
export { pct };
