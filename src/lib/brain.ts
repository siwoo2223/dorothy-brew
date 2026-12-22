// Leo-Brain: 사장님이 PC에서 옵시디언으로 쓰는 업무 위키(구글 드라이브 'Leo-Brain' 폴더)를 도로시가 읽고 쓴다.
//
// 학습 루프(위키의 CLAUDE.md '학습 루프'와 같은 규칙):
//  - 대화 전에 wiki/교훈/_규칙모음.md 를 읽어 맥락에 넣는다(rulesForContext).
//  - 단가·거래처·통관 같은 업무 질문은 위키를 찾아 읽는다(searchBrain, readBrain).
//  - 일을 마치면 wiki/log.md 에 한 줄 남긴다(appendBrainLog).
//  - 사장님이 결과를 고쳐 주면 교훈 노트를 만들고 규칙 한 줄을 더한다 — 확인 카드에서 [저장]을 눌러야만(saveLesson).
//
// 쓰는 곳은 이 폴더 안의 wiki/log.md, wiki/교훈/, wiki/index.md 의 '교훈' 줄뿐이다. raw/ 는 읽기만 하고, 지우는 일은 없다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as google from './google';
import {
  appendLine,
  appendUnder,
  checkItems,
  insertUnderHeading,
  newPageMarkdown,
  type NoteSave,
  plainWiki,
  PROFILE_QUESTIONS,
  removeCheckItem,
  replaceOnce,
  safeNoteName,
  safeSkillName,
  touchUpdated,
  lessonFileName,
  lessonMarkdown,
  matchingLines,
  normalizeBrainPath,
  type LessonInput,
  type RuleSection,
} from './brainText';
import { type BrainMap, joinMap, keepWords, MAP_VERSION, type MapHead, splitMap, mapChanges, mapPage, pagesNeedingWords, parseWords, searchMap, WORDS_SYSTEM, wordsPrompt } from './brainMap';

const ROOT_NAME = 'Leo-Brain';
const ROOT_KEY = 'dorothy.brainRoot';
const RULES_PATH = 'wiki/교훈/_규칙모음.md';
const LOG_PATH = 'wiki/log.md';
const INDEX_PATH = 'wiki/index.md';
const LESSON_DIR = 'wiki/교훈';
/** 찾기·목록에서 뺄 폴더(백업 사본, 옵시디언 설정). */
const SKIP_DIRS = new Set(['_backup', '.obsidian', '.trash']);
const INDEX_TTL = 10 * 60 * 1000;
const READ_MAX = 15000;

type Root = { email: string; id: string };
type FileRef = { id: string; path: string; mimeType: string; modifiedTime?: string };
type Index = { root: Root; files: Map<string, FileRef>; folders: Map<string, string>; at: number };

let rootMem: Root | null = null;
let indexMem: Index | null = null;
let rulesMem: { text: string; at: number } | null = null;

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/** 필리핀 날짜 YYYY-MM-DD */
export function manilaDate(d = new Date()): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

/** 드라이브 전체 권한이 있는 계정이 하나라도 있는지(도구를 켤지 정할 때). */
export async function brainAvailable(): Promise<boolean> {
  return (await google.brainAccountEmails().catch(() => [] as string[])).length > 0;
}

/** 'Leo-Brain' 폴더 중 안에 wiki 폴더가 있는 것을 찾는다(계정마다). 찾으면 기억해 둔다. */
async function findRoot(force = false): Promise<Root> {
  if (rootMem && !force) return rootMem;
  if (!force) {
    try {
      const raw = await AsyncStorage.getItem(ROOT_KEY);
      if (raw) {
        const r = JSON.parse(raw) as Root;
        if (r?.email && r?.id && (await google.brainAccountEmails()).includes(r.email)) return (rootMem = r);
      }
    } catch {
      // 다시 찾는다
    }
  }
  const emails = await google.brainAccountEmails();
  if (!emails.length) {
    throw new Error("Leo-Brain을 읽을 권한이 없어요. 설정 → 구글 연결에서 계정을 \"해제\"한 뒤 다시 연결하고, 구글 화면에서 '드라이브의 모든 파일 보기·수정' 항목에 체크해 주세요.");
  }
  let lastErr: unknown = null;
  for (const email of emails) {
    try {
      const roots = await google.driveQuery(email, `name='${ROOT_NAME}' and mimeType='${google.FOLDER_MIME}'`, 20);
      for (const r of roots) {
        const wiki = await google.driveQuery(email, `'${esc(r.id)}' in parents and name='wiki' and mimeType='${google.FOLDER_MIME}'`, 1);
        if (wiki.length) {
          rootMem = { email, id: r.id };
          await AsyncStorage.setItem(ROOT_KEY, JSON.stringify(rootMem)).catch(() => {});
          return rootMem;
        }
      }
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr) throw lastErr;
  throw new Error(`구글 드라이브에서 '${ROOT_NAME}' 위키 폴더(안에 wiki 폴더가 있는 것)를 찾지 못했어요. PC의 구글 드라이브에 Leo-Brain 폴더가 올라가 있는지 확인해 주세요.`);
}

/** 위키 전체 파일 목록(경로 → 파일). 폴더 단계마다 한 번에 묻고 10분 동안 기억한다. */
async function loadIndex(force = false): Promise<Index> {
  if (!force && indexMem && Date.now() - indexMem.at < INDEX_TTL) return indexMem;
  let root = await findRoot();
  let level: { id: string; path: string }[] = [{ id: root.id, path: '' }];
  const files = new Map<string, FileRef>();
  const folders = new Map<string, string>([['', root.id]]);
  try {
    await google.driveQuery(root.email, `'${esc(root.id)}' in parents`, 1);
  } catch (e) {
    // 기억해 둔 폴더가 지워졌거나 옮겨졌으면 한 번 새로 찾는다.
    if (e instanceof google.GoogleApiError && e.status === 404) {
      await AsyncStorage.removeItem(ROOT_KEY).catch(() => {});
      rootMem = null;
      root = await findRoot(true);
      level = [{ id: root.id, path: '' }];
      folders.set('', root.id);
    } else throw e;
  }
  for (let depth = 0; depth < 6 && level.length; depth++) {
    const next: { id: string; path: string }[] = [];
    for (let i = 0; i < level.length; i += 20) {
      const chunk = level.slice(i, i + 20);
      const byId = new Map(chunk.map((f) => [f.id, f.path]));
      const q = chunk.map((f) => `'${esc(f.id)}' in parents`).join(' or ');
      for (const e of await google.driveQuery(root.email, q, 1000)) {
        const parent = (e.parents ?? []).find((p) => byId.has(p));
        if (parent === undefined) continue;
        const base = byId.get(parent) ?? '';
        const path = base ? `${base}/${e.name}` : e.name;
        if (e.mimeType === google.FOLDER_MIME) {
          if (SKIP_DIRS.has(e.name)) continue;
          folders.set(path, e.id);
          next.push({ id: e.id, path });
        } else {
          files.set(path, { id: e.id, path, mimeType: e.mimeType, modifiedTime: e.modifiedTime });
        }
      }
    }
    level = next;
  }
  return (indexMem = { root, files, folders, at: Date.now() });
}

// ── 지도(brainMap.ts): 위키 페이지 내용을 폰에 저장해 두고 찾기는 여기서 한다 ──
const MAP_KEY = 'dorothy.brainMap';
/** 한 번에 다시 읽을 페이지 수(처음 만들 때 한꺼번에 너무 많이 부르지 않게). 남은 것은 다음 번에. */
const MAP_READ_PER_PASS = 80;
let mapMem: BrainMap | null = null;
/** 마지막으로 드라이브와 맞춰 본 시각(0 = 다시 맞춰야 함). */
let mapCheckedAt = 0;
/** 도로시가 위키에 뭔가 썼으면 다음 찾기 전에 목록부터 새로 읽는다. */
let mapDirty = false;
let mapJob: Promise<BrainMap> | null = null;
/** 지도를 고치는 일(맞추기·AI 낱말 붙이기)은 한 번에 하나씩 — 둘이 겹치면 한쪽 결과가 덮인다. */
let mapLock: Promise<unknown> = Promise.resolve();
function withMapLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = mapLock.then(fn, fn);
  mapLock = run.catch(() => {});
  return run;
}

function markMapDirty(): void {
  mapDirty = true;
  mapCheckedAt = 0;
}

/** 지도 저장: 앞머리 + 묶음 여러 개(값 하나가 너무 커지지 않게). 실패해도 지도는 메모리에 있어 찾기는 된다. */
async function saveMap(map: BrainMap): Promise<void> {
  try {
    const { head, parts } = splitMap(map);
    if (parts.length) await AsyncStorage.multiSet(parts.map((p, i) => [`${MAP_KEY}.${i}`, p] as [string, string]));
    await AsyncStorage.setItem(MAP_KEY, JSON.stringify(head));
    // 전보다 묶음이 줄었으면 남은 옛 묶음을 지운다.
    const old = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(`${MAP_KEY}.`) && Number(k.slice(MAP_KEY.length + 1)) >= parts.length);
    if (old.length) await AsyncStorage.multiRemove(old);
  } catch {
    // 저장 실패 — 다음에 다시
  }
}

async function loadSavedMap(rootId: string): Promise<BrainMap | null> {
  if (mapMem?.rootId === rootId) return mapMem;
  try {
    const raw = await AsyncStorage.getItem(MAP_KEY);
    const head = raw ? (JSON.parse(raw) as MapHead) : null;
    if (!head || head.rootId !== rootId || head.v !== MAP_VERSION || !(head.parts >= 0)) return null;
    const keys = Array.from({ length: head.parts }, (_, i) => `${MAP_KEY}.${i}`);
    const got = keys.length ? await AsyncStorage.multiGet(keys) : [];
    const m = joinMap(head, got.map(([, v]) => v));
    return m ? (mapMem = m) : null;
  } catch {
    return null;
  }
}

/** 드라이브 목록과 비교해 바뀐 페이지만 다시 읽고 저장한다. */
async function syncMap(): Promise<BrainMap> {
  const force = mapDirty;
  mapDirty = false;
  const index = await loadIndex(force);
  const map: BrainMap = (await loadSavedMap(index.root.id)) ?? { rootId: index.root.id, builtAt: 0, pages: {}, v: MAP_VERSION };
  const { stale, removed } = mapChanges(map, [...index.files.values()]);
  const pages = { ...map.pages };
  for (const p of removed) delete pages[p];
  const todo = stale.slice(0, MAP_READ_PER_PASS);
  // 4개씩 나눠 읽는다.
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(
      todo.slice(i, i + 4).map(async (f) => {
        const text = await google.driveReadText(index.root.email, f.id).catch(() => null);
        if (text !== null) pages[f.path] = keepWords(mapPage(f.path, f.id, f.modifiedTime ?? '', text), map.pages[f.path]);
      }),
    );
  }
  const next: BrainMap = { rootId: index.root.id, builtAt: Date.now(), pages, v: MAP_VERSION };
  mapMem = next;
  // 다 못 읽었으면 다음 찾기 때 이어서.
  mapCheckedAt = stale.length > todo.length ? 0 : Date.now();
  if (stale.length || removed.length) await saveMap(next);
  return next;
}

function syncMapOnce(): Promise<BrainMap> {
  return (mapJob ??= withMapLock(syncMap).finally(() => (mapJob = null)));
}

/**
 * 찾기에 쓸 지도. 저장된 지도가 있으면 바로 돌려주고(오래됐으면 뒤에서 맞춤), 없으면 만들 때까지 기다린다.
 * 도로시가 방금 위키에 썼으면 그 내용이 빠지지 않게 기다렸다가 돌려준다.
 */
async function getMap(): Promise<BrainMap> {
  const fresh = mapMem && !mapDirty && Date.now() - mapCheckedAt < INDEX_TTL;
  if (fresh && mapMem) return mapMem;
  const root = await findRoot();
  const saved = await loadSavedMap(root.id);
  if (saved && !mapDirty) {
    void syncMapOnce().catch(() => {});
    return saved;
  }
  return syncMapOnce();
}

/** 지도 상태 한 줄(설정·상태 보기용). */
export async function brainMapStatus(): Promise<string> {
  const root = await findRoot();
  const m = await loadSavedMap(root.id);
  if (!m) return '위키 지도: 아직 없음(처음 찾을 때 만듦)';
  const n = Object.keys(m.pages).length;
  const withWords = Object.values(m.pages).filter((p) => p.words?.length).length;
  const at = m.builtAt ? new Date(m.builtAt).toLocaleString('ko-KR', { timeZone: 'Asia/Manila' }) : '-';
  return `위키 지도: 페이지 ${n}개 (비슷한 말 ${withWords}개) · 마지막 맞춤 ${at}`;
}

/** AI 낱말: 한 번 부를 때 페이지 수, 앱을 한 번 켤 때 최대 페이지 수(처음엔 여러 번 켜며 채워진다). */
const WORDS_BATCH = 8;
const WORDS_PER_RUN = 48;

export type AskFn = (system: string, user: string, maxTokens: number) => Promise<string>;

/** 비슷한 뜻 낱말이 없거나 페이지가 바뀐 것에 AI 낱말을 붙인다. 바뀐 페이지만이라 평소엔 거의 안 부른다. */
async function fillMapWords(ask: AskFn): Promise<number> {
  return withMapLock(async () => {
    const map = mapMem;
    if (!map) return 0;
    const todo = pagesNeedingWords(map).slice(0, WORDS_PER_RUN);
    if (!todo.length) return 0;
    const pages = { ...map.pages };
    let done = 0;
    for (let i = 0; i < todo.length; i += WORDS_BATCH) {
      const batch = todo.slice(i, i + WORDS_BATCH);
      const raw = await ask(WORDS_SYSTEM, wordsPrompt(batch), 1500).catch(() => '');
      if (!raw) break; // 키가 없거나 로컬 두뇌, 네트워크 문제 — 다음에 다시.
      const got = parseWords(raw, batch.map((p) => p.path));
      for (const p of batch) {
        const words = got[p.path];
        if (!words) continue;
        pages[p.path] = { ...pages[p.path], words, wordsFor: p.modified };
        done++;
      }
    }
    if (!done) return 0;
    mapMem = { ...map, pages };
    await saveMap(mapMem);
    return done;
  });
}

/**
 * 앱을 켤 때 지도를 미리 맞춰 둔다(드라이브 권한이 없으면 아무것도 안 함). 처음 찾기가 빨라진다.
 * ask 를 주면 비슷한 뜻 낱말이 빠진 페이지에 AI 낱말도 붙인다.
 */
export async function warmBrainMap(ask?: AskFn): Promise<void> {
  if (!(await brainAvailable())) return;
  // 처음엔 페이지가 많아 한 번에 다 못 읽으니 몇 번 이어서.
  for (let i = 0; i < 5; i++) {
    await syncMapOnce();
    if (mapCheckedAt) break;
  }
  if (ask) await fillMapWords(ask);
}

/** 지도를 지금 새로 맞춘다(바뀐 페이지만 읽음). */
export async function refreshBrainMap(): Promise<string> {
  markMapDirty();
  await syncMapOnce();
  return brainMapStatus();
}

/** 경로나 이름으로 파일 찾기:'wiki/거래처/다래정.md', '거래처/다래정', '다래정' 모두 된다. */
function resolve(index: Index, p: string): FileRef | { ambiguous: string[] } | null {
  const want = normalizeBrainPath(p);
  if (!want) return null;
  const exact = index.files.get(want) ?? index.files.get(`wiki/${want}`);
  if (exact) return exact;
  const tail = `/${want}`.toLowerCase();
  const hits = [...index.files.values()].filter((f) => `/${f.path}`.toLowerCase().endsWith(tail));
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    const wiki = hits.filter((f) => f.path.startsWith('wiki/'));
    if (wiki.length === 1) return wiki[0];
    return { ambiguous: hits.map((f) => f.path) };
  }
  return null;
}

/** 대화 맥락에 넣을 규칙모음(10분 기억). 위키가 없거나 권한이 없으면 ''. */
export async function rulesForContext(): Promise<string> {
  if (rulesMem && Date.now() - rulesMem.at < INDEX_TTL) return rulesMem.text;
  if (!(await brainAvailable())) return '';
  try {
    const index = await loadIndex();
    const f = index.files.get(RULES_PATH);
    if (!f) return (rulesMem = { text: '', at: Date.now() }).text;
    const raw = await google.driveReadText(index.root.email, f.id);
    const rules = raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((l) => /^##\s/.test(l) || /^\s*-\s+\S/.test(l));
    // 규칙이 하나도 없으면 제목만 남으니 '아직 없음'으로.
    const has = rules.some((l) => /^\s*-\s/.test(l));
    const text = has ? rules.filter((l, i, a) => !/^##\s/.test(l) || (a[i + 1] && /^\s*-\s/.test(a[i + 1]))).join('\n').slice(0, 4000) : '(아직 규칙 없음)';
    rulesMem = { text, at: Date.now() };
    return text;
  } catch {
    return '';
  }
}

/** 낱말로 위키 찾기: 파일 이름·경로와 본문(드라이브 전문 검색). wiki/ 가 먼저, raw/ 는 뒤에. */
export async function searchBrain(keyword: string): Promise<string> {
  const index = await loadIndex();
  const kw = keyword.trim();
  if (!kw) {
    const wiki = [...index.files.keys()].filter((p) => p.startsWith('wiki/') && p.endsWith('.md')).sort();
    return `Leo-Brain 위키 페이지 ${wiki.length}개:\n${wiki.map((p) => `- ${p}`).join('\n')}`;
  }
  const words = kw.split(/\s+/).filter(Boolean).slice(0, 4);
  // 1) 지도에서 먼저 찾는다 — 드라이브를 부르지 않아 빠르다. 맞는 줄도 지도에 있어 파일을 열 필요가 없다.
  const map = await getMap().catch(() => null);
  const mapped = map ? searchMap(map, words) : [];
  if (mapped.length) {
    const exact = mapped[0].matched === words.length;
    // raw/ 원본은 지도에 없으니 이름만 맞는 것을 덧붙인다(드라이브 호출 없음).
    const raw = [...index.files.values()]
      .filter((f) => f.path.startsWith('raw/') && f.path.endsWith('.txt') && words.every((w) => f.path.toLowerCase().includes(w.toLowerCase())))
      .slice(0, 3)
      .map((f) => `- ${f.path}`);
    const lines = mapped.map((h, i) => (i < 5 ? `- ${h.path}\n  ${h.lines.join('\n  ')}` : `- ${h.path}`));
    return `Leo-Brain 지도에서 찾은 페이지 ${mapped.length}개${exact ? '' : ' (모든 낱말이 맞는 페이지는 없어 일부만 맞는 것)'} — 필요한 것만 brain_read로 읽기(최대 5개):\n${[...lines, ...raw].join('\n')}`;
  }
  // 2) 지도에 없으면(아직 못 만들었거나 raw/ 원본에만 있는 말) 드라이브 본문 찾기.
  const byId = new Map([...index.files.values()].map((f) => [f.id, f]));
  const hits = new Map<string, FileRef>();
  for (const f of index.files.values()) if (words.every((w) => f.path.toLowerCase().includes(w.toLowerCase()))) hits.set(f.path, f);
  const q = words.map((w) => `fullText contains '${esc(w)}'`).join(' and ');
  for (const e of await google.driveQuery(index.root.email, `${q} and mimeType != '${google.FOLDER_MIME}'`, 100)) {
    const f = byId.get(e.id);
    if (f) hits.set(f.path, f);
  }
  const rank = (p: string) => (p.startsWith('wiki/교훈/') ? 0 : p.startsWith('wiki/') ? 1 : 2);
  // .md 위키 페이지 + raw/ 의 .txt 원본(PC 카톡 내보내기 등).
  const list = [...hits.values()].filter((f) => f.path.endsWith('.md') || (f.path.startsWith('raw/') && f.path.endsWith('.txt'))).sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
  if (!list.length) return `"${kw}"에 맞는 Leo-Brain 페이지가 없음. 추측하지 말고 사장님께 물어볼 것.`;
  const top = list.slice(0, 8);
  const lines = await Promise.all(
    top.map(async (f, i) => {
      if (i >= 5) return `- ${f.path}`;
      const text = await google.driveReadText(index.root.email, f.id).catch(() => '');
      const m = matchingLines(text, words[0] ?? '');
      return `- ${f.path}${m.length ? `\n  ${m.join('\n  ')}` : ''}`;
    }),
  );
  return `Leo-Brain에서 찾은 페이지 ${list.length}개${list.length > top.length ? ` (앞 ${top.length}개)` : ''} — 필요한 것만 brain_read로 읽기(최대 5개):\n${lines.join('\n')}`;
}

/** 위키 페이지 하나 읽기. */
export async function readBrain(path: string): Promise<string> {
  const index = await loadIndex();
  const f = resolve(index, path);
  if (!f) return `"${path}" 페이지가 Leo-Brain에 없음. brain_search로 이름을 먼저 찾을 것.`;
  if ('ambiguous' in f) return `"${path}"에 맞는 페이지가 여러 개: ${f.ambiguous.join(', ')} — 경로를 정확히 골라 다시 읽기.`;
  const text = await google.driveReadText(index.root.email, f.id);
  // 카톡 내보내기 같은 대화 기록(.txt)은 뒤쪽이 최신이라 길면 끝부분을 준다.
  const isLog = f.path.endsWith('.txt');
  const cut =
    text.length <= READ_MAX ? text : isLog ? `…(앞부분 생략 — 최근 것만, 전체 ${text.length}자)\n${text.slice(-READ_MAX)}` : `${text.slice(0, READ_MAX)}\n…(길어서 여기까지)`;
  return `[${f.path}]${f.modifiedTime ? ` (수정 ${f.modifiedTime.slice(0, 10)})` : ''}\n${cut}`;
}

/** 위키 루트 아래 한 폴더(예: '_스킬')에 바로 든 파일들(하위 폴더 안 것은 빼고). force = 목록을 새로 읽기. */
export async function brainFolderFiles(dir: string, force = false): Promise<{ id: string; path: string; name: string; mimeType: string; modifiedTime?: string }[]> {
  const index = await loadIndex(force);
  // 맥에서 올린 한글 이름은 자모가 나뉜(NFD) 채일 수 있어 맞춰서 비교한다.
  const prefix = `${dir.replace(/\/+$/, '')}/`.normalize('NFC');
  return [...index.files.values()]
    .map((f) => ({ f, p: f.path.normalize('NFC') }))
    .filter(({ p }) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
    .map(({ f, p }) => ({ id: f.id, path: f.path, name: p.slice(prefix.length), mimeType: f.mimeType, modifiedTime: f.modifiedTime }));
}

/** 경로 그대로 파일 전체 글(자르지 않음). 없으면 null. */
export async function readBrainFileFull(path: string): Promise<string | null> {
  const index = await loadIndex();
  // 맥에서 올린 한글 이름(NFD)도 찾는다.
  const f = index.files.get(path) ?? [...index.files.values()].find((x) => x.path.normalize('NFC') === path.normalize('NFC'));
  if (!f) return null;
  return google.driveReadText(index.root.email, f.id);
}

/**
 * 위키 아래 한 폴더 안을 목록 캐시 없이 바로 읽는다(PC 도우미가 방금 넣은 사진 등). 캐시에 있는 가장 깊은 폴더부터
 * 드라이브에 직접 물어 내려가므로 새 폴더도 찾는다. 폴더가 없으면 null.
 */
export async function brainListFresh(dir: string, max = 100): Promise<{ email: string; entries: google.DriveEntry[] } | null> {
  const index = await loadIndex();
  const parts = dir.split('/').filter(Boolean);
  let i = parts.length;
  let id: string | undefined;
  for (; i > 0; i--) {
    id = folderIdOf(index, parts.slice(0, i).join('/'));
    if (id) break;
  }
  if (!id) id = index.root.id;
  for (; i < parts.length; i++) {
    const kids = await google.driveQuery(index.root.email, `'${esc(id)}' in parents and mimeType='${google.FOLDER_MIME}'`, 200);
    const hit = kids.find((k) => nfc(k.name) === nfc(parts[i]));
    if (!hit) return null;
    id = hit.id;
  }
  return { email: index.root.email, entries: await google.driveQuery(index.root.email, `'${esc(id)}' in parents`, max) };
}

const XLSX_MIMES = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'];
/**
 * <dir>/<YYYY-MM-DD>/ 폴더 중 최근 max개 안의 엑셀 파일 목록(드라이브에 바로 물음). 날짜 폴더에는 사진이 수천 장이라
 * 전체 목록(loadIndex)은 중간에 잘릴 수 있어, 엑셀만 골라 묻는다.
 */
export async function brainDatedSheets(dir: string, max: number): Promise<{ email: string; files: { id: string; name: string; folder: string }[] }> {
  const found = await brainListFresh(dir, 1000);
  if (!found) throw new Error(`Leo-Brain에 ${dir} 폴더가 없어요.`);
  const days = found.entries
    .filter((e) => e.mimeType === google.FOLDER_MIME && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
    .sort((a, z) => z.name.localeCompare(a.name))
    .slice(0, max);
  const name = new Map(days.map((d) => [d.id, d.name]));
  const files: { id: string; name: string; folder: string }[] = [];
  for (let i = 0; i < days.length; i += 15) {
    const parents = days.slice(i, i + 15).map((d) => `'${esc(d.id)}' in parents`).join(' or ');
    const types = XLSX_MIMES.map((m) => `mimeType='${m}'`).join(' or ');
    for (const e of await google.driveQuery(found.email, `(${parents}) and (${types})`, 1000)) {
      const folder = (e.parents ?? []).map((p) => name.get(p)).find(Boolean);
      if (folder) files.push({ id: e.id, name: e.name, folder });
    }
  }
  return { email: found.email, files };
}

// ── kf-project 자동 위키(kfSync.ts): _원본/kf-project 를 읽어 wiki/kf-project 에만 쓴다. 지우는 일은 없다. ──
export const KF_SOURCE_DIR = '_원본/kf-project';
export const KF_WIKI_DIR = 'wiki/kf-project';

const nfc = (s: string) => s.normalize('NFC');
const folderIdOf = (index: Index, dir: string) => [...index.folders].find(([p]) => nfc(p) === nfc(dir))?.[1];
const fileOf = (index: Index, path: string) => index.files.get(path) ?? [...index.files.values()].find((f) => nfc(f.path) === nfc(path));

/** 위키 루트 아래 폴더가 있는지(맥 한글 이름도 맞춰서). force = 목록을 새로 읽기. */
export async function brainFolderExists(dir: string, force = false): Promise<boolean> {
  return folderIdOf(await loadIndex(force), dir) !== undefined;
}

/** 원본 파일 하나를 글로(구글 문서·시트·PDF·워드도 바꿔서). */
export async function readBrainSource(f: { id: string; mimeType: string; name: string }): Promise<string> {
  const index = await loadIndex();
  return google.driveExportText(index.root.email, f.id, f.mimeType, f.name);
}

const autoPath = (name: string) => {
  if (!name || /[/\\]/.test(name) || name.startsWith('.')) throw new Error(`자동 페이지 이름이 이상해요: ${name}`);
  return `${KF_WIKI_DIR}/${name}`;
};

/** wiki/kf-project/<name> 전체 글. 없으면 null. */
export async function readAutoPage(name: string): Promise<string | null> {
  const index = await loadIndex();
  const f = fileOf(index, autoPath(name));
  return f ? google.driveReadText(index.root.email, f.id) : null;
}

/** wiki/kf-project/<name> 을 만들거나 통째로 바꾼다(폴더가 없으면 만든다). 이 폴더 밖에는 쓰지 않는다. */
export async function writeAutoPage(name: string, text: string): Promise<'created' | 'updated'> {
  autoPath(name);
  return writeWikiPage(KF_WIKI_DIR, name, text);
}

/** 도로시가 통째로 다시 쓰는 자동 페이지가 허락된 폴더(wiki 바로 아래 한 단계). */
const AUTO_DIRS = new Set([KF_WIKI_DIR, 'wiki/팀']);

/** wiki/<폴더>/<name> 을 만들거나 통째로 바꾼다(폴더가 없으면 wiki 아래에 만든다). AUTO_DIRS 밖에는 쓰지 않는다. */
export async function writeWikiPage(dir: string, name: string, text: string): Promise<'created' | 'updated'> {
  if (!AUTO_DIRS.has(dir)) throw new Error(`자동으로 쓸 수 없는 폴더예요: ${dir}`);
  if (!name || /[/\\]/.test(name) || name.startsWith('.')) throw new Error(`자동 페이지 이름이 이상해요: ${name}`);
  const path = `${dir}/${name}`;
  const index = await loadIndex();
  const old = fileOf(index, path);
  if (old) {
    await google.driveWriteText(index.root.email, old.id, text);
    markMapDirty();
    return 'updated';
  }
  let folder = folderIdOf(index, dir);
  if (!folder) {
    const wiki = folderIdOf(index, 'wiki');
    if (!wiki) throw new Error('Leo-Brain에 wiki 폴더가 없어요.');
    folder = await google.driveCreateFolder(index.root.email, wiki, dir.slice('wiki/'.length));
    index.folders.set(dir, folder);
  }
  const id = await google.driveCreateText(index.root.email, folder, name, text);
  // 같은 실행 안에서 다시 쓰면 새로 만들지 않고 바꾸게 목록에도 넣어 둔다.
  index.files.set(path, { id, path, mimeType: 'text/markdown', modifiedTime: new Date().toISOString() });
  markMapDirty();
  return 'created';
}

export const SKILL_DIR = '_스킬';

/** 스킬 파일 _스킬/<name>.md 를 만들거나 통째로 바꾼다(카드에서 [저장]을 누른 뒤에만, saveNote 를 거쳐). */
async function saveSkillFile(index: Index, name: string, text: string): Promise<string> {
  const file = `${safeSkillName(name)}.md`;
  const path = `${SKILL_DIR}/${file}`;
  const body = text.endsWith('\n') ? text : `${text}\n`;
  const old = index.files.get(path);
  if (old) {
    await google.driveWriteText(index.root.email, old.id, body);
    return `${path} 바꿈`;
  }
  const dir = index.folders.get(SKILL_DIR) ?? (await google.driveCreateFolder(index.root.email, index.root.id, SKILL_DIR));
  await google.driveCreateText(index.root.email, dir, file, body);
  return `${path} 만듦`;
}

async function writeByPath(index: Index, path: string, change: (old: string) => string): Promise<void> {
  const f = index.files.get(path);
  if (!f) throw new Error(`Leo-Brain에 ${path} 파일이 없어요.`);
  const old = await google.driveReadText(index.root.email, f.id);
  await google.driveWriteText(index.root.email, f.id, change(old));
  markMapDirty();
}

/** wiki/log.md 에 '- 날짜 | 도로시 | 내용' 한 줄. */
export async function appendBrainLog(text: string): Promise<string> {
  const line = `- ${manilaDate()} | 도로시 | ${text.replace(/\s+/g, ' ').trim().slice(0, 300)}`;
  const index = await loadIndex();
  await writeByPath(index, LOG_PATH, (old) => appendLine(old, line));
  return line;
}

export type LessonSave = Omit<LessonInput, 'date'> & { section: RuleSection };

/**
 * 교훈 저장(확인 카드에서 [저장]을 누른 뒤에만 부른다): wiki/교훈/날짜-제목.md 를 만들고,
 * 규칙 한 줄을 _규칙모음.md 의 분류 아래에, 목차(index.md)의 '교훈' 아래에 링크를, log.md 에 기록을 남긴다.
 */
export async function saveLesson(l: LessonSave): Promise<string> {
  const index = await loadIndex(true);
  const folderId = index.folders.get(LESSON_DIR);
  if (!folderId) throw new Error(`Leo-Brain에 ${LESSON_DIR} 폴더가 없어요. PC에서 위키 구조를 확인해 주세요.`);
  const date = manilaDate();
  let name = lessonFileName({ date, title: l.title });
  for (let n = 2; index.files.has(`${LESSON_DIR}/${name}`) && n < 20; n++) name = lessonFileName({ date, title: `${l.title}-${n}` });
  const note = name.replace(/\.md$/, '');
  await google.driveCreateText(index.root.email, folderId, name, lessonMarkdown({ ...l, date }));
  const rule = l.rule.replace(/\s+/g, ' ').trim();
  const done: string[] = [`${LESSON_DIR}/${name} 만듦`];
  const tryStep = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
      done.push(label);
    } catch (e) {
      done.push(`${label} 실패(${e instanceof Error ? e.message : String(e)})`);
    }
  };
  await tryStep(`규칙모음 '${l.section}'에 추가`, () =>
    writeByPath(index, RULES_PATH, (old) => insertUnderHeading(old, l.section, `- ${rule} ([[${note}]])`)),
  );
  await tryStep('목차에 링크', () => writeByPath(index, INDEX_PATH, (old) => insertUnderHeading(old, '교훈', `- [[${note}]] — ${rule}`)));
  await tryStep('작업 기록', () =>
    writeByPath(index, LOG_PATH, (old) => appendLine(old, `- ${date} | 교훈 | 도로시 대화 → ${LESSON_DIR}/${name}, _규칙모음(${l.section}), index`)),
  );
  rulesMem = null;
  indexMem = null;
  markMapDirty();
  return done.join(' · ');
}

/**
 * 위키 페이지 쓰기(카드에서 [저장]을 누른 뒤에만 부른다). text = 카드에서 보고 고친 글(새 페이지 본문 / 덧붙일 줄 / 바꿀 글).
 * 새 페이지는 wiki 아래 이미 있는 폴더에만 만든다(폴더를 새로 만들지 않는다). 지우기는 없다 — 확인 필요 목록의 한 줄만 예외.
 */
export async function saveNote(n: NoteSave, text: string): Promise<string> {
  const index = await loadIndex(true);
  const date = manilaDate();
  const done: string[] = [];
  let page = '';
  if (n.op === 'skill') {
    done.push(await saveSkillFile(index, n.name, text));
  } else if (n.op === 'create') {
    const folderPath = `wiki/${normalizeBrainPath(n.folder).replace(/\.md$/, '').replace(/^wiki\//, '')}`;
    const folderId = index.folders.get(folderPath);
    if (!folderId) {
      const have = [...index.folders.keys()].filter((p) => /^wiki\/[^/]+$/.test(p)).map((p) => p.slice(5));
      throw new Error(`위키에 '${folderPath}' 폴더가 없어요(있는 폴더: ${have.join(', ')}). 저장하지 않았어요.`);
    }
    const name = `${safeNoteName(n.title)}.md`;
    page = `${folderPath}/${name}`;
    if (index.files.has(page)) throw new Error(`${page} 페이지가 이미 있어요. 새로 만들지 않고 그 페이지에 덧붙이도록 다시 말씀해 주세요. 저장하지 않았어요.`);
    await google.driveCreateText(index.root.email, folderId, name, newPageMarkdown(n.title, text, date));
    done.push(`${page} 만듦`);
    if (n.indexSection) {
      const sec = n.indexSection.replace(/^#+\s*/, '').trim();
      try {
        await writeByPath(index, INDEX_PATH, (old) => insertUnderHeading(old, sec, `- [[${name.replace(/\.md$/, '')}]]`));
        done.push(`목차 '${sec}'에 링크`);
      } catch (e) {
        done.push(`목차 링크 실패(${e instanceof Error ? e.message : String(e)})`);
      }
    }
  } else {
    const f = resolve(index, n.path);
    if (!f) throw new Error(`"${n.path}" 페이지가 위키에 없어요. 저장하지 않았어요.`);
    if ('ambiguous' in f) throw new Error(`"${n.path}"에 맞는 페이지가 여러 개예요(${f.ambiguous.join(', ')}). 저장하지 않았어요.`);
    page = f.path;
    const old = await google.driveReadText(index.root.email, f.id);
    const next = n.op === 'append' ? appendUnder(old, n.heading, text) : replaceOnce(old, n.find, text);
    if (next === old) return '바뀐 것이 없어 저장하지 않았어요.';
    await google.driveWriteText(index.root.email, f.id, touchUpdated(next, date));
    done.push(n.op === 'append' ? `${page}에 덧붙임` : `${page} 고침`);
  }
  if (n.resolves) {
    try {
      let removed = false;
      await writeByPath(index, INDEX_PATH, (old) => {
        const next = removeCheckItem(old, n.resolves ?? '');
        removed = next !== old;
        return next;
      });
      if (removed) done.push('목차 확인 필요에서 1줄 지움');
    } catch {
      // 확인 필요 정리는 덤 — 본 저장은 이미 됐다.
    }
  }
  try {
    await writeByPath(index, LOG_PATH, (old) => appendLine(old, `- ${date} | 위키 | 도로시 대화 → ${done.join(', ')}`));
  } catch {
    // 기록 실패는 무시
  }
  indexMem = null;
  markMapDirty();
  return done.join(' · ');
}

// ── 개발 요청(GitHub이 막혔을 때) ──
export const DEV_REQUEST_DIR = '_개발요청';

/**
 * 개발 요청을 Leo-Brain/_개발요청/ 에 글 파일로 남긴다(GitHub 토큰이 안 될 때의 길).
 * 개발 담당(Claude 대화)이 정해진 시간마다 이 폴더를 확인해 고친다. 사장님 드라이브라 밖에 공개되지 않는다.
 */
export async function saveDevRequest(title: string, body: string, now = new Date()): Promise<string> {
  const root = await findRoot();
  const found = await google.driveQuery(root.email, `'${esc(root.id)}' in parents and name='${DEV_REQUEST_DIR}' and mimeType='${google.FOLDER_MIME}' and trashed=false`, 1);
  const dir = found[0]?.id ?? (await google.driveCreateFolder(root.email, root.id, DEV_REQUEST_DIR));
  const stamp = now.toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).slice(0, 16).replace(' ', '_').replace(':', '');
  const name = `${stamp}_${safeNoteName(title).slice(0, 40)}.md`;
  await google.driveCreateText(root.email, dir, name, `# ${title}\n\n- 보낸 때: ${stamp} (마닐라)\n- 상태: 새 요청\n\n${body}\n`);
  return `Leo-Brain/${DEV_REQUEST_DIR}/${name}`;
}

// ── 하루 한 질문 ──
const QUESTION_DAY_KEY = 'dorothy.brainQuestion.day';
const QUESTION_ASKED_KEY = 'dorothy.brainQuestion.asked';

/**
 * 하루에 한 번(마닐라 아침 7시 이후 첫 확인) 사장님께 드릴 질문 한 개. 위키 목차의 '확인 필요' 항목을 먼저,
 * 다 정리되면 사장님 알아가기 질문을 차례로. 오늘 이미 물었거나 위키가 꺼져 있으면 null.
 */
export async function dailyQuestionOnce(now = new Date()): Promise<string | null> {
  const hour = Number(now.toLocaleString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', hour12: false }));
  if (hour < 7 || hour >= 22) return null;
  const day = manilaDate(now);
  if ((await AsyncStorage.getItem(QUESTION_DAY_KEY).catch(() => null)) === day) return null;
  if (!(await brainAvailable())) return null;
  let asked: string[] = [];
  try {
    asked = JSON.parse((await AsyncStorage.getItem(QUESTION_ASKED_KEY)) || '[]') as string[];
  } catch {
    asked = [];
  }
  const index = await loadIndex();
  const f = index.files.get(INDEX_PATH);
  const items = f ? checkItems(await google.driveReadText(index.root.email, f.id)) : [];
  // 확인 필요: 아직 안 물은 것 먼저, 다 물었으면 남은 것 중 가장 오래전에 물은 것.
  const fresh = items.filter((i) => !asked.includes(`c:${i}`));
  const check = fresh[0] ?? items.sort((a, b) => asked.indexOf(`c:${a}`) - asked.indexOf(`c:${b}`))[0];
  let text: string;
  let key: string;
  if (check) {
    key = `c:${check}`;
    text =
      `🧠 오늘의 한 질문 (위키 '확인 필요' ${items.length}개 중)\n${plainWiki(check)}\n\n` +
      '어느 쪽이 맞는지 한마디만 해 주세요. 위키를 고치는 카드를 띄워 드릴게요(저장을 눌러야 바뀌어요). 모르면 "패스"라고 하셔도 돼요.';
  } else {
    const qi = PROFILE_QUESTIONS.findIndex((_, i) => !asked.includes(`p:${i}`));
    if (qi < 0) return null;
    key = `p:${qi}`;
    text = `🧠 오늘의 한 질문 (사장님 알아가기 ${qi + 1}/${PROFILE_QUESTIONS.length})\n${PROFILE_QUESTIONS[qi]}\n\n편하게 한두 마디로 답해 주세요. 위키 'Leo-프로필'에 남기는 카드를 띄워 드릴게요. 넘기려면 "패스".`;
  }
  await AsyncStorage.setItem(QUESTION_DAY_KEY, day).catch(() => {});
  await AsyncStorage.setItem(QUESTION_ASKED_KEY, JSON.stringify([...asked.filter((a) => a !== key), key].slice(-200))).catch(() => {});
  return text;
}

/** 설정·진단용 한 줄 상태. */
export async function brainStatus(): Promise<string> {
  try {
    const index = await loadIndex(true);
    const wiki = [...index.files.keys()].filter((p) => p.startsWith('wiki/') && p.endsWith('.md')).length;
    return `연결됨 · ${index.root.email} · 위키 페이지 ${wiki}개 · ${await brainMapStatus().catch(() => '위키 지도: -')}`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
