// 통화 녹음 요약·처리 기록 보관 파일. 예전엔 AsyncStorage 배열에 넣고 개수로 잘라(요약 200개, 올린 파일
// 2000개, 드라이브 요약 5000개) 오래된 요약이 사라지고, 잘린 기록 탓에 같은 녹음을 다시 올리거나 다시
// 요약하기도 했다. 이제 휴대폰 안 파일(documentDirectory/call-data.json) 하나에 넉넉히 보관하고 백업에도 넣는다.
// React 없이 돈다(백그라운드 작업에서도 씀).
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

import { logError } from './errorLog';
import { formatManila } from './manilaTime';

/** 통화 녹음 하나의 요약. at = 요약한 시각, recordedAt = 실제 통화 시각(알 때). */
export type CallSummary = { id: string; name: string; at: string; summary: string; recordedAt?: string };

export type CallData = {
  version: 1;
  summaries: CallSummary[];
  /** 휴대폰 녹음 폴더에서 이미 올린(또는 건너뛴) 파일 이름들. */
  done: string[];
  /** 드라이브에서 이미 요약한(또는 건너뛴) 파일 id들. */
  driveSummarized: string[];
};

const FILE = 'call-data.json';
const LEGACY = { summaries: 'dorothy.callSummaries', done: 'dorothy.rec.done', driveSummarized: 'dorothy.rec.driveSummarized' };
/** 웹 미리보기 등 파일을 못 쓰는 곳에서만 쓰는 칸. */
const FALLBACK_KEY = 'dorothy.callData';
const MAX_SUMMARIES = 5000;
const MAX_IDS = 20000;

const dir = () => FileSystem.documentDirectory;
const pathOf = () => `${dir()}${FILE}`;

let cache: CallData | null = null;
let loading: Promise<CallData> | null = null;
let writeChain: Promise<unknown> = Promise.resolve();

const empty = (): CallData => ({ version: 1, summaries: [], done: [], driveSummarized: [] });

function normalize(v: unknown): CallData {
  const d = (v && typeof v === 'object' ? v : {}) as Partial<CallData>;
  const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && !!s) : []);
  const sums = Array.isArray(d.summaries)
    ? d.summaries.filter((s): s is CallSummary => !!s && typeof s === 'object' && typeof s.name === 'string' && typeof s.summary === 'string')
    : [];
  return { version: 1, summaries: sums, done: strs(d.done), driveSummarized: strs(d.driveSummarized) };
}

const parseList = (raw: string | null) => {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

async function readFromDisk(): Promise<CallData | null> {
  if (!dir()) {
    const raw = await AsyncStorage.getItem(FALLBACK_KEY);
    return raw ? normalize(JSON.parse(raw)) : null;
  }
  const info = await FileSystem.getInfoAsync(pathOf());
  if (!info.exists) return null;
  // 파일은 있는데 읽기가 실패하면 throw(빈 것으로 덮어쓰지 않게). 내용이 깨졌으면 옆으로 치우고 새로.
  const text = await FileSystem.readAsStringAsync(pathOf());
  try {
    return normalize(JSON.parse(text));
  } catch (e) {
    logError('callStore.parse', e);
    await FileSystem.moveAsync({ from: pathOf(), to: `${dir()}call-data.corrupt-${Date.now()}.json` }).catch(() => {});
    return empty();
  }
}

async function writeNow(d: CallData): Promise<boolean> {
  try {
    const text = JSON.stringify({
      version: 1,
      summaries: d.summaries.slice(-MAX_SUMMARIES),
      done: d.done.slice(-MAX_IDS),
      driveSummarized: d.driveSummarized.slice(-MAX_IDS),
    });
    if (!dir()) {
      await AsyncStorage.setItem(FALLBACK_KEY, text);
      return true;
    }
    const tmp = `${dir()}${FILE}.tmp`;
    await FileSystem.writeAsStringAsync(tmp, text);
    await FileSystem.moveAsync({ from: tmp, to: pathOf() }); // 안드로이드 rename: 한 번에 바꿔치기
    return true;
  } catch (e) {
    logError('callStore.write', e);
    return false;
  }
}

/** 보관 파일을 읽는다(처음 한 번은 예전 AsyncStorage 기록을 옮겨 온다). */
async function load(): Promise<CallData> {
  if (cache) return cache;
  if (!loading) {
    loading = (async () => {
      const disk = await readFromDisk();
      if (disk) return (cache = disk);
      // 처음: 예전 칸들에서 옮겨 온다. 파일에 잘 써진 뒤에만 예전 칸을 지운다.
      const pairs = await AsyncStorage.multiGet([LEGACY.summaries, LEGACY.done, LEGACY.driveSummarized]);
      const raw = Object.fromEntries(pairs) as Record<string, string | null>;
      const migrated = normalize({
        summaries: parseList(raw[LEGACY.summaries]),
        done: parseList(raw[LEGACY.done]),
        driveSummarized: parseList(raw[LEGACY.driveSummarized]),
      });
      if (await writeNow(migrated)) await AsyncStorage.multiRemove(Object.values(LEGACY)).catch(() => {});
      return (cache = migrated);
    })().finally(() => {
      loading = null;
    });
  }
  return loading;
}

/** 바꾼 뒤 저장(한 줄로 세워 서로 덮어쓰지 않게). */
async function mutate(fn: (d: CallData) => void): Promise<void> {
  const d = await load();
  fn(d);
  const job = writeChain.catch(() => {}).then(() => writeNow(d));
  writeChain = job;
  await job;
}

/**
 * 삼성 통화 녹음 파일 이름에서 통화 시각을 읽는다: '홍길동_231105_143022.m4a', '통화 녹음 010…_20231105_143022.m4a'.
 * 파일 이름의 시각은 휴대폰 시각(사장님은 마닐라)이라 마닐라(+08:00)로 본다. 못 읽으면 undefined.
 */
export function parseRecordedAt(name: string): string | undefined {
  const m = /(?:^|[_\s-])(\d{6}|\d{8})[_\s-](\d{6})(?=\D|$)/.exec(name ?? '');
  if (!m) return undefined;
  const d = m[1].length === 6 ? `20${m[1]}` : m[1];
  const y = Number(d.slice(0, 4));
  const mo = Number(d.slice(4, 6));
  const da = Number(d.slice(6, 8));
  const h = Number(m[2].slice(0, 2));
  const mi = Number(m[2].slice(2, 4));
  const se = Number(m[2].slice(4, 6));
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59 || se > 59) return undefined;
  const p = (n: number) => String(n).padStart(2, '0');
  const iso = `${y}-${p(mo)}-${p(da)}T${p(h)}:${p(mi)}:${p(se)}+08:00`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

/** 통화 시각(모르면 요약한 시각). */
export const callTimeOf = (s: CallSummary): string => s.recordedAt || parseRecordedAt(s.name) || s.at;

/** 통화 시각 최신순. */
export function sortByCallTime(list: CallSummary[]): CallSummary[] {
  return [...list].sort((a, b) => (Date.parse(callTimeOf(b)) || 0) - (Date.parse(callTimeOf(a)) || 0));
}

/** '11월 29일 (토) 오후 2:05' — 통화 시각을 모르면 '(요약한 시각)'을 붙인다. */
export function callTimeLabel(s: CallSummary): string {
  const known = !!(s.recordedAt || parseRecordedAt(s.name));
  return `${formatManila(callTimeOf(s))}${known ? '' : ' (요약한 시각)'}`;
}

export async function getSummaries(): Promise<CallSummary[]> {
  try {
    return (await load()).summaries.map((s) => (s.recordedAt ? s : { ...s, recordedAt: parseRecordedAt(s.name) }));
  } catch (e) {
    logError('callStore.read', e);
    return [];
  }
}

/** 요약 하나를 저장(같은 녹음 파일 이름은 한 번만 — 로컬·드라이브 두 경로가 겹쳐도 중복 안 됨). 새로 넣었으면 true. */
export async function addSummary(entry: CallSummary): Promise<boolean> {
  let added = false;
  await mutate((d) => {
    if (d.summaries.some((s) => s.name === entry.name)) return;
    d.summaries.push(entry);
    added = true;
  });
  return added;
}

export async function clearSummaries(): Promise<void> {
  await mutate((d) => {
    d.summaries = [];
  });
}

/** 이미 요약이 저장된 녹음 파일 이름들. */
export async function summarizedNames(): Promise<Set<string>> {
  return new Set((await getSummaries()).map((s) => s.name));
}

export async function getDone(): Promise<Set<string>> {
  try {
    return new Set((await load()).done);
  } catch {
    return new Set();
  }
}

export async function saveDone(done: Set<string>): Promise<void> {
  await mutate((d) => {
    d.done = [...done].slice(-MAX_IDS);
  });
}

export async function getDriveSummarized(): Promise<Set<string>> {
  try {
    return new Set((await load()).driveSummarized);
  } catch {
    return new Set();
  }
}

export async function saveDriveSummarized(ids: Set<string>): Promise<void> {
  await mutate((d) => {
    d.driveSummarized = [...ids].slice(-MAX_IDS);
  });
}

/** 백업에 넣을 내용 전체. 못 읽으면 null(백업에서 빠짐). */
export async function exportCallData(): Promise<CallData | null> {
  try {
    const d = await load();
    return { version: 1, summaries: [...d.summaries], done: [...d.done], driveSummarized: [...d.driveSummarized] };
  } catch (e) {
    logError('callStore.export', e);
    return null;
  }
}

/** 백업에서 되살린다: 요약은 파일 이름으로, 처리 기록은 합집합으로 합친다. 새로 생긴 요약 수를 돌려준다. */
export async function importCallData(raw: unknown): Promise<number> {
  if (!raw || typeof raw !== 'object') return 0;
  const inc = normalize(raw);
  let added = 0;
  await mutate((d) => {
    const names = new Set(d.summaries.map((s) => s.name));
    for (const s of inc.summaries) {
      if (names.has(s.name)) continue;
      names.add(s.name);
      d.summaries.push(s);
      added++;
    }
    d.done = [...new Set([...d.done, ...inc.done])];
    d.driveSummarized = [...new Set([...d.driveSummarized, ...inc.driveSummarized])];
  });
  return added;
}
