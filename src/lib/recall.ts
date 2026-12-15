// 지난 대화·기억 찾기(순수 함수만 — React·저장소 없이 돌고, node로 바로 시험할 수 있다).
// 한국어는 띄어쓰기·문장부호가 들쑥날쑥하고(FROZEN17 / FROZEN 17 / frozen-17, DRY 34차 / dry34차,
// B/L: MNL-12345 / bl mnl12345) 조사가 붙는다(가나푸드에, 가나푸드는). 그래서 글자·숫자만 남기고 소문자로
// 맞춘 뒤 비교하고, 낱말 끝 조사는 떼어 본 것도 함께 찾는다.
import { roomTag } from './rooms';
import type { ChatTurn, Memory, MemorySource } from './types';

// ───────────────────────── 정규화 ─────────────────────────

/** 검색에 쓰는 글자: 숫자·영문(소문자)·라틴 확장·그리스·키릴·한글(자모 포함)·가나·한자. 나머지(공백·문장부호·이모지)는 버린다. */
const KEEP = /[0-9a-zÀ-ɏͰ-ϿЀ-ӿᄀ-ᇿ぀-ヿ㄰-㆏㐀-䶿一-鿿가-힣]/;

/** 한 글자를 검색용으로: 전각 영숫자(ＦＲＯＺＥＮ１７)는 반각으로, 대문자는 소문자로. 버릴 글자면 ''. */
function foldChar(ch: string): string {
  const c = ch.charCodeAt(0);
  const half = c >= 0xff01 && c <= 0xff5e ? String.fromCharCode(c - 0xfee0) : ch;
  const low = half.toLowerCase();
  return low.length === 1 && KEEP.test(low) ? low : '';
}

/** 검색용 글자열과, 그 글자마다 원문에서의 위치(스니펫을 원문에서 자르려고). */
export function normalizeWithMap(s: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  const text = String(s ?? '');
  for (let i = 0; i < text.length; i++) {
    const f = foldChar(text[i]);
    if (!f) continue;
    norm += f;
    map.push(i);
  }
  return { norm, map };
}

export function normalize(s: string): string {
  return normalizeWithMap(s).norm;
}

// 낱말 끝에 붙는 조사(긴 것부터). 떼고 남은 게 두 글자 이상일 때만 뗀 것도 찾는다.
const PARTICLES = [
  '에서는', '에게서', '한테서', '으로는', '이라고', '이랑은', '라고', '에서', '에게', '한테', '께서', '으로', '까지', '부터', '처럼', '보다', '이랑',
  '은', '는', '이', '가', '을', '를', '에', '의', '도', '로', '와', '과', '랑', '만', '요',
];

/** 찾을 낱말 하나의 후보들(그대로 + 조사 뗀 것). */
export function termVariants(term: string): string[] {
  const t = normalize(term);
  if (!t) return [];
  const out = [t];
  for (const p of PARTICLES) {
    if (t.length - p.length >= 2 && t.endsWith(p)) {
      out.push(t.slice(0, -p.length));
      break;
    }
  }
  return out;
}

export type Query = {
  /** 띄어쓰기를 다 뺀 통째 문구(FROZEN 17 → frozen17). */
  phrase: string[];
  /** 낱말별 후보(하나라도 맞으면 그 낱말은 맞음). */
  terms: string[][];
};

export function parseQuery(keyword: string): Query | null {
  const words = String(keyword ?? '')
    .split(/[\s,·/|]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  const terms = words.map(termVariants).filter((v) => v.length > 0);
  if (!terms.length) return null;
  const whole = termVariants(String(keyword ?? ''));
  return { phrase: whole, terms };
}

/** 정규화한 글에서 이 검색어가 어디 맞는지(처음 맞은 곳). 통째 문구가 맞으면 점수가 높다. 안 맞으면 null. */
export function matchQuery(norm: string, q: Query): { score: number; at: number; len: number } | null {
  for (const p of q.phrase) {
    const at = norm.indexOf(p);
    if (at >= 0) return { score: 10 + q.terms.length, at, len: p.length };
  }
  let first = -1;
  let firstLen = 0;
  for (const variants of q.terms) {
    let hit = -1;
    let len = 0;
    for (const v of variants) {
      const at = norm.indexOf(v);
      if (at >= 0) {
        hit = at;
        len = v.length;
        break;
      }
    }
    if (hit < 0) return null;
    if (first < 0 || hit < first) {
      first = hit;
      firstLen = len;
    }
  }
  return { score: 5 + q.terms.length, at: first, len: firstLen };
}

// ───────────────────────── 마닐라 날짜(고정 +8시간: 마닐라는 서머타임이 없다) ─────────────────────────

const MANILA_MS = 8 * 60 * 60 * 1000;
const WD = ['일', '월', '화', '수', '목', '금', '토'];

function manilaParts(iso: string): { y: number; m: number; d: number; wd: number; h: number; min: number } | null {
  const ms = Date.parse(String(iso ?? ''));
  if (Number.isNaN(ms)) return null;
  const x = new Date(ms + MANILA_MS);
  return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate(), wd: x.getUTCDay(), h: x.getUTCHours(), min: x.getUTCMinutes() };
}

/** 마닐라 날짜 'YYYY-MM-DD'(못 읽으면 ''). */
export function manilaYmd(iso: string): string {
  const p = manilaParts(iso);
  if (!p) return '';
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** '11월 20일' (올해가 아니면 '2025년 11월 20일'). now는 시험용. */
export function dayLabel(iso: string, now: number = Date.now()): string {
  const p = manilaParts(iso);
  if (!p) return '';
  const cur = new Date(now + MANILA_MS).getUTCFullYear();
  return `${p.y !== cur ? `${p.y}년 ` : ''}${p.m}월 ${p.d}일`;
}

/** '11월 20일(목) 오후 3:12'. */
export function whenLabel(iso: string, now: number = Date.now()): string {
  const p = manilaParts(iso);
  if (!p) return '날짜 모름';
  const ampm = p.h < 12 ? '오전' : '오후';
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${dayLabel(iso, now)}(${WD[p.wd]}) ${ampm} ${h12}:${String(p.min).padStart(2, '0')}`;
}

// ───────────────────────── 대화 찾기 ─────────────────────────

/** 출처 링크: 답에 [11월 20일 대화](turn:ID)로 넣으면 탭해서 그 대화로 간다. */
export const TURN_LINK = 'turn:';
export function turnIdFromUrl(url: string): string | null {
  const s = String(url ?? '').trim();
  if (!s.startsWith(TURN_LINK)) return null;
  const id = s.slice(TURN_LINK.length).trim();
  return /^[\w-]{3,64}$/.test(id) ? id : null;
}

const oneLine = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** 원문에서 맞은 곳 앞뒤를 잘라 한 줄로. */
export function snippetAround(text: string, at: number, len: number, before = 40, after = 90): string {
  const src = String(text ?? '');
  const start = Math.max(0, at - before);
  const end = Math.min(src.length, at + Math.max(len, 1) + after);
  return `${start > 0 ? '…' : ''}${oneLine(src.slice(start, end))}${end < src.length ? '…' : ''}`;
}

export type TurnHit = { turn: ChatTurn; index: number; score: number; snippet: string };

export type ChatSearch = {
  keyword?: string | null;
  /** 마닐라 날짜 YYYY-MM-DD(포함). */
  from?: string | null;
  to?: string | null;
  limit?: number;
};

const ymdOk = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

/** 같은 id는 한 번만(뒤에 온 것이 이김), 날짜순으로. 보관함 + 지금 대화를 합칠 때. */
export function mergeTurns(...lists: ChatTurn[][]): ChatTurn[] {
  const byId = new Map<string, ChatTurn>();
  for (const list of lists) for (const t of list ?? []) if (t && typeof t.id === 'string' && typeof t.text === 'string') byId.set(t.id, t);
  return [...byId.values()].sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
}

/**
 * 대화 턴들에서 찾는다. keyword가 있으면 맞는 턴(점수 → 최근 순), 없고 날짜만 있으면 그 기간 턴(시간 순).
 * turns는 오래된 것 → 최신 순이어야 한다(앞뒤 턴을 문맥으로 붙이려고).
 */
export function searchTurns(turns: ChatTurn[], opts: ChatSearch): { hits: TurnHit[]; total: number; matched: number } {
  const from = ymdOk(opts.from);
  const to = ymdOk(opts.to);
  const q = opts.keyword ? parseQuery(opts.keyword) : null;
  const limit = Math.min(Math.max(Math.trunc(Number(opts.limit) || 0) || (q ? 12 : 40), 1), 60);
  const all: TurnHit[] = [];
  turns.forEach((turn, index) => {
    if (!turn || typeof turn.text !== 'string') return;
    if (from || to) {
      const day = manilaYmd(turn.createdAt);
      if (!day || (from && day < from) || (to && day > to)) return;
    }
    if (!q) {
      all.push({ turn, index, score: 0, snippet: snippetAround(turn.text, 0, 0, 0, 160) });
      return;
    }
    const { norm, map } = normalizeWithMap(turn.text);
    const m = matchQuery(norm, q);
    if (!m) return;
    const at = map[m.at] ?? 0;
    const endChar = map[Math.min(m.at + m.len - 1, map.length - 1)] ?? at;
    all.push({ turn, index, score: m.score, snippet: snippetAround(turn.text, at, endChar - at + 1) });
  });
  if (!q) return { hits: all.slice(-limit), total: turns.length, matched: all.length };
  all.sort((a, b) => b.score - a.score || String(b.turn.createdAt ?? '').localeCompare(String(a.turn.createdAt ?? '')));
  return { hits: all.slice(0, limit), total: turns.length, matched: all.length };
}

const who = (t: ChatTurn) => (t.role === 'user' ? '사장' : '도로시');

/** search_chat 도구 결과(모델이 읽을 글). 날짜·턴 id가 붙어 '11월 20일 대화에서'처럼 밝힐 수 있다. */
export function formatChatSearch(turns: ChatTurn[], opts: ChatSearch, now: number = Date.now()): string {
  const kw = oneLine(opts.keyword ?? '');
  if (!kw && !ymdOk(opts.from) && !ymdOk(opts.to)) return '찾을 말(keyword)이나 날짜(from/to)를 주세요.';
  const { hits, total, matched } = searchTurns(turns, opts);
  const range = [ymdOk(opts.from), ymdOk(opts.to)].some(Boolean) ? ` · 기간 ${ymdOk(opts.from) || '처음'} ~ ${ymdOk(opts.to) || '지금'}` : '';
  if (!hits.length) {
    return `지난 대화 ${total}턴에서 ${kw ? `"${kw}"` : '그 기간 대화'}를 찾지 못했어요${range}. 대화에 없던 일은 지어내지 말고, 못 찾았다고 말하세요(다른 낱말로 한 번 더 찾아봐도 돼요).`;
  }
  const lines: string[] = [];
  let budget = 7000;
  for (const h of hits) {
    const body = h.turn.text.length > 600 && !kw ? `${oneLine(h.turn.text).slice(0, 160)}…` : h.snippet;
    let line = `- [turn:${h.turn.id}] ${whenLabel(h.turn.createdAt, now)} · ${roomTag(h.turn)}${who(h.turn)}: "${body}"`;
    if (kw) {
      // 묻고 답한 짝을 함께 보이게: 사장 말이면 바로 뒤 도로시 답, 도로시 답이면 바로 앞 사장 말(같은 대화방 안에서만).
      const pair = h.turn.role === 'user' ? turns[h.index + 1] : turns[h.index - 1];
      if (pair && pair.role !== h.turn.role && typeof pair.text === 'string' && (pair.room ?? 'main') === (h.turn.room ?? 'main')) {
        line += `\n  ↳ ${who(pair)}: "${oneLine(pair.text).slice(0, h.turn.role === 'user' ? 160 : 90)}${oneLine(pair.text).length > (h.turn.role === 'user' ? 160 : 90) ? '…' : ''}"`;
      }
    }
    if (budget - line.length < 0) break;
    budget -= line.length;
    lines.push(line);
  }
  const head = kw
    ? `지난 대화 ${total}턴 중 "${kw}" ${matched}건${matched > lines.length ? ` (잘 맞는 ${lines.length}건만, 최근 것부터)` : ''}${range}:`
    : `그 기간 대화 ${matched}턴${matched > lines.length ? ` (마지막 ${lines.length}턴만)` : ''}${range}:`;
  return (
    `${head}\n${lines.join('\n')}\n` +
    `(근거로 쓸 때는 날짜를 밝혀 "11월 20일 대화에서 …"처럼 말하고, 그 턴의 id로 [11월 20일 대화](turn:ID) 링크를 붙이세요. 여기 없는 내용은 지어내지 마세요.)`
  );
}

// ───────────────────────── 기억 찾기 · 출처 ─────────────────────────

/** 기억 내용 비교용 열쇠(띄어쓰기·문장부호·대소문자 무시). */
export const memoryKey = (content: string) => normalize(content);

function sourceOf(m: { source?: unknown }): MemorySource | null {
  const s = m?.source as MemorySource | undefined;
  if (!s || typeof s !== 'object' || (s.kind !== 'said' && s.kind !== 'inferred' && s.kind !== 'import')) return null;
  return s;
}

/** 이 기억이 어느 대화 턴에서 나왔는지(탭해서 그 대화로 갈 수 있으면). */
export function memoryTurnRef(m: { source?: unknown }): string | null {
  const s = sourceOf(m);
  return s && s.kind === 'said' && typeof s.ref === 'string' && s.ref && s.ref !== 'manual' ? s.ref : null;
}

/** 기억 화면·검색 결과에 붙이는 출처 한 줄. 출처가 없는 옛 기억은 '예전 기억'. */
export function memorySourceLabel(m: { source?: unknown; createdAt?: string }, now: number = Date.now()): string {
  const s = sourceOf(m);
  if (!s) return '예전 기억';
  const day = dayLabel(s.at || m.createdAt || '', now);
  if (s.kind === 'import') return day ? `${day} · 가져온 기억` : '가져온 기억';
  if (s.kind === 'inferred') return day ? `${day} · 도로시가 알아냄(사장님 확인)` : '도로시가 알아냄(사장님 확인)';
  if (s.ref === 'manual') return day ? `${day} · 직접 적음` : '직접 적음';
  return day ? `${day} 대화에서` : '대화에서';
}

/** search_memory: 모든 기억(맥락에 다 못 싣는 옛 기억까지)에서 찾는다. */
export function searchMemories(memories: Memory[], keyword: string | null | undefined): Memory[] {
  const list = (memories ?? []).filter((m) => m && typeof m.content === 'string');
  const q = keyword ? parseQuery(keyword) : null;
  if (!q) return list;
  const scored: { m: Memory; score: number }[] = [];
  for (const m of list) {
    const hit = matchQuery(normalize(`${m.category ?? ''} ${m.content}`), q);
    if (hit) scored.push({ m, score: hit.score });
  }
  return scored.sort((a, b) => b.score - a.score || String(b.m.createdAt ?? '').localeCompare(String(a.m.createdAt ?? ''))).map((x) => x.m);
}

export function formatMemorySearch(memories: Memory[], keyword: string | null | undefined, now: number = Date.now()): string {
  const all = (memories ?? []).filter((m) => m && typeof m.content === 'string');
  const kw = oneLine(keyword ?? '');
  const hits = searchMemories(all, kw || null);
  if (!all.length) return '저장된 기억이 하나도 없어요.';
  if (!hits.length) return `기억 ${all.length}개 중 "${kw}"에 맞는 게 없어요. 기억에 없는 사실은 지어내지 마세요(지난 대화는 search_chat으로 찾을 수 있어요).`;
  const shown = kw ? hits.slice(0, 40) : hits.slice(-80);
  const line = (m: Memory) => {
    const ref = memoryTurnRef(m);
    return `- [${m.id}] (${m.category || '기타'}) ${m.content} — ${memorySourceLabel(m, now)}${ref ? ` [turn:${ref}]` : ''}`;
  };
  const head = kw ? `기억 ${all.length}개 중 "${kw}" ${hits.length}개${hits.length > shown.length ? ` (잘 맞는 ${shown.length}개만)` : ''}:` : `기억 ${all.length}개${all.length > shown.length ? ` (최근 ${shown.length}개만)` : ''}:`;
  return `${head}\n${shown.map(line).join('\n')}`;
}

// ───────────────────────── 이번 말은 기억하지 않기 · 직접 기억 부탁 ─────────────────────────

/** "이건 기억하지 마", "저장하지 말아줘", "기억 안 해도 돼" … → 이번 턴은 기억에 쓰지 않는다. */
const NO_MEMORY = /(기억|저장|메모|기록)\s*(은|는|도)?\s*(하지|하진|하지는|해두지|해\s*두지|해놓지|해\s*놓지)\s*(마|말|않아도|않으셔도)|(기억|저장|메모)\s*(은|는|도)?\s*안\s*해도|(don'?t|do\s+not)\s+(remember|save|store)|off\s+the\s+record/i;

export function wantsNoMemory(text: string): boolean {
  return NO_MEMORY.test(String(text ?? ''));
}

/** 사장님이 직접 "기억해(둬/줘)", "잊지 마", "저장해 둬"라고 했는지. (밖에서 온 글을 본 턴이라도 바로 기억해도 되는 경우) */
const EXPLICIT = /기억\s*해\s*(둬|줘|놔|두|놓|주|라|요|$|[.!~\s])|잊지\s*(마|말)|저장\s*해\s*(둬|줘|놔|두|주)|메모\s*해\s*(둬|줘|놔|두|주)|\bremember\s+(this|that|it)\b/i;

export function asksToRemember(text: string): boolean {
  const s = String(text ?? '');
  return !wantsNoMemory(s) && EXPLICIT.test(s);
}
