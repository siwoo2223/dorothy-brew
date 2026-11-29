// 회의 녹음 기록 보관. 휴대폰 안 파일(documentDirectory/meetings.json) 하나에 넣고(통화 요약 callStore와 같은
// 방식: 한 줄로 세워 쓰고, 임시 파일에 쓴 뒤 바꿔치기), 녹음 파일은 documentDirectory/meetings/ 에 둔다.
// 백업(backup.ts)에는 기록(제목·요약·받아쓰기)만 넣고 녹음 파일은 넣지 않는다(크기).
// React 없이 돈다(도로시 도구 read_meetings가 백그라운드 대화에서도 읽는다).
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

import { logError } from './errorLog';
import { formatManila, manilaDayKey } from './manilaTime';
import { filterMeetings, formatMeetingsForTool, type Meeting } from './meetingText';

export type { Meeting, MeetingStatus } from './meetingText';

type MeetingData = { version: 1; meetings: Meeting[] };
export type MeetingsBackup = MeetingData;

const FILE = 'meetings.json';
const AUDIO_DIR = 'meetings/';
/** 웹 미리보기 등 파일을 못 쓰는 곳에서만. */
const FALLBACK_KEY = 'dorothy.meetingsData';
const CONSENT_KEY = 'dorothy.meetingConsentAck';
/** 녹음 중인 파일(앱이 꺼져도 다음에 살릴 수 있게). */
const RECORDING_KEY = 'dorothy.meetingRecording';
const MAX_MEETINGS = 1000;

const dir = () => FileSystem.documentDirectory;
const pathOf = () => `${dir()}${FILE}`;
export const audioDir = () => (dir() ? `${dir()}${AUDIO_DIR}` : '');

let cache: MeetingData | null = null;
let loading: Promise<MeetingData> | null = null;
let writeChain: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

const empty = (): MeetingData => ({ version: 1, meetings: [] });

function normalizeOne(v: unknown): Meeting | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<Meeting>;
  if (typeof o.id !== 'string' || !o.id || typeof o.startedAt !== 'string') return null;
  const str = (x: unknown) => (typeof x === 'string' ? x : undefined);
  const status = o.status === 'done' || o.status === 'failed' || o.status === 'processing' ? o.status : 'failed';
  return {
    id: o.id,
    title: typeof o.title === 'string' ? o.title : '',
    startedAt: o.startedAt,
    durationSec: Number.isFinite(Number(o.durationSec)) ? Math.max(0, Number(o.durationSec)) : 0,
    audioUri: str(o.audioUri),
    audioBytes: Number.isFinite(Number(o.audioBytes)) ? Number(o.audioBytes) : undefined,
    status,
    stage: str(o.stage),
    error: str(o.error),
    summary: str(o.summary),
    transcript: str(o.transcript),
    note: str(o.note),
    recNote: str(o.recNote),
    engine: o.engine === 'gemini' || o.engine === 'company' ? o.engine : undefined,
    todosFound: Number.isFinite(Number(o.todosFound)) ? Number(o.todosFound) : undefined,
    updatedAt: str(o.updatedAt) ?? o.startedAt,
  };
}

function normalize(v: unknown): MeetingData {
  const d = (v && typeof v === 'object' ? v : {}) as Partial<MeetingData>;
  const list = Array.isArray(d.meetings) ? d.meetings.map(normalizeOne).filter((m): m is Meeting => !!m) : [];
  return { version: 1, meetings: list };
}

async function readFromDisk(): Promise<MeetingData | null> {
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
    logError('meetings.parse', e);
    await FileSystem.moveAsync({ from: pathOf(), to: `${dir()}meetings.corrupt-${Date.now()}.json` }).catch(() => {});
    return empty();
  }
}

async function writeNow(d: MeetingData): Promise<boolean> {
  try {
    const text = JSON.stringify({ version: 1, meetings: d.meetings.slice(-MAX_MEETINGS) });
    if (!dir()) {
      await AsyncStorage.setItem(FALLBACK_KEY, text);
      return true;
    }
    const tmp = `${dir()}${FILE}.tmp`;
    await FileSystem.writeAsStringAsync(tmp, text);
    await FileSystem.moveAsync({ from: tmp, to: pathOf() }); // 안드로이드 rename: 한 번에 바꿔치기
    return true;
  } catch (e) {
    logError('meetings.write', e);
    return false;
  }
}

async function load(): Promise<MeetingData> {
  if (cache) return cache;
  if (!loading) {
    loading = (async () => (cache = (await readFromDisk()) ?? empty()))().finally(() => {
      loading = null;
    });
  }
  return loading;
}

function emit() {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      // 듣는 쪽 오류는 무시
    }
  }
}

/** 바꾼 뒤 저장(한 줄로 세워 서로 덮어쓰지 않게). 저장에 성공했는지 돌려준다. */
async function mutate(fn: (d: MeetingData) => void): Promise<boolean> {
  const d = await load();
  fn(d);
  emit();
  const job = writeChain.catch(() => {}).then(() => writeNow(d));
  writeChain = job;
  return job;
}

/** 기록이 바뀌면 불린다(화면 새로 그리기). 해제 함수를 돌려준다. */
export function subscribeMeetings(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 최신순 전체. 못 읽으면 빈 목록. */
export async function listMeetings(): Promise<Meeting[]> {
  try {
    const d = await load();
    return [...d.meetings].sort((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0));
  } catch (e) {
    logError('meetings.read', e);
    return [];
  }
}

export async function getMeeting(id: string): Promise<Meeting | null> {
  try {
    return (await load()).meetings.find((m) => m.id === id) ?? null;
  } catch {
    return null;
  }
}

/** 새 기록을 넣는다(같은 id가 있으면 바꾼다). */
export async function putMeeting(m: Meeting): Promise<boolean> {
  return mutate((d) => {
    const i = d.meetings.findIndex((x) => x.id === m.id);
    if (i >= 0) d.meetings[i] = m;
    else d.meetings.push(m);
  });
}

/** 일부만 고친다(없으면 아무것도 안 함). */
export async function patchMeeting(id: string, patch: Partial<Meeting>): Promise<void> {
  await mutate((d) => {
    const i = d.meetings.findIndex((x) => x.id === id);
    if (i >= 0) d.meetings[i] = { ...d.meetings[i], ...patch, id, updatedAt: new Date().toISOString() };
  });
}

/** 기록과 녹음 파일을 지운다. */
export async function deleteMeeting(id: string): Promise<void> {
  const m = await getMeeting(id);
  await mutate((d) => {
    d.meetings = d.meetings.filter((x) => x.id !== id);
  });
  if (m?.audioUri) await FileSystem.deleteAsync(m.audioUri, { idempotent: true }).catch(() => {});
}

/** 녹음 파일이 이 폰에 아직 있는지. */
export async function audioExists(uri?: string): Promise<boolean> {
  if (!uri) return false;
  try {
    return (await FileSystem.getInfoAsync(uri)).exists;
  } catch {
    return false;
  }
}

/**
 * 녹음 파일을 회의 폴더로 옮긴다(캐시에 있으면 시스템이 지울 수 있으므로). 옮기지 못하면 원래 자리를 그대로 쓴다.
 * 반환: 쓸 주소와 바이트 크기.
 */
export async function adoptAudio(uri: string, id: string): Promise<{ uri: string; bytes: number }> {
  let out = uri;
  const base = audioDir();
  if (base && !uri.startsWith(base)) {
    try {
      await FileSystem.makeDirectoryAsync(base, { intermediates: true }).catch(() => {});
      const ext = (/\.([a-z0-9]{2,4})$/i.exec(uri)?.[1] ?? 'aac').toLowerCase();
      const to = `${base}${id}.${ext}`;
      await FileSystem.moveAsync({ from: uri, to });
      out = to;
    } catch (e) {
      logError('meetings.adopt', e);
    }
  }
  let bytes = 0;
  try {
    const info = await FileSystem.getInfoAsync(out);
    bytes = info.exists && 'size' in info ? (info.size ?? 0) : 0;
  } catch {
    // 크기를 모르면 0
  }
  return { uri: out, bytes };
}

// ── 정리 중인 회의(이 실행 안에서만) ─────────────────────────────────────────────
// 앱이 정리 도중 꺼지면 기록은 'processing'으로 남는다. 지금 실제로 돌고 있는지 여기서 알고, 아니면 화면이
// '정리가 멈췄어요 — 다시 정리'를 보여 준다.
const running = new Set<string>();
export function markProcessing(id: string, on: boolean) {
  if (on) running.add(id);
  else running.delete(id);
  emit();
}
export function isProcessingNow(id: string): boolean {
  return running.has(id);
}

// ── 지금 녹음 중인지(이 실행) + 녹음 중인 파일 표시(앱이 꺼져도 남음) ───────────────────
let recordingActive = false;
export function setRecordingActive(on: boolean) {
  recordingActive = on;
  emit();
}
export function isRecordingActive(): boolean {
  return recordingActive;
}

export type RecordingMarker = { uri: string; startedAt: string; bitRate: number };

export async function markRecording(m: RecordingMarker | null): Promise<void> {
  try {
    if (m) await AsyncStorage.setItem(RECORDING_KEY, JSON.stringify(m));
    else await AsyncStorage.removeItem(RECORDING_KEY);
  } catch (e) {
    logError('meetings.marker', e);
  }
}

/** 지난번에 저장하지 못하고 끝난 녹음(파일이 남아 있을 때만). 지금 녹음 중이면 null. */
export async function readInterruptedRecording(): Promise<(RecordingMarker & { bytes: number }) | null> {
  if (recordingActive) return null;
  try {
    const raw = await AsyncStorage.getItem(RECORDING_KEY);
    if (!raw) return null;
    const m = JSON.parse(raw) as Partial<RecordingMarker>;
    if (typeof m?.uri !== 'string' || typeof m.startedAt !== 'string') {
      await markRecording(null);
      return null;
    }
    const info = await FileSystem.getInfoAsync(m.uri);
    const bytes = info.exists && 'size' in info ? (info.size ?? 0) : 0;
    if (!info.exists || bytes < 2048) {
      // 파일이 없거나 비었다: 살릴 게 없다.
      if (info.exists) await FileSystem.deleteAsync(m.uri, { idempotent: true }).catch(() => {});
      await markRecording(null);
      return null;
    }
    return { uri: m.uri, startedAt: m.startedAt, bitRate: Number(m.bitRate) || 32000, bytes };
  } catch {
    return null;
  }
}

// ── 녹음 동의 안내(처음 한 번) ────────────────────────────────────────────────
export async function consentAcked(): Promise<boolean> {
  try {
    return !!(await AsyncStorage.getItem(CONSENT_KEY));
  } catch {
    return false;
  }
}
export async function ackConsent(): Promise<void> {
  await AsyncStorage.setItem(CONSENT_KEY, new Date().toISOString()).catch(() => {});
}

// ── 도로시 도구(read_meetings) ───────────────────────────────────────────────
/** read_meetings: 찾는 말·기간(마닐라 날짜)으로 찾아 글로 돌려준다. */
export async function searchMeetingsForTool(q: { keyword?: string | null; from?: string | null; to?: string | null }): Promise<string> {
  const all = await listMeetings();
  if (!all.length) return '저장된 회의 기록이 없음 (메뉴의 🎙️ 회의 녹음으로 녹음하면 정리돼 쌓여요)';
  const found = filterMeetings(all, q, (iso) => manilaDayKey(new Date(iso)));
  if (!found.length) {
    const recent = all.slice(0, 5).map((m) => `- ${formatManila(m.startedAt)} · ${m.title || '제목 없는 회의'}`).join('\n');
    return `조건에 맞는 회의가 없음. 최근 회의:\n${recent}`;
  }
  return formatMeetingsForTool(found, q.keyword, (iso) => formatManila(iso));
}

// ── 백업 ─────────────────────────────────────────────────────────────────────
/** 백업에 넣을 내용(녹음 파일 주소는 빼고 — 다른 폰에선 쓸모없다). 못 읽으면 null. */
export async function exportMeetings(): Promise<MeetingsBackup | null> {
  try {
    const d = await load();
    if (!d.meetings.length) return null;
    const meetings = d.meetings.map((m) => {
      const c: Meeting = { ...m };
      delete c.audioUri;
      delete c.audioBytes;
      delete c.stage;
      return c;
    });
    return { version: 1, meetings };
  } catch (e) {
    logError('meetings.export', e);
    return null;
  }
}

/** 백업에서 되살린다(같은 id는 이 폰 것을 둔다). 새로 생긴 수를 돌려준다. */
export async function importMeetings(raw: unknown): Promise<number> {
  if (!raw || typeof raw !== 'object') return 0;
  const inc = normalize(raw);
  let added = 0;
  await mutate((d) => {
    const ids = new Set(d.meetings.map((m) => m.id));
    for (const m of inc.meetings) {
      if (ids.has(m.id)) continue;
      ids.add(m.id);
      // 정리 중이던 백업은 '멈춤'으로(이 폰엔 녹음 파일이 없어 다시 정리할 수 없다).
      d.meetings.push(m.status === 'processing' ? { ...m, status: 'failed', error: '백업 당시 정리 중이었어요.' } : m);
      added++;
    }
  });
  return added;
}
