// kf-project 자동 위키(GitHub #213): 사장님이 Leo-Brain/_원본/kf-project 에 올린 회사 자료(직원 목록·역할·업무 규칙)를
// 하루 한 번 읽어 wiki/kf-project 의 자동 페이지로 옮긴다. 비밀번호·계좌·아이디·카드 번호 같은 민감한 항목은 뺀다.
// 바뀐 게 있으면 대화창에 한 줄, wiki/log.md 에 한 줄. 바뀐 게 없거나 원본 폴더가 없거나 비었으면 조용히.
// 쓰는 곳은 wiki/kf-project/ 와 log.md 한 줄뿐이다. 지우는 일은 없다(원본이 없어진 페이지는 알림만 붙인다).
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as brain from './brain';
import {
  buildPage,
  csvToMarkdown,
  diffCount,
  GONE_NOTE,
  isAutoPage,
  type KfChange,
  markGone,
  pageBody,
  pageNameFor,
  redactSensitive,
  summaryLine,
  TOC_NAME,
  tocPage,
} from './kfSyncText';

const DAY_KEY = 'dorothy.kfSync.lastDay';
/** 원본별로 마지막에 반영한 수정 시각(같으면 다시 읽지 않는다 — PDF 변환을 매일 하지 않게). */
const SEEN_KEY = 'dorothy.kfSync.seen';
/** 마지막으로 알린 '읽지 못함' 목록(같은 실패를 매일 알리지 않게). */
const FAILED_KEY = 'dorothy.kfSync.failed';
/** 가리기 규칙이 바뀌면 올린다: 모든 원본을 다시 반영한다. */
const RULES_VERSION = '1';
const MAX_FILES = 30;
const MAX_CHARS = 2_000_000;

type SourceFile = { id: string; name: string; mimeType: string; modifiedTime?: string };

export type KfDeps = {
  available: () => Promise<boolean>;
  /** _원본/kf-project 에 바로 든 파일들(목록을 새로 읽는다). */
  sourceFiles: () => Promise<SourceFile[]>;
  sourceFolderExists: () => Promise<boolean>;
  /** wiki/kf-project 에 바로 든 파일 이름들. */
  pageNames: () => Promise<string[]>;
  readSource: (f: SourceFile) => Promise<string>;
  readPage: (name: string) => Promise<string | null>;
  writePage: (name: string, text: string) => Promise<unknown>;
  log: (text: string) => Promise<unknown>;
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<unknown>;
};

const defaultDeps: KfDeps = {
  available: () => brain.brainAvailable(),
  sourceFiles: () => brain.brainFolderFiles(brain.KF_SOURCE_DIR, true),
  sourceFolderExists: () => brain.brainFolderExists(brain.KF_SOURCE_DIR),
  pageNames: async () => (await brain.brainFolderFiles(brain.KF_WIKI_DIR)).map((f) => f.name),
  readSource: (f) => brain.readBrainSource(f),
  readPage: (name) => brain.readAutoPage(name),
  writePage: (name, text) => brain.writeAutoPage(name, text),
  log: (text) => brain.appendBrainLog(text),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
};

let deps: KfDeps = defaultDeps;

/** 테스트용: 가짜 드라이브·저장소로 바꾼다. null이면 원래대로. */
export function _setKfDepsForTests(d: KfDeps | null): void {
  deps = d ?? defaultDeps;
}

export type KfSyncResult = {
  /** _원본/kf-project 폴더가 없음. */
  folderMissing: boolean;
  /** 확인한 원본 파일 수. */
  sources: number;
  changes: KfChange[];
  /** 읽지 못한 원본 이름(이유 붙음). */
  failed: string[];
  /** 대화창에 올릴 한 줄(바뀐 것도 못 읽은 것도 없으면 null). */
  summary: string | null;
};

const nfc = (s: string) => s.normalize('NFC');
const isCsvSource = (f: SourceFile) =>
  f.mimeType === 'text/csv' ||
  f.mimeType === 'application/vnd.google-apps.spreadsheet' ||
  f.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
  f.mimeType === 'application/vnd.ms-excel' ||
  /\.csv$/i.test(f.name);

function parseSeen(raw: string | null): Record<string, string> {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * 한 번 돌기(날짜 확인 없이). force = 수정 시각이 같아도 모든 원본을 다시 읽는다.
 * 원본 파일 하나가 실패해도 나머지는 계속한다. 위키 목록을 못 읽는 것 같은 큰 실패는 던진다.
 */
export async function runKfSync(force = false, now = new Date()): Promise<KfSyncResult> {
  const d = deps;
  const all = await d.sourceFiles();
  if (!all.length && !(await d.sourceFolderExists())) return { folderMissing: true, sources: 0, changes: [], failed: [], summary: null };
  const eligible = all.filter((f) => !/^[_.]/.test(nfc(f.name))).sort((a, b) => nfc(a.name).localeCompare(nfc(b.name)));
  // 원본이 하나도 없으면(빈 폴더, 목록을 잠깐 못 읽은 때 포함) 아무것도 바꾸지 않는다.
  if (!eligible.length) return { folderMissing: false, sources: 0, changes: [], failed: [], summary: null };
  const sources = eligible.slice(0, MAX_FILES);
  const over = eligible.slice(MAX_FILES).map((f) => nfc(f.name));
  const existing = (await d.pageNames()).map(nfc);
  const have = new Set(existing);
  const seen = force ? {} : parseSeen(await d.getItem(SEEN_KEY).catch(() => null));
  const nextSeen: Record<string, string> = {};
  const date = brain.manilaDate(now);
  const used = new Set<string>([TOC_NAME]);
  /** 목차에 넣을 자동 페이지(이름 → 원본 없어짐). */
  const mine = new Map<string, boolean>();
  const changes: KfChange[] = [];
  const failed: string[] = [];

  for (const f of sources) {
    const fname = nfc(f.name);
    let name = pageNameFor(fname);
    for (let n = 2; used.has(name); n++) name = pageNameFor(`${fname.replace(/\.[A-Za-z][A-Za-z0-9]{0,4}$/, '')} (${n})`);
    used.add(name);
    const stamp = `${f.modifiedTime ?? ''}|${RULES_VERSION}|${name}`;
    if (f.modifiedTime && seen[f.id] === stamp && have.has(name)) {
      nextSeen[f.id] = stamp;
      mine.set(name, false);
      continue;
    }
    try {
      let text = await d.readSource(f);
      if (text.length > MAX_CHARS) {
        failed.push(`${fname}(너무 큼)`);
        if (have.has(name)) mine.set(name, false);
        continue;
      }
      if (isCsvSource(f)) text = csvToMarkdown(text);
      const r = redactSensitive(text);
      const body = r.text.trim();
      const old = have.has(name) ? await d.readPage(name) : null;
      if (old !== null && !isAutoPage(old)) {
        // 사장님이 손으로 쓴 같은 이름 페이지는 덮어쓰지 않는다.
        failed.push(`${fname}(같은 이름 페이지가 이미 있음)`);
        continue;
      }
      if (old !== null && !old.includes(GONE_NOTE) && pageBody(old) === body) {
        nextSeen[f.id] = stamp;
        mine.set(name, false);
        continue;
      }
      await d.writePage(name, buildPage({ sourcePath: `${brain.KF_SOURCE_DIR}/${fname}`, date, body, removed: r.removed }));
      changes.push(old === null ? { name, kind: 'new' } : { name, kind: 'changed', ...diffCount(pageBody(old), body) });
      nextSeen[f.id] = stamp;
      mine.set(name, false);
    } catch (e) {
      console.warn('kfSync source', fname, e);
      failed.push(fname);
    }
  }

  // 원본이 없어진 자동 페이지: 알림을 한 번 붙인다(지우지 않는다).
  for (const name of existing) {
    if (used.has(name) || !name.endsWith('.md')) continue;
    try {
      const text = await d.readPage(name);
      if (!text || !isAutoPage(text)) continue;
      if (!text.includes(GONE_NOTE)) {
        await d.writePage(name, markGone(text));
        changes.push({ name, kind: 'source_gone' });
      }
      mine.set(name, true);
    } catch (e) {
      console.warn('kfSync gone', name, e);
    }
  }

  if (mine.size) {
    try {
      const toc = tocPage([...mine].map(([name, gone]) => ({ name, gone })));
      const old = have.has(TOC_NAME) ? await d.readPage(TOC_NAME) : null;
      if ((old ?? '').trim() !== toc.trim()) await d.writePage(TOC_NAME, toc);
    } catch (e) {
      console.warn('kfSync toc', e);
    }
  }

  await d.setItem(SEEN_KEY, JSON.stringify(nextSeen)).catch(() => {});
  const summary = summaryLine(changes, failed);
  if (changes.length && summary) {
    const extra = over.length ? ` · 30개가 넘어 건너뜀: ${over.slice(0, 5).join(', ')}${over.length > 5 ? ` 외 ${over.length - 5}개` : ''}` : '';
    await d.log(`kf-project 자동 갱신 → ${summary.replace(/^📚 [^:]+:\s*/, '')}${extra}`).catch(() => {});
  }
  return { folderMissing: false, sources: sources.length, changes, failed, summary };
}

/**
 * 하루 한 번(마닐라 날짜) 돌기. 바뀐 게 있으면 대화창에 올릴 한 줄, 아니면 null. force = 오늘 이미 했어도.
 * 같은 '읽지 못함'은 한 번만 알린다. 어떤 오류도 밖으로 던지지 않는다. 다 돈 뒤에만 오늘 한 것으로 적는다.
 */
export async function kfSyncIfDue(now = new Date(), force = false): Promise<string | null> {
  const d = deps;
  try {
    const day = brain.manilaDate(now);
    if (!force && (await d.getItem(DAY_KEY).catch(() => null)) === day) return null;
    if (!(await d.available())) return null;
    const r = await runKfSync(force, now);
    await d.setItem(DAY_KEY, day).catch(() => {});
    const key = [...r.failed].sort().join('\n');
    const last = (await d.getItem(FAILED_KEY).catch(() => null)) ?? '';
    if (key !== last) await d.setItem(FAILED_KEY, key).catch(() => {});
    if (r.changes.length) return r.summary;
    if (key === last) return null;
    if (!key || !r.summary) return null;
    await d.log(`kf-project 자동 갱신 → ${r.summary.replace(/^📚 [^:]+:\s*/, '')}`).catch(() => {});
    return r.summary;
  } catch (e) {
    console.warn('kfSync', e);
    return null;
  }
}

/** kf_sync 도구 결과 글. */
export async function kfSyncToolText(): Promise<string> {
  const r = await runKfSync(true);
  if (r.folderMissing) return `${brain.KF_SOURCE_DIR} 폴더가 없어요. Leo-Brain/_원본/kf-project 폴더에 kf-project 파일을 올려 주세요.`;
  if (!r.sources) return `${brain.KF_SOURCE_DIR} 폴더가 비어 있어요. Leo-Brain/_원본/kf-project 폴더에 kf-project 파일을 올려 주세요.`;
  return r.summary ?? `바뀐 내용이 없어요 (원본 ${r.sources}개 확인)`;
}
