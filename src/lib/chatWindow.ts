/**
 * 대화 화면에 그릴 범위(창)와 저장된 대화 정리. react-native를 쓰지 않는 순수 함수라 node 테스트로 확인한다.
 *
 * 대화 목록은 다 그리는 ScrollView(빌드 305)라, 오래된 말은 접어 두고 최근 것만 그린다.
 * - 접힌 창은 '첫 줄 id(cutoffId)'에 고정한다: 새 말이 아래에 붙어도 맨 위 말이 빠지지 않는다
 *   (예전처럼 '최근 20개'로 미끄러지면 말이 하나 붙을 때마다 맨 위가 빠져 화면이 튀고 맨 아래를 놓쳤다).
 * - '이전 대화 더 보기'는 30개씩만 더 펼친다(한 번에 300개를 그리면 폰이 멈칫한다).
 */
import type { ChatTurn } from './types';

/** 이보다 많으면 오래된 말을 접는다. */
export const COLLAPSE_AFTER = 14;
/** 접었을 때 기본으로 그리는 최근 말 수. */
export const VISIBLE_RECENT = 10;
/** '이전 대화 더 보기' 한 번에 더 펼치는 수. */
export const GROW_STEP = 10;
/** 찾아간 말 위로 같이 그려 둘 말 수. */
const TARGET_MARGIN = 5;

/**
 * 그릴 첫 말의 순서(0이면 전부). shown = 최소한 그릴 최근 말 수. cutoffId가 아직 대화에 있으면
 * 그 말보다 아래로는 접지 않는다(말이 붙어도 창이 미끄러지지 않게).
 */
export function windowStart(chatLen: number, shown: number, cutoffId: string | null, ids: readonly string[]): number {
  if (chatLen <= COLLAPSE_AFTER) return 0;
  const slide = Math.max(0, chatLen - Math.max(1, shown));
  if (cutoffId) {
    const c = ids.indexOf(cutoffId);
    if (c >= 0) return Math.min(c, slide);
  }
  return slide;
}

/** '이전 대화 더 보기': 지금 그리는 수에서 step만큼 더. */
export function growWindow(shown: number, step = GROW_STEP): number {
  return Math.max(VISIBLE_RECENT, shown) + step;
}

/** idx번째 말로 찾아갈 때 필요한 shown(그 말 위로 몇 개 더 포함). 기본보다 작아지지 않는다. */
export function windowForTarget(chatLen: number, idx: number): number {
  return Math.max(VISIBLE_RECENT, chatLen - idx + TARGET_MARGIN);
}

/** 접혀서 안 그리는 말 수(알약 버튼에 보여 준다). */
export function hiddenCount(chatLen: number, shown: number = VISIBLE_RECENT, cutoffId: string | null = null, ids: readonly string[] = []): number {
  return windowStart(chatLen, shown, cutoffId, ids);
}

/** 그려야 할 말 중 아직 자리를 못 잡은(onLayout이 안 온) 말 수. 자체 점검용. */
export function missingRows(visibleIds: readonly string[], laidOut: ReadonlySet<string>): number {
  let n = 0;
  for (const id of visibleIds) if (!laidOut.has(id)) n++;
  return n;
}

/**
 * 저장소에서 읽은 대화를 화면이 그릴 수 있는 모양으로: 객체이고, id가 글자이고, role이 user·assistant인 것만 남기고,
 * text는 늘 글자로 바꾼다(글이 없거나 숫자인 말 하나 때문에 화면 전체가 오류 화면이 되던 문제).
 */
export function sanitizeChat(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatTurn[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const t = x as Record<string, unknown>;
    if (typeof t.id !== 'string' || !t.id) continue;
    if (t.role !== 'user' && t.role !== 'assistant') continue;
    const text = typeof t.text === 'string' ? t.text : String(t.text ?? '');
    const createdAt = typeof t.createdAt === 'string' ? t.createdAt : '';
    const turn: ChatTurn = { ...(t as unknown as ChatTurn), text, createdAt };
    // 인용(답장)도 글자가 아니면 뺀다(말풍선 안 인용 줄이 그리다 멈추지 않게).
    const r = t.replyTo as Record<string, unknown> | undefined;
    if (r !== undefined && !(r && typeof r === 'object' && typeof r.text === 'string' && (r.role === 'user' || r.role === 'assistant'))) delete turn.replyTo;
    out.push(turn);
  }
  return out;
}
