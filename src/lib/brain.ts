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
  insertUnderHeading,
  lessonFileName,
  lessonMarkdown,
  matchingLines,
  normalizeBrainPath,
  type LessonInput,
  type RuleSection,
} from './brainText';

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

/** 경로나 이름으로 파일 찾기: 'wiki/거래처/다래정.md', '거래처/다래정', '다래정' 모두 된다. */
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
  const byId = new Map([...index.files.values()].map((f) => [f.id, f]));
  const hits = new Map<string, FileRef>();
  for (const f of index.files.values()) if (words.every((w) => f.path.toLowerCase().includes(w.toLowerCase()))) hits.set(f.path, f);
  const q = words.map((w) => `fullText contains '${esc(w)}'`).join(' and ');
  for (const e of await google.driveQuery(index.root.email, `${q} and mimeType != '${google.FOLDER_MIME}'`, 100)) {
    const f = byId.get(e.id);
    if (f) hits.set(f.path, f);
  }
  const rank = (p: string) => (p.startsWith('wiki/교훈/') ? 0 : p.startsWith('wiki/') ? 1 : 2);
  const list = [...hits.values()].filter((f) => f.path.endsWith('.md')).sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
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
  const cut = text.length > READ_MAX ? `${text.slice(0, READ_MAX)}\n…(길어서 여기까지)` : text;
  return `[${f.path}]${f.modifiedTime ? ` (수정 ${f.modifiedTime.slice(0, 10)})` : ''}\n${cut}`;
}

async function writeByPath(index: Index, path: string, change: (old: string) => string): Promise<void> {
  const f = index.files.get(path);
  if (!f) throw new Error(`Leo-Brain에 ${path} 파일이 없어요.`);
  const old = await google.driveReadText(index.root.email, f.id);
  await google.driveWriteText(index.root.email, f.id, change(old));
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
  return done.join(' · ');
}

/** 설정·진단용 한 줄 상태. */
export async function brainStatus(): Promise<string> {
  try {
    const index = await loadIndex(true);
    const wiki = [...index.files.keys()].filter((p) => p.startsWith('wiki/') && p.endsWith('.md')).length;
    return `연결됨 · ${index.root.email} · 위키 페이지 ${wiki}개`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
