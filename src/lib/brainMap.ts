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
};

export type BrainMap = { rootId: string; builtAt: number; pages: Record<string, MapPage> };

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

const META = /^(type|updated|created|sources|tags|aliases|status|result|related|title):/;

/** 페이지 원문 → 지도 한 칸. */
export function mapPage(path: string, id: string, modified: string, raw: string): MapPage {
  let body = String(raw ?? '').replace(/\r\n/g, '\n').normalize('NFC');
  // 맨 앞 --- … --- (옵시디언 속성) 은 뺀다.
  body = body.replace(/^---\n[\s\S]*?\n---\n?/, '');
  const lines = body.split('\n').filter((l) => !META.test(l.trim()));
  const headings = lines.filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.replace(/^#+\s*/, '').trim());
  const file = path.split('/').pop()?.replace(/\.md$/, '') ?? path;
  const title = headings[0] ?? file;
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, PAGE_MAX);
  return { path, id, modified, title, headings: headings.slice(0, 40), text };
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

const norm = (s: string) => s.normalize('NFC').toLowerCase();
const squash = (s: string) => s.replace(/\s+/g, '');

/** 낱말 하나가 글에 있는지: 띄어쓰기가 달라도('어묵원가' ↔ '어묵 원가') 찾는다. */
function has(hay: string, hayFlat: string, w: string): boolean {
  return hay.includes(w) || hayFlat.includes(squash(w));
}

/**
 * 지도에서 찾기. 모든 낱말이 든 페이지가 먼저, 없으면 낱말이 많이 맞는 순.
 * 점수: 경로·파일 이름 5, 제목 4, 소제목 3, 본문 1(나온 횟수, 낱말당 최대 3).
 */
export function searchMap(map: BrainMap, words: string[], max = 8): MapHit[] {
  const ws = words.map(norm).map((w) => w.trim()).filter(Boolean);
  if (!ws.length) return [];
  const hits: MapHit[] = [];
  for (const p of Object.values(map.pages)) {
    const path = norm(p.path);
    const title = norm(p.title);
    const heads = norm(p.headings.join('\n'));
    const body = norm(p.text);
    const all = `${path}\n${heads}\n${body}`;
    const allFlat = squash(all);
    let score = 0;
    let matched = 0;
    for (const w of ws) {
      if (!has(all, allFlat, w)) continue;
      matched++;
      if (path.includes(w)) score += 5;
      if (title.includes(w)) score += 4;
      if (heads.includes(w)) score += 3;
      score += Math.min(3, body.split(w).length - 1);
    }
    if (!matched) continue;
    hits.push({ path: p.path, score, matched, lines: pageLines(p.text, ws) });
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
