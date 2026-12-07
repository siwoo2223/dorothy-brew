// 스킬: 사장님 Leo-Brain 위키의 _스킬/ 폴더(스킬 하나 = 마크다운 파일 하나). 클로드 스킬과 같은 방식으로 쓴다:
//  - 대화 맥락에는 켜진 스킬의 이름 + 설명 한 줄만 넣는다(skillsContextBlock, 10분 기억).
//  - 요청이 어떤 스킬 설명에 맞으면 도로시가 skill_read(name)로 본문을 그때 읽고 따른다(길면 part로 나눠 읽기).
//  - _스킬/_목록.md 표의 '구분'(✅ 사용 · ◐ 일부 · ✖ 클로드 전용)을 읽어 ✖ 는 맥락 목록에서 뺀다.
//  - 스킬마다 이 폰에서 켜기·끄기(설정 → 스킬). 꺼진 스킬은 맥락 목록에서 빠진다.
// 쓰기(skill_save)는 Leo-Brain 저장 카드(brainNote, op 'skill')를 거쳐 사장님이 [저장]을 눌러야만 된다.
//
// 순수 함수(머리말·목록표 읽기, 맥락 글 만들기, 나눠 읽기)는 tests/skills.test.ts 에서 바로 시험한다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as brain from './brain';
import { safeSkillName } from './brainText';
import { logEvent } from './serverLog';

export const SKILL_DIR = brain.SKILL_DIR;
export const SKILL_INDEX = `${SKILL_DIR}/_목록.md`;
export const DISABLED_KEY = 'dorothy.skills.disabled';
const META_KEY = 'dorothy.skills.meta';
const LIST_TTL = 10 * 60 * 1000;
/** 맥락 목록 한 줄 설명 최대 글자. */
export const DESC_MAX = 200;
/** 맥락 목록 전체 최대 글자. */
export const BLOCK_CAP = 6000;
/** skill_read 한 번에 주는 최대 글자. */
export const PART_SIZE = 40000;

/** 구분: ok = ✅ 여기서 씀, partial = ◐ 일부 단계는 클로드 전용 도구가 필요, claude = ✖ 클로드 전용·코딩 참고, null = 목록에 없음. */
export type SkillGrade = 'ok' | 'partial' | 'claude' | null;
export type SkillInfo = {
  /** 머리말 name(없으면 파일 이름). */
  name: string;
  /** 파일 이름(확장자 없이). */
  file: string;
  path: string;
  description: string;
  grade: SkillGrade;
  modifiedTime?: string;
};

type KV = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
type SourceFile = { id: string; path: string; name: string; modifiedTime?: string };
type Source = { files(force: boolean): Promise<SourceFile[]>; read(path: string): Promise<string | null> };

const defaultSource: Source = {
  files: (force) => brain.brainFolderFiles(SKILL_DIR, force),
  read: (path) => brain.readBrainFileFull(path),
};
let store: KV | null = null;
let source: Source | null = null;
const S = (): KV => store ?? AsyncStorage;
const SRC = (): Source => source ?? defaultSource;

let listMem: { list: SkillInfo[]; at: number } | null = null;

const oneLine = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

// ── 머리말(frontmatter) ──

/** YAML 한 값 읽기: 따옴표 글, 블록(>, |), 여러 줄로 이어진 맨 글. lines[i]는 'key: …' 줄. 돌려주는 next = 다음에 볼 줄. */
function yamlValue(lines: string[], i: number, raw: string): { value: string; next: number } {
  const v = raw.trim();
  const indented = (l: string) => /^\s+\S/.test(l) || !l.trim();
  // 블록: 아래 들여쓴 줄들.
  if (/^[>|][+-]?\d*\s*(#.*)?$/.test(v)) {
    const out: string[] = [];
    let j = i + 1;
    while (j < lines.length && indented(lines[j])) out.push(lines[j++]);
    return { value: oneLine(out.join(' ')), next: j };
  }
  // 따옴표 글: 닫는 따옴표까지(여러 줄일 수 있음).
  if (v.startsWith('"') || v.startsWith("'")) {
    const q = v[0];
    let text = v.slice(1);
    let j = i + 1;
    const closeAt = (s: string) => {
      for (let k = 0; k < s.length; k++) {
        if (q === '"' && s[k] === '\\') {
          k++;
          continue;
        }
        if (s[k] === q) {
          if (q === "'" && s[k + 1] === "'") {
            k++;
            continue;
          }
          return k;
        }
      }
      return -1;
    };
    let end = closeAt(text);
    while (end < 0 && j < lines.length) {
      text += ` ${lines[j++].trim()}`;
      end = closeAt(text);
    }
    const body = end < 0 ? text : text.slice(0, end);
    const value =
      q === '"'
        ? body.replace(/\\(["\\/nt])/g, (_, c: string) => (c === 'n' || c === 't' ? ' ' : c))
        : body.replace(/''/g, "'");
    return { value: oneLine(value), next: j };
  }
  // 맨 글: 아래 들여쓴 줄이 이어지면 붙인다.
  const out = [v];
  let j = i + 1;
  while (j < lines.length && /^\s+\S/.test(lines[j]) && !/^\s*-\s/.test(lines[j])) out.push(lines[j++].trim());
  return { value: oneLine(out.join(' ')), next: j };
}

/** 머리말과 본문 나누기. 머리말이 없으면 fm = null. */
export function splitFrontmatter(text: string): { fm: string | null; body: string } {
  const t = String(text ?? '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(t);
  return m ? { fm: m[1], body: t.slice(m[0].length) } : { fm: null, body: t };
}

/** 머리말의 name·description. 없는 것은 null. */
export function parseFrontmatter(text: string): { name: string | null; description: string | null } {
  const { fm } = splitFrontmatter(text);
  const out = { name: null as string | null, description: null as string | null };
  if (fm == null) return out;
  const lines = fm.split('\n');
  for (let i = 0; i < lines.length; ) {
    const m = /^([A-Za-z_][\w-]*)\s*:(.*)$/.exec(lines[i]);
    if (!m) {
      i++;
      continue;
    }
    const { value, next } = yamlValue(lines, i, m[2]);
    const key = m[1].toLowerCase();
    if (key === 'name' && value) out.name = value;
    else if (key === 'description' && value) out.description = value;
    i = Math.max(next, i + 1);
  }
  return out;
}

/** 본문의 첫 제목과 첫 문단(머리말이 없거나 설명이 없을 때). */
export function firstHeadingAndParagraph(body: string): { heading: string; paragraph: string } {
  let heading = '';
  let paragraph = '';
  let inCode = false;
  const para: string[] = [];
  for (const l of String(body ?? '').split('\n')) {
    if (/^\s*(```|~~~)/.test(l)) {
      inCode = !inCode;
      if (para.length) break;
      continue;
    }
    if (inCode) continue;
    const h = /^#{1,6}\s+(.*)$/.exec(l);
    if (h) {
      if (para.length) break;
      if (!heading) heading = oneLine(h[1]);
      continue;
    }
    if (!l.trim()) {
      if (para.length) break;
      continue;
    }
    if (/^\s*(\||>|<|---)/.test(l) && !para.length) continue;
    para.push(l.trim());
  }
  paragraph = oneLine(para.join(' '));
  return { heading, paragraph };
}

/** 스킬 파일 → 이름·설명. 머리말이 없거나 모자라면 파일 이름과 첫 제목·문단으로. */
export function parseSkillMeta(text: string, fileName: string): { name: string; description: string } {
  const stem = String(fileName ?? '').replace(/^.*\//, '').replace(/\.md$/i, '');
  const fm = parseFrontmatter(text);
  let description = fm.description ?? '';
  if (!description) {
    const { heading, paragraph } = firstHeadingAndParagraph(splitFrontmatter(text).body);
    description = paragraph || heading;
  }
  return { name: oneLine(fm.name ?? '') || stem, description: oneLine(description) };
}

// ── _목록.md 표 ──

/** 표 칸의 스킬 이름: [[이름|별칭]], [이름](경로), `이름`, **이름**, _스킬/이름.md 모두 → 이름(소문자). */
export function cleanSkillCell(cell: string): string {
  let s = String(cell ?? '').trim();
  const wiki = /\[\[([^\]|\\]+)(?:\\?\|[^\]]*)?\]\]/.exec(s);
  if (wiki) s = wiki[1];
  else {
    const link = /\[([^\]]*)\]\(([^)]*)\)/.exec(s);
    if (link) s = /\.md$/i.test(link[2]) ? link[2] : link[1];
  }
  s = s.replace(/[`*]/g, '').trim();
  s = s.replace(/^.*\//, '').replace(/\.md$/i, '');
  return s.trim().toLowerCase();
}

export function gradeOf(cell: string): SkillGrade {
  const s = String(cell ?? '');
  if (/[✖❌✕✗]/.test(s)) return 'claude';
  if (/[◐◑]/.test(s)) return 'partial';
  if (/[✅✔]/.test(s)) return 'ok';
  return null;
}

/** 표의 한 줄을 칸으로(\| 는 칸 나눔이 아님). */
function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const out: string[] = [];
  let cur = '';
  for (let k = 0; k < t.length; k++) {
    if (t[k] === '\\' && t[k + 1] === '|') {
      cur += '\\|';
      k++;
    } else if (t[k] === '|') {
      out.push(cur.trim());
      cur = '';
    } else cur += t[k];
  }
  out.push(cur.trim());
  return out;
}

/** _목록.md → 스킬 이름(소문자) → 구분·언제 쓰나. 머리줄(스킬·구분)이 없으면 첫째 칸 = 이름, 둘째 칸 = 구분으로 본다. */
export function parseSkillIndex(md: string): Map<string, { grade: SkillGrade; when: string }> {
  const map = new Map<string, { grade: SkillGrade; when: string }>();
  let nameCol = 0;
  let gradeCol = 1;
  let whenCol = 2;
  for (const line of String(md ?? '').replace(/\r\n/g, '\n').split('\n')) {
    if (!/^\s*\|/.test(line)) continue;
    const c = cells(line);
    if (c.every((x) => /^:?-{2,}:?$/.test(x) || !x)) continue; // 구분선
    const ni = c.findIndex((x) => /스킬|이름|name|skill/i.test(x) && !gradeOf(x));
    const gi = c.findIndex((x) => /구분|상태|grade/i.test(x));
    if (ni >= 0 && gi >= 0 && !c.some((x) => gradeOf(x))) {
      nameCol = ni;
      gradeCol = gi;
      const wi = c.findIndex((x) => /언제|설명|when/i.test(x));
      whenCol = wi >= 0 ? wi : -1;
      continue;
    }
    const name = cleanSkillCell(c[nameCol] ?? '');
    if (!name) continue;
    map.set(name, { grade: gradeOf(c[gradeCol] ?? '') ?? gradeOf(line), when: whenCol >= 0 ? oneLine((c[whenCol] ?? '').replace(/\\\|/g, '|')) : '' });
  }
  return map;
}

// ── 맥락 목록 ──

const GRADE_MARK: Record<'ok' | 'partial' | 'claude', string> = { ok: '✅', partial: '◐', claude: '✖' };
export const GRADE_LABEL: Record<'ok' | 'partial' | 'claude' | 'none', string> = { ok: '사용', partial: '일부', claude: '클로드 전용', none: '구분 없음' };

const nameKey = (s: string) => String(s ?? '').trim().toLowerCase();
export const isDisabled = (s: SkillInfo, disabled: string[]) => {
  const set = new Set(disabled.map(nameKey));
  return set.has(nameKey(s.name)) || set.has(nameKey(s.file));
};

/**
 * 대화 맥락에 넣을 스킬 목록: 켜져 있고 ✖ 가 아닌 스킬만 '- 이름: 설명' 한 줄씩(설명은 descMax자까지),
 * 전체는 cap자까지. 넘치면 몇 개를 뺐는지 적는다. 넣을 게 없으면 ''.
 */
export function buildSkillsBlock(list: SkillInfo[], disabled: string[], cap = BLOCK_CAP, descMax = DESC_MAX): string {
  const use = list.filter((s) => s.grade !== 'claude' && !isDisabled(s, disabled));
  const hidden = list.length - use.length;
  const lines: string[] = [];
  let size = 0;
  let left = 0;
  for (const s of use) {
    const line = `- ${s.name}: ${clip(oneLine(s.description) || '(설명 없음)', descMax)}${s.grade === 'partial' ? ' ◐' : ''}`;
    if (size + line.length + 1 > cap) {
      left++;
      continue;
    }
    lines.push(line);
    size += line.length + 1;
  }
  if (!lines.length) return '';
  const notes = [
    left ? `자리가 모자라 ${left}개는 뺐음` : '',
    hidden ? `꺼 두었거나 클로드 전용(✖)인 ${hidden}개도 뺐음` : '',
  ].filter(Boolean);
  return `${lines.join('\n')}${notes.length ? `\n(${notes.join(' · ')} — 전체는 skill_list)` : ''}`;
}

/** 스킬 본문 나눠 읽기: part(1부터)번째 조각과 전체 조각 수. 가능하면 줄바꿈에서 자른다. */
export function skillPage(text: string, part = 1, size = PART_SIZE): { chunk: string; part: number; parts: number } {
  const t = String(text ?? '');
  const bounds: number[] = [0];
  for (let start = 0; start < t.length; ) {
    let end = Math.min(t.length, start + size);
    if (end < t.length) {
      const nl = t.lastIndexOf('\n', end);
      if (nl > start + size * 0.8) end = nl + 1;
    }
    bounds.push(end);
    start = end;
  }
  const parts = Math.max(1, bounds.length - 1);
  const p = Math.min(parts, Math.max(1, Math.floor(Number(part) || 1)));
  return { chunk: t.slice(bounds[p - 1] ?? 0, bounds[p] ?? t.length), part: p, parts };
}

/** skill_read 결과 글(머리줄 + 조각 + 다음 조각 안내). */
export function formatSkillRead(s: SkillInfo, text: string, part: number | null, disabled: boolean, size = PART_SIZE): string {
  const pg = skillPage(text, part ?? 1, size);
  const head = [
    `[스킬 ${s.name}] ${s.path}`,
    pg.parts > 1 ? `(${pg.part}/${pg.parts}부분 · 전체 ${text.length}자)` : '',
    s.grade ? `구분 ${GRADE_MARK[s.grade]} ${GRADE_LABEL[s.grade]}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const notes: string[] = [];
  if (disabled) notes.push('※ 사장님이 이 폰에서 꺼 둔 스킬. 사장님이 이 스킬을 직접 말한 경우에만 따를 것.');
  if (s.grade === 'claude') notes.push('※ 클로드 전용·코딩 참고(✖) 스킬: 여기 없는 도구가 필요한 단계는 다른 방법으로 하거나 여기서는 못 한다고 말할 것.');
  else if (s.grade === 'partial') notes.push('※ 일부 단계(◐)는 클로드 전용 도구가 필요: 그 단계는 다른 방법으로 하거나 못 한다고 말할 것.');
  const tail = pg.part < pg.parts ? `\n…(${pg.part}/${pg.parts}부분까지. 이어서 읽으려면 skill_read에 name "${s.name}", part ${pg.part + 1})` : '';
  return `${head}${notes.length ? `\n${notes.join('\n')}` : ''}\n\n${pg.chunk}${tail}`;
}

/** skill_save 카드에 넣을 파일 전체 글(머리말 name·description + 본문). 본문에 머리말이 있으면 떼고 새로 붙인다. */
export function buildSkillFile(name: string, description: string, body: string): string {
  const b = splitFrontmatter(String(body ?? '')).body.trim();
  return ['---', `name: ${safeSkillName(name)}`, `description: ${JSON.stringify(oneLine(description))}`, '---', '', b, ''].join('\n');
}

// ── 읽기(드라이브) ──

type MetaCache = Record<string, { mt: string; name: string; description: string }>;

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await S().getItem(key);
    if (typeof raw !== 'string' || !raw) return fallback;
    const v = JSON.parse(raw) as T;
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

/** 이 폰에서 꺼 둔 스킬 이름들. */
export async function disabledSkills(): Promise<string[]> {
  const v = await readJson<unknown>(DISABLED_KEY, []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** 스킬 켜기·끄기(이 폰에만). */
export async function setSkillEnabled(name: string, on: boolean): Promise<string[]> {
  const k = nameKey(name);
  const now = (await disabledSkills()).filter((x) => nameKey(x) !== k);
  const next = on ? now : [...now, name];
  await S().setItem(DISABLED_KEY, JSON.stringify(next)).catch(() => {});
  return next;
}

/** 다음 목록 읽기 때 드라이브에서 새로(저장 뒤·[새로고침]). */
export function clearSkillCache(): void {
  listMem = null;
}

/** 작은 동시 실행 묶음. */
async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/**
 * _스킬/ 의 스킬 목록(이름 순, 10분 기억). 파일마다 머리말을 읽는데, 이 폰에 파일 수정 시각별로 기억해 두어
 * 바뀐 파일만 다시 읽는다. _ 로 시작하는 파일(_목록.md 등)은 스킬이 아니다.
 */
export async function listSkills(force = false): Promise<SkillInfo[]> {
  if (!force && listMem && Date.now() - listMem.at < LIST_TTL) return listMem.list;
  const src = SRC();
  const files = await src.files(force);
  const indexFile = files.find((f) => f.name === '_목록.md');
  const index = indexFile ? parseSkillIndex((await src.read(indexFile.path).catch(() => null)) ?? '') : new Map<string, { grade: SkillGrade; when: string }>();
  const skillFiles = files.filter((f) => f.name.toLowerCase().endsWith('.md') && !f.name.startsWith('_'));
  const cache = await readJson<MetaCache>(META_KEY, {});
  const nextCache: MetaCache = {};
  const list = await mapLimit(skillFiles, 4, async (f): Promise<SkillInfo> => {
    const file = f.name.replace(/\.md$/i, '');
    const mt = f.modifiedTime ?? '';
    let meta = cache[f.id] && mt && cache[f.id].mt === mt ? { name: cache[f.id].name, description: cache[f.id].description } : null;
    if (!meta) {
      const text = await src.read(f.path).catch(() => null);
      if (text != null) meta = parseSkillMeta(text, f.name);
    }
    if (meta && mt) nextCache[f.id] = { mt, ...meta };
    const row = index.get(nameKey(meta?.name ?? '')) ?? index.get(nameKey(file));
    return {
      name: meta?.name || file,
      file,
      path: f.path,
      description: meta?.description || row?.when || '',
      grade: row?.grade ?? null,
      modifiedTime: f.modifiedTime,
    };
  });
  list.sort((a, b) => a.name.localeCompare(b.name));
  await S().setItem(META_KEY, JSON.stringify(nextCache)).catch(() => {});
  listMem = { list, at: Date.now() };
  return list;
}

/** 대화 맥락에 넣을 스킬 목록 글. 위키가 없거나 읽지 못하면 ''(대화는 그대로 간다). */
export async function skillsContextBlock(): Promise<string> {
  try {
    const [list, disabled] = await Promise.all([listSkills(), disabledSkills()]);
    return buildSkillsBlock(list, disabled);
  } catch {
    return '';
  }
}

/** 이름이나 파일 이름으로 스킬 찾기(대소문자·.md·_스킬/ 무시). */
export function findSkill(list: SkillInfo[], name: string): SkillInfo | null {
  const k = cleanSkillCell(name);
  if (!k) return null;
  return list.find((s) => nameKey(s.name) === k || nameKey(s.file) === k) ?? list.find((s) => safeSkillName(s.name) === safeSkillName(k) || s.file.toLowerCase() === safeSkillName(k)) ?? null;
}

/** skill_read: 스킬 본문(길면 part로 나눠). 첫 부분을 읽을 때 기록장에 스킬 이름만 남긴다. */
export async function readSkill(name: string, part: number | null = null): Promise<string> {
  const list = await listSkills();
  const s = findSkill(list, name);
  if (!s) {
    const names = list.map((x) => x.name).slice(0, 40).join(', ');
    return `"${name}" 스킬이 없음. 있는 스킬: ${names || '(없음)'} — skill_list로 전체 보기.`;
  }
  const text = await SRC().read(s.path);
  if (text == null) {
    clearSkillCache();
    return `${s.path} 파일을 읽지 못함(옮겨졌거나 지워졌을 수 있음). 잠시 뒤 다시.`;
  }
  if ((part ?? 1) <= 1) logEvent('skill', 'info', s.name);
  return formatSkillRead(s, text, part, isDisabled(s, await disabledSkills()));
}

/** skill_list: 전체 스킬(꺼진 것·✖ 포함)과 상태. */
export async function skillListText(): Promise<string> {
  const [list, disabled] = await Promise.all([listSkills(), disabledSkills()]);
  if (!list.length) return `Leo-Brain ${SKILL_DIR}/ 폴더에 스킬이 없음.`;
  const lines = list.map((s) => {
    const g = s.grade ? `${GRADE_MARK[s.grade]} ${GRADE_LABEL[s.grade]}` : GRADE_LABEL.none;
    return `- ${s.name} [${g}${isDisabled(s, disabled) ? ' · 꺼짐' : ''}]: ${clip(oneLine(s.description) || '(설명 없음)', 160)}`;
  });
  return `스킬 ${list.length}개(${SKILL_DIR}/):\n${lines.join('\n')}`;
}

export function _setSkillDepsForTests(deps: { store?: KV | null; source?: Source | null }): void {
  store = deps.store ?? null;
  source = deps.source ?? null;
  listMem = null;
}
