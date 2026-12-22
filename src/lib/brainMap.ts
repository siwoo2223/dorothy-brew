// Leo-Brain 지도: 위키 페이지마다 제목·소제목·본문을 한 번 읽어 폰에 저장해 두고, 찾을 때 드라이브를 부르지 않고 이 지도에서 찾는다.
// 페이지가 고쳐졌는지는 드라이브의 수정 시각(modifiedTime)으로 알고, 바뀐 페이지만 다시 읽는다.
// 이 파일은 순수 로직만(저장·드라이브 호출은 brain.ts).

export type MapPage = {
  path: string;
  id: string;
  /** 드라이브 수정 시각 — 다르면 다시 읽는다. */
  modified: string;
  title: string;
  headings: string[];
  /** 본문(앞쪽 설정 줄 뺀 것, PAGE_MAX 자까지). */
  text: string;
  /** 페이지 앞 설정의 aliases·tags (옵시디언 다른 이름). */
  aliases?: string[];
  /** AI가 붙인 비슷한 뜻 낱말(동의어·줄임말·영어·타갈로그 표기). */
  words?: string[];
  /** words 를 만들 때의 modified — 페이지가 바뀌면 다시 만든다. */
  wordsFor?: string;
};

export type BrainMap = { rootId: string; builtAt: number; pages: Record<string, MapPage>; v?: number };

/** 지도 형식 번호 — 바꾸면 폰에 저장된 옛 지도를 버리고 한 번 새로 만든다. 2: aliases·AI 낱말 추가. */
export const MAP_VERSION = 2;

export type MapFile = { path: string; id: string; modifiedTime?: string };

export type MapHit = { path: string; score: number; matched: number; lines: string[] };

/** 한 페이지에서 지도에 넣을 본문 최대 길이. 위키 페이지는 대개 1~2천 자라 거의 다 들어간다. */
export const PAGE_MAX = 6000;

/**
 * 지도에 넣을 파일: wiki/ 아래 .md (백업·옵시디언 폴더는 목록 단계에서 이미 빠짐).
 * raw/ 원본은 크고 자주 바뀌어 넣지 않는다. wiki/log.md 는 도로시가 일할 때마다 한 줄씩 늘어서 뺀다.
 */
export function isMapTarget(path: string): boolean {
  return path.startsWith('wiki/') && path.endsWith('.md') && path !== 'wiki/log.md';
}

const norm = (s: string) => s.normalize('NFC').toLowerCase();
const squash = (s: string) => s.replace(/\s+/g, '');

const META = /^(type|updated|created|sources|tags|aliases|status|result|related|title):/;

/** 앞 설정(--- … ---)에서 'aliases'·'tags' 값: [a, b] 한 줄이나 '- a' 여러 줄 둘 다. */
export function frontList(front: string, key: string): string[] {
  const lines = front.split('\n');
  const i = lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
  if (i < 0) return [];
  const rest = lines[i].replace(/^[^:]*:\s*/, '').trim();
  let items: string[];
  if (rest) items = rest.replace(/^\[|\]$/g, '').split(',');
  else {
    items = [];
    for (let j = i + 1; j < lines.length && /^\s*-\s+/.test(lines[j]); j++) items.push(lines[j].replace(/^\s*-\s+/, ''));
  }
  return items.map((x) => x.trim().replace(/^["']|["']$/g, '').replace(/^#/, '')).filter(Boolean);
}

/** 페이지 원문 → 지도 한 칸. */
export function mapPage(path: string, id: string, modified: string, raw: string): MapPage {
  let body = String(raw ?? '').replace(/\r\n/g, '\n').normalize('NFC');
  // 맨 앞 --- … --- (옵시디언 속성) 은 본문에서 빼고, 다른 이름(aliases)·태그만 남긴다.
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  const aliases = fm ? [...new Set([...frontList(fm[1], 'aliases'), ...frontList(fm[1], 'tags')])].slice(0, 40) : [];
  if (fm) body = body.slice(fm[0].length);
  const lines = body.split('\n').filter((l) => !META.test(l.trim()));
  const headings = lines.filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.replace(/^#+\s*/, '').trim());
  const file = path.split('/').pop()?.replace(/\.md$/, '') ?? path;
  const title = headings[0] ?? file;
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, PAGE_MAX);
  return { path, id, modified, title, headings: headings.slice(0, 40), text, ...(aliases.length ? { aliases } : {}) };
}

/**
 * 저장용으로 나누기: 안드로이드 저장소는 값 하나가 약 2MB를 넘으면 못 읽을 수 있어, 페이지를 묶음(글자 수 maxChars 이하)으로 쪼갠다.
 * 앞머리(head)에는 묶음 개수만.
 */
export type MapHead = { rootId: string; builtAt: number; v?: number; parts: number };

export function splitMap(map: BrainMap, maxChars = 200_000): { head: MapHead; parts: string[] } {
  const parts: string[] = [];
  let cur: MapPage[] = [];
  let size = 0;
  for (const p of Object.values(map.pages)) {
    const n = JSON.stringify(p).length;
    if (cur.length && size + n > maxChars) {
      parts.push(JSON.stringify(cur));
      cur = [];
      size = 0;
    }
    cur.push(p);
    size += n;
  }
  if (cur.length) parts.push(JSON.stringify(cur));
  return { head: { rootId: map.rootId, builtAt: map.builtAt, v: map.v, parts: parts.length }, parts };
}

/** 나눈 것 다시 합치기. 묶음 하나라도 없거나 깨졌으면 null(처음부터 다시 만든다). */
export function joinMap(head: MapHead, parts: (string | null)[]): BrainMap | null {
  if (parts.length !== head.parts) return null;
  const pages: Record<string, MapPage> = {};
  for (const raw of parts) {
    if (raw == null) return null;
    try {
      for (const p of JSON.parse(raw) as MapPage[]) if (p?.path) pages[p.path] = p;
    } catch {
      return null;
    }
  }
  return { rootId: head.rootId, builtAt: head.builtAt, v: head.v, pages };
}

/** 다시 읽은 페이지에 예전 AI 낱말을 옮겨 둔다(새로 만들 때까지 찾기가 끊기지 않게). wordsFor 는 옛것이라 다시 만들 대상이 된다. */
export function keepWords(next: MapPage, old: MapPage | undefined): MapPage {
  return old?.words?.length ? { ...next, words: old.words, wordsFor: old.wordsFor } : next;
}

/** AI 낱말을 (다시) 만들어야 하는 페이지. */
export function pagesNeedingWords(map: BrainMap): MapPage[] {
  return Object.values(map.pages).filter((p) => p.wordsFor !== p.modified);
}

export const WORDS_SYSTEM = `너는 물류 회사(한국↔필리핀 수출입, KF LOGISTICS) 업무 위키의 찾기 도우미다.
페이지마다, 사장님이 이 페이지를 찾을 때 칠 만한 "페이지에 안 적힌 다른 말"을 8~15개 붙인다.
- 동의어·비슷한 말, 줄임말, 영어 표기, 필리핀(타갈로그) 표기, 거래처·사람의 다른 이름, 관련 품목·업무 이름.
- 짧은 낱말로(1~3 낱말). 페이지 제목에 이미 있는 말은 빼도 된다. 지어낸 숫자·이름 금지.
- JSON 객체만 출력: {"페이지 경로": ["말", "말", ...], ...}. 설명·코드블록 없이.`;

/** AI에 줄 페이지 묶음(제목·소제목·앞부분). */
export function wordsPrompt(pages: MapPage[]): string {
  return pages
    .map((p) => `### ${p.path}\n제목: ${p.title}\n소제목: ${p.headings.slice(1, 12).join(' / ')}\n${p.text.slice(0, 700)}`)
    .join('\n\n');
}

/** AI 답에서 {경로: [낱말]} 을 꺼낸다(모르는 경로·이상한 값은 버림). */
export function parseWords(raw: string, paths: string[]): Record<string, string[]> {
  const m = /\{[\s\S]*\}/.exec(raw ?? '');
  if (!m) return {};
  let obj: unknown;
  try {
    obj = JSON.parse(m[0]);
  } catch {
    return {};
  }
  if (!obj || typeof obj !== 'object') return {};
  const ok = new Set(paths);
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (!ok.has(k) || !Array.isArray(v)) continue;
    const words = v
      .filter((x): x is string => typeof x === 'string')
      .map((x) => x.trim().normalize('NFC'))
      .filter((x) => x.length >= 1 && x.length <= 30);
    out[k] = [...new Set(words)].slice(0, 20);
  }
  return out;
}

/**
 * 자주 쓰는 업무 말 묶음 — 찾는 말을 넓힌다(AI 낱말이 아직 없어도 통하게).
 * 한 글자 말·너무 흔한 말('배' 같은)은 넣지 않는다. 다른 페이지까지 잔뜩 걸리기 때문.
 */
export const SYNONYMS: string[][] = [
  ['수하물', '짐', 'baggage', '위탁'],
  ['무게', '중량', 'kg', '킬로'],
  ['크기', '사이즈', '규격', '치수'],
  ['단가', '가격', '운임', '요금', '비용'],
  ['어묵', '오뎅', '피쉬케이크', 'fishcake'],
  ['냉동', 'reefer', '리퍼'],
  ['드라이', 'dry', '상온'],
  ['항공', 'air', '비행기', 'cob', '핸드캐리'],
  ['해운', '선박', 'sea', '컨테이너'],
  ['통관', '세관', 'customs', '면장'],
  ['미수', '외상', '미입금'],
  ['송금', '입금', '이체'],
  ['배송', '택배', 'delivery', '라라무브'],
  ['창고', '배대지', 'warehouse'],
];

/** 찾는 말 하나 → [그 말, 비슷한 말들]. */
export function expandWord(w: string): string[] {
  const n = norm(w);
  const out = [n];
  for (const g of SYNONYMS) if (g.some((x) => norm(x) === n)) for (const x of g) if (norm(x) !== n) out.push(norm(x));
  return out;
}

/** 드라이브 파일 목록과 지도를 비교해 다시 읽을 것과 지울 것을 고른다. */
export function mapChanges(map: BrainMap | null, files: MapFile[]): { stale: MapFile[]; removed: string[] } {
  const pages = map?.pages ?? {};
  const targets = files.filter((f) => isMapTarget(f.path));
  const stale = targets.filter((f) => {
    const p = pages[f.path];
    return !p || p.id !== f.id || p.modified !== (f.modifiedTime ?? '');
  });
  const alive = new Set(targets.map((f) => f.path));
  const removed = Object.keys(pages).filter((p) => !alive.has(p));
  return { stale, removed };
}


/** 낱말 하나가 글에 있는지: 띄어쓰기가 달라도('어묵원가' ↔ '어묵 원가') 찾는다. */
function has(hay: string, hayFlat: string, w: string): boolean {
  return hay.includes(w) || hayFlat.includes(squash(w));
}

/**
 * 지도에서 찾기. 모든 낱말이 든 페이지가 먼저, 없으면 낱말이 많이 맞는 순.
 * 점수: 경로·파일 이름 5, 제목 4, 소제목·다른 이름(aliases)·AI 낱말 3, 본문 1(나온 횟수, 낱말당 최대 3).
 * 찾는 말 그대로가 안 맞으면 비슷한 말(SYNONYMS)로 보고, 그때 점수는 반.
 */
export function searchMap(map: BrainMap, words: string[], max = 8): MapHit[] {
  const ws = words.map(norm).map((w) => w.trim()).filter(Boolean);
  if (!ws.length) return [];
  const hits: MapHit[] = [];
  for (const p of Object.values(map.pages)) {
    const path = norm(p.path);
    const title = norm(p.title);
    const heads = norm(p.headings.join('\n'));
    const alias = norm([...(p.aliases ?? []), ...(p.words ?? [])].join('\n'));
    const body = norm(p.text);
    const all = `${path}\n${heads}\n${alias}\n${body}`;
    const allFlat = squash(all);
    const scoreOf = (w: string) => {
      if (!has(all, allFlat, w)) return 0;
      let s = 0;
      if (path.includes(w)) s += 5;
      if (title.includes(w)) s += 4;
      if (heads.includes(w)) s += 3;
      if (alias.includes(w) || squash(alias).includes(squash(w))) s += 3;
      return s + Math.min(3, body.split(w).length - 1) || 1;
    };
    let score = 0;
    let matched = 0;
    const lineWords: string[] = [];
    for (const w of ws) {
      const direct = scoreOf(w);
      if (direct) {
        matched++;
        score += direct;
        lineWords.push(w);
        continue;
      }
      const alt = expandWord(w).slice(1).map((x) => [x, scoreOf(x)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1])[0];
      if (!alt) continue;
      matched++;
      score += Math.ceil(alt[1] / 2);
      lineWords.push(alt[0]);
    }
    if (!matched) continue;
    hits.push({ path: p.path, score, matched, lines: pageLines(p.text, lineWords) });
  }
  const full = hits.filter((h) => h.matched === ws.length);
  const pool = full.length ? full : hits;
  const rank = (p: string) => (p.startsWith('wiki/교훈/') ? 0 : 1);
  return pool.sort((a, b) => b.matched - a.matched || b.score - a.score || rank(a.path) - rank(b.path) || a.path.localeCompare(b.path)).slice(0, max);
}

/** 낱말이 든 줄 최대 3개(없으면 첫 줄). */
function pageLines(text: string, ws: string[]): string[] {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && l !== '---');
  const hit = lines.filter((l) => {
    const n = norm(l);
    return ws.some((w) => n.includes(w) || squash(n).includes(squash(w)));
  });
  return (hit.length ? hit : lines.slice(0, 1)).slice(0, 3).map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l));
}
