/**
 * 서버(Gemini) 받아쓰기 결과를 받아들여도 되는지 판단한다.
 *
 * 문제였던 것: 소리가 거의 없는 녹음을 서버로 보내면, Gemini가 '자주 쓰는 용어' 힌트(손팀장·면장·미수금…)로
 * 그럴듯한 지시 문장을 통째로 지어냈고, 앱은 폰이 아무것도 못 들었어도 그 문장을 보냈다.
 *
 * 규칙: 폰 인식 초안(phone)이 있어야만 서버 결과를 쓴다. 서버 결과는 초안을 '고친' 것이어야 하므로
 * 길이가 비슷하고(지어낸 말이 붙거나, 녹음이 잘려 앞부분이 빠지지 않고) 글자 구성이 충분히 겹쳐야 한다.
 * 조건을 못 맞추면 null → 호출측은 폰 초안을 그대로 쓴다.
 */
export function acceptRefinement(phone: string, server: string): string | null {
  const p = norm(phone);
  const s = norm(server);
  if (!p || !s) return null;
  if (s === p) return server.trim();
  // 지어낸 말이 길게 붙었거나(2배+), 녹음 파일이 잘려 내용이 크게 빠졌으면(60% 미만) 버린다.
  if (s.length > p.length * 2 + 8) return null;
  if (s.length < p.length * 0.6) return null;
  return dice(p, s) >= 0.35 ? server.trim() : null;
}

/** 비교용: 공백·문장부호를 지우고 소문자로. 한글 음절은 그대로 둔다. */
function norm(t: string): string {
  return (t || '').toLowerCase().replace(/[\s.,!?~·…"'“”‘’()\[\]{}:;\-_/\\]+/g, '');
}

/** 글자 두 개씩 묶은 조각(bigram)의 겹침 정도(0~1). 한 글자뿐이면 글자 일치로 본다. */
function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const grams = (x: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < x.length - 1; i++) {
      const g = x.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const A = grams(a);
  const B = grams(b);
  let overlap = 0;
  A.forEach((n, g) => {
    overlap += Math.min(n, B.get(g) ?? 0);
  });
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

// ── 물음표 붙이기 ────────────────────────────────────────────────────────────
// 폰 인식기는 한국어 질문 끝에 '?'를 자주 빠뜨린다("물음표 같은 내용도 인식을 못하고").
// 확실한 질문 어미일 때만 붙인다: 애매하면 그대로 둔다(사장님이 입력칸에서 고칠 수 있다).

const WH_WORDS = ['언제', '어디', '어디서', '어디로', '뭐', '뭘', '무엇', '무슨', '왜', '어떻게', '어떤', '몇', '누가', '누구', '얼마', '얼마나', '어느'];
// 의문사 뒤에 붙어도 되는 조사(‘어떻게든’·‘뭐든’처럼 질문이 아닌 꼴은 뺀다).
const WH_TAILS = ['', '을', '를', '이', '가', '에', '에서', '로', '으로', '까지', '부터', '도', '는', '은', '의', '야', '이야', '예요', '이에요', '에요', '지', '쯤', '랑', '하고', '한테'];
// 의문사가 있을 때 질문으로 볼 반말·존댓말 끝(명령·부탁 꼴은 아래에서 뺀다).
const WH_ENDINGS = /(어|아|야|요|지|니|나|래|돼|해|냐|까|데)$/;
const REQUEST_ENDINGS = /(줘|줘요|주세요|세요|십시오|하자|해라|봐라|해봐|봐|라)$/;

function stripPunct(word: string): string {
  return word.replace(/^[\s"'“”‘’(\[]+|[\s.,!?~…"'“”‘’)\]]+$/g, '');
}

/** 한글 음절의 받침 번호(없으면 0, 한글이 아니면 -1). ㄴ=4, ㅂ=17. */
function finalOf(ch: string | undefined): number {
  if (!ch) return -1;
  const code = ch.charCodeAt(0) - 0xac00;
  return code >= 0 && code < 11172 ? code % 28 : -1;
}

/** 어미만 봐도 질문인 꼴: ~할까(요), ~습니까/ㅂ니까, ~나요, ~냐, ~인가(요)·~는가(요)·~그런가. */
function clearQuestionEnding(last: string): boolean {
  // '됩니까'는 질문, '바쁘니까'(~때문에)는 아니다: '니' 앞 글자 받침이 ㅂ일 때만.
  if (/니까$/.test(last)) return finalOf(last[last.length - 3]) === 17;
  if (/까요?$/.test(last)) return true;
  if (/나요$/.test(last)) return !/만나요$/.test(last); // '만나요'는 질문이 아니다
  if (/냐$/.test(last)) return true;
  // '인가요·는가·그런가요': '가' 앞 글자 받침이 ㄴ일 때만('지금 가요'는 아님).
  const m = /가요?$/.exec(last);
  return !!m && finalOf(last[m.index - 1]) === 4;
}

function isWhToken(token: string): boolean {
  return WH_WORDS.some((w) => token.startsWith(w) && WH_TAILS.includes(token.slice(w.length)));
}

// 의문사처럼 생겼지만 질문이 아닌 짝: '얼마 전에', '뭐 그냥'.
const NOT_WH_NEXT: Record<string, string[]> = {
  얼마: ['전', '전에', '후', '후에', '뒤', '뒤에', '동안', '안', '안에'],
  뭐: ['그냥', '괜찮아', '별로', '좋아', '됐어', '이제', '다'],
};

function hasWhWord(words: string[]): boolean {
  return words.some((w, i) => isWhToken(w) && !(NOT_WH_NEXT[w] ?? []).includes(words[i + 1] ?? ''));
}

/** 한 문장(마침표 등으로 나눈 조각)이 질문으로 보이는지. */
function looksLikeQuestion(sentence: string): boolean {
  const words = sentence.split(/\s+/).map(stripPunct).filter(Boolean);
  if (!words.length) return false;
  const last = words[words.length - 1];
  if (!/[가-힣]$/.test(last)) return false;
  if (clearQuestionEnding(last)) return true;
  if (REQUEST_ENDINGS.test(last) || !WH_ENDINGS.test(last)) return false;
  // "몇 시에 오는지 확인해"처럼 간접 질문 + 지시는 질문이 아니다.
  if (words.slice(0, -1).some((w) => /지$/.test(w))) return false;
  return hasWhWord(words);
}

/** 받아쓴 글에서 질문으로 보이는 문장 끝에 '?'를 붙인다(이미 ?·!가 있으면 그대로). */
export function addQuestionMarks(text: string): string {
  const src = (text || '').trim();
  if (!src) return src;
  // 문장 단위로 자른다: 끝 문장부호(있으면)까지 한 조각.
  const parts = src.match(/[^.!?。]+[.!?。]*/g) ?? [src];
  return parts
    .map((part) => {
      const m = /^(.*?)([.!?。]*)(\s*)$/.exec(part);
      if (!m) return part;
      const [, body, punct, space] = m;
      if (punct.includes('?') || punct.includes('!')) return part;
      if (!looksLikeQuestion(body)) return part;
      return `${body.replace(/\s+$/, '')}?${space}`;
    })
    .join('')
    .trim();
}

// ── 사장님이 고친 단어 찾기 ─────────────────────────────────────────────────────
// 받아쓰기로 입력칸에 들어간 글(phone)과 실제로 보낸 글(sent)을 단어 단위로 맞춰 보고,
// 한 단어(또는 두 단어)를 다른 단어로 바꾼 곳만 '고친 단어'로 돌려준다. 단어를 더하거나 지운 것,
// 띄어쓰기·문장부호만 바꾼 것, 문장을 통째로 다시 쓴 것은 고친 게 아니므로 무시한다.

export type Correction = { from: string; to: string };

// 둘 다 같은 조사로 끝나면 떼어 낸다(차량을→출항을 = 차량→출항). 긴 것부터 본다.
const PARTICLES = ['에서는', '에게서', '으로는', '이라고', '한테서', '라고', '에서', '에게', '한테', '께서', '으로', '까지', '부터', '이랑', '처럼', '보다', '하고', '은', '는', '이', '가', '을', '를', '에', '로', '와', '과', '랑', '도', '만', '의', '요'];

function tokenKey(word: string): string {
  return stripPunct(word).toLowerCase();
}

function squash(text: string): string {
  return text.toLowerCase().replace(/[\s.,!?~…"'“”‘’()\[\]{}:;\-_/\\]+/g, '');
}

function stripSharedParticle(from: string, to: string): Correction {
  for (const p of PARTICLES) {
    if (from.endsWith(p) && to.endsWith(p)) {
      const f = from.slice(0, -p.length).trim();
      const t = to.slice(0, -p.length).trim();
      if (f && squash(t).length >= 2) return { from: f, to: t };
      break;
    }
  }
  return { from, to };
}

function usableWord(word: string): boolean {
  const s = squash(word);
  if (s.length < 2 || s.length > 20) return false;
  if (/\d/.test(s)) return false; // 숫자(시간·금액)는 단어장에 넣지 않는다
  return /[가-힣a-z]/.test(s);
}

export function correctionPairs(phone: string, sent: string): Correction[] {
  const a = (phone || '').split(/\s+/).filter(Boolean);
  const b = (sent || '').split(/\s+/).filter(Boolean);
  if (!a.length || !b.length || a.length > 150 || b.length > 150) return [];
  const ka = a.map(tokenKey);
  const kb = b.map(tokenKey);
  // 최장 공통 부분열(LCS)로 단어를 맞춘다.
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = ka[i] === kb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  // 맞춘 단어 사이의 빈칸(지운 단어들 ↔ 넣은 단어들)을 모은다.
  const gaps: { dels: string[]; ins: string[] }[] = [];
  let i = 0;
  let j = 0;
  let cur = { dels: [] as string[], ins: [] as string[] };
  const flush = () => {
    if (cur.dels.length || cur.ins.length) gaps.push(cur);
    cur = { dels: [], ins: [] };
  };
  while (i < n || j < m) {
    if (i < n && j < m && ka[i] === kb[j]) {
      flush();
      i++;
      j++;
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) {
      cur.ins.push(b[j++]);
    } else {
      cur.dels.push(a[i++]);
    }
  }
  flush();
  // 너무 많이 바뀌었으면 고친 게 아니라 새로 쓴 것이다.
  const removed = gaps.reduce((s, g) => s + g.dels.length, 0);
  if (removed > Math.max(2, Math.ceil(n * 0.5)) || gaps.length > 4) return [];
  const out: Correction[] = [];
  for (const g of gaps) {
    if (!g.dels.length || !g.ins.length || g.dels.length > 2 || g.ins.length > 2) continue;
    const from = g.dels.map(stripPunct).join(' ').trim();
    const to = g.ins.map(stripPunct).join(' ').trim();
    if (!from || !to || squash(from) === squash(to)) continue; // 띄어쓰기·문장부호만 바꿈
    const pair = stripSharedParticle(from, to);
    if (!usableWord(pair.to)) continue;
    if (!out.some((o) => o.from === pair.from && o.to === pair.to)) out.push(pair);
  }
  return out.slice(0, 3);
}

// ── 받아쓰기 조각 합치기 ───────────────────────────────────────────────────────
// 인식기는 말을 '확정된 문장(finals)'과 '아직 확정 안 된 지금 문장(partial)'으로 준다. 인식기가 멈추거나
// 끝날 때 partial을 버리면 마지막 말이 빠진다(삼성 폰은 확정 없이 끝나기도 한다).

/** 확정 안 된 지금 문장을 확정 목록 끝에 넣은 새 목록(비어 있거나 공백뿐이면 그대로). */
export function flushPartial(finals: readonly string[], partial: string): string[] {
  const p = (partial ?? '').trim();
  return p ? [...finals, p] : [...finals];
}

/** 모은 문장을 한 줄로: 질문 어미에는 '?'를 붙이고 공백을 하나로. */
export function joinFinals(finals: readonly string[]): string {
  return finals.map(addQuestionMarks).join(' ').replace(/\s+/g, ' ').trim();
}

// ── 소리 내어 읽기 나누기 ───────────────────────────────────────────────────────
// 안드로이드 폰 TTS는 한 번에 약 4000자까지만 읽는다. 그보다 길면 오류만 나고 '끝났다'는 신호가 오지 않아
// '■ 그만'이 화면에 남았다. 그래서 문장·줄 끝에서 나눠 차례로 읽는다.

/** 글을 max 글자 이하 조각으로 나눈다(줄바꿈이나 문장 끝에서, 없으면 띄어쓰기에서, 그래도 없으면 그 자리에서). */
export function chunkSpeech(text: string, max = 3900): string[] {
  const limit = Math.max(20, Math.floor(max));
  const out: string[] = [];
  let rest = (text ?? '').trim();
  while (rest.length > limit) {
    const win = rest.slice(0, limit + 1);
    let cut = win.lastIndexOf('\n');
    const end = /[.!?…。](?=\s)/g;
    for (let m = end.exec(win); m; m = end.exec(win)) cut = Math.max(cut, m.index + 1);
    if (cut < limit * 0.3) {
      const sp = win.lastIndexOf(' ');
      cut = sp >= limit * 0.3 ? sp : limit;
    }
    cut = Math.min(cut, limit);
    const head = rest.slice(0, cut).trim();
    if (head) out.push(head);
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}
