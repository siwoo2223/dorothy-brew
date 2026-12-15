import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

import { readActivity } from './activityLog';
import * as callStore from './callStore';
import { maskText } from './secretMask';
import { archiveChatTurns, readChatArchive } from './chatArchive';
import { logError } from './errorLog';
import * as google from './google';
import { peekIncoming, peekIncomingStyle } from './incoming';
import { manilaDayKey } from './manilaTime';
import * as meetings from './meetings';
import { cancelDailyBriefing, cancelNightlyPlan, cancelReceivablesWeekly, cancelWeeklyReport, ensureNotificationPermission, armDailyBriefing, RECEIVABLES_WEEKDAY_KEY, receivablesWeekday, scheduleNightlyPlan, scheduleReceivablesWeekly, scheduleWeeklyReport } from './notifications';
import type { AppState } from './store';
import type { ChatTurn } from './types';
import { emptyRooms, type RoomsState } from './rooms';
import { loadRooms } from './roomStorage';

/**
 * 도로시 백업: 사장님의 기억·할 일·설정(과 v2부터 견적 보관함·단가·일지·말투·최근 대화·통화 요약)을 구글
 * 드라이브의 '도로시 백업' 폴더에 JSON으로 올린다. 폰을 잃어버리거나 바꿔도 복구할 수 있게.
 * API 키·회사 토큰·서버 두뇌 키 같은 비밀은 백업에 넣지 않는다(보안).
 * 드라이브는 통화 녹음 백업과 같은 권한(앱이 만든 파일만)을 쓴다. 카톡·문자 알림 기록(dorothy-history.jsonl)은
 * 크기가 커서 같은 폴더에 따로 한 파일로 올린다(바뀌었을 때만).
 * React 없이 돈다(백그라운드 작업에서도 부름) — 상태를 안 주면 저장소에서 직접 읽는다.
 */

const FOLDER = '도로시 백업';
const PREFIX = 'dorothy-backup-';
const HISTORY_FILE = 'dorothy-history.jsonl';
/** 백업에 넣을 최근 대화 수(앱이 보관하는 최근 대화와 같음). */
const CHAT_IN_BACKUP = 300;
/** 대화방 하나당 백업에 싣는 최근 턴 수. */
const ROOM_IN_BACKUP = 120;

const LAST_OK_KEY = 'dorothy.backupLast';
const LAST_ERROR_KEY = 'dorothy.backupLastError';
const DAY_KEY = 'dorothy.backupDay';
const RETRY_AT_KEY = 'dorothy.backupRetryAt';
const HISTORY_SENT_KEY = 'dorothy.backupHistorySent';
/** 가득 차서 따로 떼어 둔 옛 기록 파일(dorothy-history-<n>.jsonl, InboxStore.kt)과 이미 올린 것 목록. */
const ROTATED_HISTORY = /^dorothy-history-\d+\.jsonl$/;
const ROTATED_SENT_KEY = 'dorothy.backupHistoryRotated';
/**
 * 옛 대화 보관함(chat-archive.json, 앱 저장소의 최근 300턴보다 오래된 대화)은 따로 한 파일로 올린다.
 * 이름은 'dorothy-chat-archive-<시각>.json'. 이 폰이 올린 파일만 같은 파일에 덮어쓰고(계정별로 기억),
 * 다른 폰이 올린 파일은 절대 덮어쓰지 않는다(새 폰의 작은 보관함이 옛 폰의 큰 보관함을 지우지 않게).
 * 복구할 때는 이 이름의 파일을 모두(최근 것부터 몇 개) 받아 같은 id는 한 번만 합친다.
 */
const ARCHIVE_PREFIX = 'dorothy-chat-archive-';
const ARCHIVE_LOCAL = 'chat-archive.json';
const ARCHIVE_SENT_KEY = 'dorothy.backupArchiveSent';
const ARCHIVE_RESTORE_MAX = 8;

export type Backup = {
  version: 1 | 2;
  savedAt: string;
  profile: AppState['profile'];
  memories: AppState['memories'];
  tasks: AppState['tasks'];
  followups: AppState['followups'];
  routines: AppState['routines'];
  sailings: AppState['sailings'];
  expenses: AppState['expenses'];
  todoRooms: string[];
  fxRooms: string[];
  settings: {
    model: AppState['model'];
    briefingHour: AppState['briefingHour'];
    planHour: AppState['planHour'];
    weeklyReportDay: AppState['weeklyReportDay'];
    speechRate: AppState['speechRate'];
    voiceId: AppState['voiceId'];
    voiceOnOpen: AppState['voiceOnOpen'];
    companyUrl: AppState['companyUrl'];
    // ── v2 ──
    autoUpgrade?: AppState['autoUpgrade'];
    voiceHiAccuracy?: AppState['voiceHiAccuracy'];
    voiceAutoSend?: AppState['voiceAutoSend'];
    /** 서버 두뇌 주소·모델(키는 빼고). */
    serverBrain?: { url: string; model: string };
  };
  // ── v2 ──
  documents?: AppState['documents'];
  pricing?: AppState['pricing'];
  journal?: AppState['journal'];
  styleProfile?: AppState['styleProfile'];
  chat?: AppState['chat'];
  /** 팀별 대화방 등(방마다 최근 ROOM_IN_BACKUP 턴). 예전 백업엔 없다 → 복구하면 예전 대화는 main 으로. */
  rooms?: RoomsState;
  chatSummary?: string;
  chatSummaryUpto?: number;
  todoCandidates?: AppState['todoCandidates'];
  /** 통화 녹음 요약·처리 기록. */
  calls?: callStore.CallData;
  /**
   * 이 폰에만 있던 작은 설정(비밀 아님): 업무 패턴의 '내 이름', 받아쓰기로 배운 단어장,
   * 그리고 keys(저장소 칸 이름 → 값): 브리핑 평가·통화 기록·시트 목록·개발 요청 목록·사용료 계기판·미수금 알림 요일.
   */
  device?: { companyOwner?: string; voiceVocab?: unknown; keys?: Record<string, unknown> };
  /** '확인할 기억'(아직 승인 안 한 것). */
  memoryQueue?: AppState['memoryQueue'];
  /** 회의 녹음 기록(제목·요약·받아쓰기 — 녹음 파일은 크기 때문에 빼고). */
  meetings?: meetings.MeetingsBackup;
};

/** 저장소 밖에서 따로 저장하는 작은 설정 칸(store.tsx KEYS에 없음). */
const DEVICE_KEYS = { companyOwner: 'dorothy.companyOwner', voiceVocab: 'dorothy.voiceVocab' } as const;
/**
 * 그대로 옮기는 칸(JSON). 복구할 때는 이 폰에 그 칸이 아예 없을 때만 쓴다(이 폰의 것을 덮어쓰지 않는다).
 * 비밀(토큰·키)이 든 칸은 넣지 않는다.
 */
export const COPY_KEYS = [
  'dorothy.briefFeedback', // 아침 정리 항목 평가(👍/그만) — morningBrief.ts
  'dorothy.callHistory', // 통화 기록 — calls.ts
  'dorothy.sheets', // 연결한 구글 시트 목록 — sheets.ts
  'dorothy.devRequests', // 개발 요청 목록(GitHub에서 받아 둔 것) — devRequest.ts
  'dorothy.topics', // 주제별 대화: 사장님이 만든 폴더·낱말·직접 옮긴 기록(대화 글은 없음) — topics.ts
  'dorothy.costMeter', // 사용료 계기판(추정)·월 한도 — costMeter.ts
  RECEIVABLES_WEEKDAY_KEY, // 주간 미수금 알림 요일 — notifications.ts
] as const;

async function readDeviceSettings(): Promise<Backup['device']> {
  const out: NonNullable<Backup['device']> = {};
  try {
    const owner = await AsyncStorage.getItem(DEVICE_KEYS.companyOwner);
    if (owner) out.companyOwner = owner;
  } catch (e) {
    logError('backup.read:companyOwner', e);
  }
  try {
    const raw = await AsyncStorage.getItem(DEVICE_KEYS.voiceVocab);
    if (raw) out.voiceVocab = JSON.parse(raw);
  } catch (e) {
    logError('backup.read:voiceVocab', e);
  }
  const keys: Record<string, unknown> = {};
  for (const k of COPY_KEYS) {
    try {
      const raw = await AsyncStorage.getItem(k);
      if (raw != null) keys[k] = JSON.parse(raw);
    } catch (e) {
      logError(`backup.read:${k}`, e);
    }
  }
  if (Object.keys(keys).length) out.keys = keys;
  return Object.keys(out).length ? out : undefined;
}

/**
 * 백업 속 작은 설정을 되살린다(합치기: '내 이름'은 이 폰에 없을 때만, 단어장은 고친 기록을 합침).
 * 화면(복구 버튼)에서만 부른다.
 */
export async function restoreDeviceSettings(b: Backup): Promise<void> {
  const d = b.device;
  if (!d) return;
  if (d.keys && typeof d.keys === 'object') {
    for (const k of COPY_KEYS) {
      if (!(k in d.keys) || d.keys[k] == null) continue;
      try {
        if ((await AsyncStorage.getItem(k)) == null) await AsyncStorage.setItem(k, JSON.stringify(d.keys[k]));
      } catch (e) {
        logError(`backup.restore:${k}`, e);
      }
    }
  }
  if (d.companyOwner) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const company: typeof import('./company') = require('./company');
    if (!(await company.getCompanyOwner())) await company.setCompanyOwner(d.companyOwner);
  }
  if (d.voiceVocab) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const vocab: typeof import('./voiceVocab') = require('./voiceVocab');
    await vocab.mergeVoiceVocab(d.voiceVocab);
  }
}

/** 백업에 담을 안전한 데이터만 추린다(비밀 제외). 최근 대화는 300턴까지. */
export function buildBackup(s: AppState, calls?: callStore.CallData | null): Backup {
  const chat = s.chat ?? [];
  const chatTail = chat.slice(-CHAT_IN_BACKUP);
  const dropped = chat.length - chatTail.length;
  return {
    version: 2,
    savedAt: new Date().toISOString(),
    profile: s.profile,
    memories: s.memories ?? [],
    tasks: s.tasks ?? [],
    followups: s.followups ?? [],
    routines: s.routines ?? [],
    sailings: s.sailings ?? [],
    expenses: s.expenses ?? [],
    todoRooms: s.todoRooms ?? [],
    fxRooms: s.fxRooms ?? [],
    settings: {
      model: s.model,
      briefingHour: s.briefingHour,
      planHour: s.planHour,
      weeklyReportDay: s.weeklyReportDay,
      speechRate: s.speechRate,
      voiceId: s.voiceId,
      voiceOnOpen: s.voiceOnOpen,
      companyUrl: s.companyUrl,
      autoUpgrade: s.autoUpgrade,
      voiceHiAccuracy: s.voiceHiAccuracy,
      voiceAutoSend: s.voiceAutoSend,
      serverBrain: s.serverBrain?.url ? { url: s.serverBrain.url, model: s.serverBrain.model ?? '' } : undefined,
    },
    documents: s.documents ?? [],
    pricing: s.pricing,
    journal: s.journal ?? [],
    styleProfile: s.styleProfile,
    // 카드번호·비밀번호·인증번호는 드라이브에 올리기 전에 가린다(예전에 가리기 전 저장된 대화도).
    chat: chatTail.map((t) => {
      const text = maskText(t.text, { otp: true });
      return text === t.text ? t : { ...t, text };
    }),
    rooms: roomsForBackup(s.rooms),
    chatSummary: maskText(s.chatSummary ?? '', { otp: true }),
    chatSummaryUpto: Math.max(0, (s.chatSummaryUpto ?? 0) - dropped),
    todoCandidates: s.todoCandidates ?? [],
    calls: calls ?? undefined,
    memoryQueue: s.memoryQueue ?? [],
  };
}

/** 대화방을 백업 모양으로: 방마다 최근 ROOM_IN_BACKUP 턴, 카드번호·비밀번호·인증번호는 가린다. */
export function roomsForBackup(r: RoomsState | undefined): RoomsState {
  const out = emptyRooms();
  for (const [room, list] of Object.entries(r?.turns ?? {})) {
    if (!Array.isArray(list) || !list.length) continue;
    out.turns[room] = list.slice(-ROOM_IN_BACKUP).map((t) => {
      const text = maskText(t.text, { otp: true });
      return text === t.text ? t : { ...t, text };
    });
  }
  for (const [room, info] of Object.entries(r?.info ?? {})) out.info[room] = info;
  return out;
}

/**
 * 복구할 '확인할 기억'을 지금 줄에 합친다: 이미 기억이 됐거나(memories) 줄에 있는 id는 빼고, 줄 길이 max를 지킨다.
 * 새로 더한 수와 합친 줄.
 */
export function mergeMemoryQueue<T extends { id: string }>(queue: readonly T[], incoming: unknown, memories: readonly { id: string }[], max: number): { merged: T[]; added: number } {
  const have = new Set([...queue, ...memories].map((x) => x.id));
  const add: T[] = [];
  for (const x of Array.isArray(incoming) ? (incoming as T[]) : []) {
    if (!x || typeof x.id !== 'string' || !x.id || have.has(x.id)) continue;
    have.add(x.id);
    add.push(x);
  }
  return { merged: [...queue, ...add].slice(-max), added: add.length };
}

/** 백업에 든 주요 항목 수(복구 전에 보여 주고, 빈 백업을 가려내는 데 쓴다). */
export function backupCounts(b: Partial<Backup> | null | undefined): { memories: number; tasks: number; followups: number; chat: number; documents: number } {
  const n = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return { memories: n(b?.memories), tasks: n(b?.tasks), followups: n(b?.followups), chat: n(b?.chat), documents: n(b?.documents) };
}

/** 지킬 것이 없는 상태·백업인지(기억·할 일·회신·대화·문서가 모두 없음). 새 폰·새로 설치한 직후가 이렇다. */
export function isTrivialBackup(b: Partial<Backup> | Partial<AppState> | null | undefined): boolean {
  const c = backupCounts(b as Partial<Backup>);
  return c.memories + c.tasks + c.followups + c.chat + c.documents === 0;
}

/**
 * 받아 본 백업들(이름 = 시각순 정렬용) 중 되살릴 것: 가장 최근의 '비어 있지 않은' 백업. 새 폰이 빈 백업을 올려
 * 가장 최근 파일이 비어 있어도 그 앞의 제대로 된 백업을 고른다. 모두 비었거나 못 읽었으면 null.
 */
export function pickRestoreCandidate<T extends { name: string; backup: Partial<Backup> | null }>(list: readonly T[]): T | null {
  const sorted = [...list].sort((a, b) => b.name.localeCompare(a.name));
  return sorted.find((x) => x.backup && !isTrivialBackup(x.backup)) ?? null;
}

/** 저장소 칸 이름(store.tsx의 KEYS와 같아야 한다). 백그라운드에서 React 저장소 없이 상태를 읽을 때 쓴다. */
const STORED: Partial<Record<keyof AppState, string>> = {
  profile: 'dorothy.profile',
  memories: 'dorothy.memories',
  tasks: 'dorothy.tasks',
  followups: 'dorothy.followups',
  routines: 'dorothy.routines',
  sailings: 'dorothy.sailings',
  expenses: 'dorothy.expenses',
  todoRooms: 'dorothy.todoRooms',
  fxRooms: 'dorothy.fxRooms',
  model: 'dorothy.model',
  planHour: 'dorothy.planHour',
  weeklyReportDay: 'dorothy.weeklyReportDay',
  speechRate: 'dorothy.speechRate',
  voiceId: 'dorothy.voiceId',
  voiceOnOpen: 'dorothy.voiceOnOpen',
  companyUrl: 'dorothy.companyUrl',
  autoUpgrade: 'dorothy.autoUpgrade',
  voiceHiAccuracy: 'dorothy.voiceHiAccuracy',
  voiceAutoSend: 'dorothy.voiceAutoSend',
  serverBrain: 'dorothy.serverBrain',
  documents: 'dorothy.documents',
  pricing: 'dorothy.pricing',
  journal: 'dorothy.journal',
  styleProfile: 'dorothy.styleProfile',
  chat: 'dorothy.chat',
  chatSummary: 'dorothy.chatSummary',
  chatSummaryUpto: 'dorothy.chatSummaryUpto',
  todoCandidates: 'dorothy.todoCandidates',
  memoryQueue: 'dorothy.memoryQueue',
};

/**
 * 목록 칸. 읽지 못한 채 백업하면 빈 목록이 올라가고, 복구는 가장 최근 백업을 고르므로 그 빈 백업이 뽑힌다 —
 * 그래서 이 중 하나라도 못 읽었으면 자동 백업을 건너뛴다(다음 기회에 다시).
 */
const LIST_KEYS = new Set<string>(['memories', 'tasks', 'followups', 'routines', 'sailings', 'expenses', 'todoRooms', 'fxRooms', 'documents', 'journal', 'chat', 'todoCandidates', 'memoryQueue', 'rooms']);

/**
 * 백그라운드용: 저장소에서 백업에 필요한 칸만 읽어 상태 모양으로 만든다. 못 읽은 칸은 비워 두고
 * `failed`가 있으면 그 이름을 적는다. 앱이 아직 합치지 않은 받은 함 것도 넣는다.
 */
export async function readStoredState(failed?: string[]): Promise<AppState> {
  const out: Record<string, unknown> = {};
  for (const [k, storageKey] of Object.entries(STORED)) {
    try {
      const raw = await AsyncStorage.getItem(storageKey as string);
      if (raw != null) out[k] = JSON.parse(raw);
    } catch (e) {
      logError(`backup.read:${k}`, e);
      failed?.push(k);
    }
  }
  // 대화방은 방마다 따로 저장돼 있다(roomStorage). 못 읽으면 빈 방으로 올리지 않게 실패로 적는다.
  const rooms = await loadRooms(AsyncStorage);
  if (rooms.failed) failed?.push('rooms');
  out.rooms = rooms.rooms;
  try {
    const hour = await AsyncStorage.getItem('dorothy.briefingHour');
    out.briefingHour = hour ? Number(hour) : null;
  } catch {
    out.briefingHour = null;
  }
  const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  // 확인을 기다리는 '확인할 기억'(pending)은 아직 기억이 아니다 — 백업에 기억으로 싣지 않는다.
  const incomingMem = await peekIncoming<AppState['memories'][number] & { pending?: boolean }>('memories')
    .then((b) => b.items)
    .catch(() => []);
  const pendingMem = incomingMem.filter((m) => !m.pending);
  // 확인을 기다리는 것은 '확인할 기억' 줄로 싣는다(앱이 합칠 때와 같이).
  const queuedMem = incomingMem.filter((m) => m.pending).map(({ pending: _p, ...m }) => m);
  const pendingCand = await peekIncoming<AppState['todoCandidates'][number]>('todoCandidates').then((b) => b.items).catch(() => []);
  const pendingStyle = await peekIncomingStyle().catch(() => null);
  const memIds = new Set(arr<{ id: string }>(out.memories).map((m) => m.id));
  const candIds = new Set(arr<{ id: string }>(out.todoCandidates).map((m) => m.id));
  const queueIds = new Set([...arr<{ id: string }>(out.memoryQueue), ...arr<{ id: string }>(out.memories)].map((m) => m.id));
  const style = (out.styleProfile && typeof out.styleProfile === 'object' ? out.styleProfile : {}) as AppState['styleProfile'];
  return {
    ...out,
    profile: (out.profile as AppState['profile']) ?? { name: '', about: '' },
    memories: [...arr<AppState['memories'][number]>(out.memories), ...pendingMem.filter((m) => !memIds.has(m.id))],
    todoCandidates: [...arr<AppState['todoCandidates'][number]>(out.todoCandidates), ...pendingCand.filter((c) => !candIds.has(c.id))],
    memoryQueue: [...arr<AppState['memoryQueue'][number]>(out.memoryQueue), ...queuedMem.filter((m) => !queueIds.has(m.id))],
    styleProfile: pendingStyle && pendingStyle.learnedAt > String(style.learnedAt ?? '') ? { ...style, mirror: style.mirror ?? true, ...pendingStyle } : style,
  } as AppState;
}

/** 구글이 연결돼 있고 드라이브를 쓸 계정이 있는지. */
export async function backupReady(): Promise<boolean> {
  return google.driveReady();
}

export type BackupStatus = {
  /** 마지막으로 성공한 백업. */
  last?: { at: string; name: string; size: number; account: string };
  /** 마지막 자동 백업 실패(성공하면 지워짐). */
  error?: { at: string; message: string; account: string };
};

export async function backupStatus(): Promise<BackupStatus> {
  const read = async (k: string) => {
    try {
      const raw = await AsyncStorage.getItem(k);
      return raw ? JSON.parse(raw) : undefined;
    } catch {
      return undefined;
    }
  };
  return { last: await read(LAST_OK_KEY), error: await read(LAST_ERROR_KEY) };
}

/** 백업을 드라이브에 올린다. 상태를 안 주면 저장소에서 읽는다. 반환: 파일 이름·바이트 크기·계정. */
export async function backupToDrive(s?: AppState): Promise<{ name: string; size: number; account: string }> {
  const account = await google.driveAccountEmail();
  const state = s ?? (await readStoredState());
  const json = JSON.stringify({
    ...buildBackup(state, await callStore.exportCallData()),
    device: await readDeviceSettings(),
    meetings: (await meetings.exportMeetings()) ?? undefined,
    // '도로시가 한 일' 기록(activityLog — 적을 때 이미 가림). 복구하지는 않고 보관용.
    activity: await readActivity().catch(() => []),
  });
  // 파일 이름 시각은 마닐라 기준(정렬용).
  const m = new Date(Date.now() + 8 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${m.getUTCFullYear()}${p(m.getUTCMonth() + 1)}${p(m.getUTCDate())}-${p(m.getUTCHours())}${p(m.getUTCMinutes())}`;
  // UTF-8(한글) → base64 는 btoa 로 안 되므로 임시 파일을 거쳐 base64 로 읽는다.
  const tmp = `${FileSystem.cacheDirectory}dorothy-backup.json`;
  await FileSystem.writeAsStringAsync(tmp, json);
  const base64 = await FileSystem.readAsStringAsync(tmp, { encoding: FileSystem.EncodingType.Base64 });
  await FileSystem.deleteAsync(tmp, { idempotent: true }).catch(() => {});
  const folderId = await google.ensureDriveFolder(FOLDER, account);
  const res = await google.uploadToDrive({ folderId, name: `${PREFIX}${stamp}.json`, mimeType: 'application/json', base64, email: account });
  const done = { at: new Date().toISOString(), name: res.name, size: res.size, account };
  await AsyncStorage.setItem(LAST_OK_KEY, JSON.stringify(done)).catch(() => {});
  await AsyncStorage.removeItem(LAST_ERROR_KEY).catch(() => {});
  // 카톡·문자 알림 기록 파일도(바뀌었을 때만). 실패해도 백업 자체는 성공으로 둔다.
  // 떼어 둔 옛 기록을 먼저 올린다: 그게 드라이브에 없는데 지금 파일(새로 시작해 작다)로 덮어쓰면 드라이브에서 옛 기록이 빠진다.
  const rotatedOk = await uploadRotatedHistory(folderId, account).then(
    () => true,
    (e) => {
      logError('backup.history', e);
      return false;
    },
  );
  if (rotatedOk) await uploadHistoryIfChanged(folderId, account).catch((e) => logError('backup.history', e));
  await uploadChatArchiveIfChanged(folderId, account, stamp).catch((e) => logError('backup.archive', e));
  return { name: res.name, size: res.size, account };
}

/** 옛 대화 보관함을 드라이브에 올린다(바뀌었을 때만, 이 폰이 올린 파일만 덮어씀 — ARCHIVE_PREFIX 설명). */
async function uploadChatArchiveIfChanged(folderId: string, account: string, stamp: string): Promise<void> {
  const dir = FileSystem.documentDirectory;
  if (!dir) return;
  const uri = `${dir}${ARCHIVE_LOCAL}`;
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || !('size' in info) || !info.size) return;
  const raw = await AsyncStorage.getItem(ARCHIVE_SENT_KEY).catch(() => null);
  let sent: Record<string, { id: string; size: number; name: string }> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) sent = parsed as typeof sent;
  } catch {
    sent = {};
  }
  const mine = sent[account];
  if (mine && mine.size === info.size) return;
  let up: { id: string; size: number } | null = null;
  let name = mine?.name ?? `${ARCHIVE_PREFIX}${stamp}.json`;
  if (mine?.id) {
    // 이 폰이 올렸던 파일이 아직 있으면 그 파일을 고친다. 지워졌으면 새로 올린다.
    const still = (await google.listDriveFiles(folderId, { nameContains: ARCHIVE_PREFIX, max: 50, email: account })).some((f) => f.id === mine.id);
    if (still) up = await google.uploadFileUriToDrive({ folderId, name, mimeType: 'application/json', uri, existingId: mine.id, email: account });
  }
  if (!up) {
    name = `${ARCHIVE_PREFIX}${stamp}.json`;
    up = await google.uploadFileUriToDrive({ folderId, name, mimeType: 'application/json', uri, email: account });
  }
  sent[account] = { id: up.id, size: info.size, name };
  await AsyncStorage.setItem(ARCHIVE_SENT_KEY, JSON.stringify(sent));
}

function isTurn(x: unknown): x is ChatTurn {
  const t = x as ChatTurn;
  return !!t && typeof t === 'object' && typeof t.id === 'string' && !!t.id && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string';
}

/**
 * 드라이브의 옛 대화 보관함 파일(들)을 받아 이 폰 보관함에 합친다(같은 id는 한 번만). 지금 앱에 있는 최근 대화와
 * 겹치는 턴은 넣지 않는다. 새로 들어간 턴 수. email = 백업을 고른 계정.
 */
export async function restoreChatArchive(email: string, live: readonly ChatTurn[] = []): Promise<number> {
  const folderId = await google.findDriveFolder(FOLDER, email);
  if (!folderId) return 0;
  const files = (await google.listDriveFiles(folderId, { nameContains: ARCHIVE_PREFIX, orderBy: 'name desc', max: ARCHIVE_RESTORE_MAX, email })).filter((f) =>
    f.name.startsWith(ARCHIVE_PREFIX),
  );
  if (!files.length) return 0;
  const liveIds = new Set(live.map((t) => t.id));
  const byId = new Map<string, ChatTurn>();
  for (const f of files) {
    let uri = '';
    try {
      uri = await google.downloadDriveFileToTemp(f.id, 'json', email);
      const parsed: unknown = JSON.parse(await FileSystem.readAsStringAsync(uri));
      if (Array.isArray(parsed)) for (const t of parsed) if (isTurn(t) && !liveIds.has(t.id) && !byId.has(t.id)) byId.set(t.id, t);
    } catch (e) {
      logError('backup.restoreArchive', e);
    } finally {
      if (uri) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    }
  }
  if (!byId.size) return 0;
  const before = new Set((await readChatArchive()).map((t) => t.id));
  const fresh = [...byId.values()].filter((t) => !before.has(t.id)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  if (!fresh.length) return 0;
  await archiveChatTurns(fresh);
  return fresh.length;
}

/** 휴대폰에 쌓인 카톡·문자 알림 기록(dorothy-history.jsonl)을 드라이브의 같은 파일로 올린다(크기가 바뀌었을 때만). */
async function uploadHistoryIfChanged(folderId: string, account: string): Promise<void> {
  const dir = FileSystem.documentDirectory;
  if (!dir) return;
  const uri = `${dir}${HISTORY_FILE}`;
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || !('size' in info) || !info.size) return;
  const sentRaw = await AsyncStorage.getItem(HISTORY_SENT_KEY).catch(() => null);
  const sent = sentRaw ? (JSON.parse(sentRaw) as { size: number; id: string; account: string }) : null;
  if (sent && sent.size === info.size && sent.account === account) return;
  // 이름이 정확히 같은 것만(드라이브의 'name contains'는 떼어 둔 dorothy-history-1.jsonl 같은 것도 고를 수 있다).
  const existing = (await google.listDriveFiles(folderId, { nameContains: HISTORY_FILE, max: 20, email: account })).find((f) => f.name === HISTORY_FILE);
  const up = await google.uploadFileUriToDrive({
    folderId,
    name: HISTORY_FILE,
    mimeType: 'application/x-ndjson',
    uri,
    existingId: existing?.id,
    email: account,
  });
  await AsyncStorage.setItem(HISTORY_SENT_KEY, JSON.stringify({ size: info.size, id: up.id, account }));
}

/**
 * 기록 파일이 40MB를 넘으면 폰은 지우지 않고 dorothy-history-<n>.jsonl로 떼어 두고 새 파일을 시작한다(InboxStore.kt).
 * 떼어 둔 파일은 다시 바뀌지 않으므로 계정마다 한 번씩만 같은 이름으로 올린다. 드라이브에 같은 이름·같은 크기가
 * 있으면 건너뛰고, 크기가 다르면(다른 폰의 것) 덮어쓰지 않고 새로 올린다.
 */
async function uploadRotatedHistory(folderId: string, account: string): Promise<void> {
  const dir = FileSystem.documentDirectory;
  if (!dir) return;
  const names = (await FileSystem.readDirectoryAsync(dir).catch(() => [] as string[])).filter((n) => ROTATED_HISTORY.test(n)).sort();
  if (!names.length) return;
  const raw = await AsyncStorage.getItem(ROTATED_SENT_KEY).catch(() => null);
  const parsed: unknown = raw ? JSON.parse(raw) : [];
  const sent = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  for (const name of names) {
    const tag = `${account}|${name}`;
    if (sent.includes(tag)) continue;
    const uri = `${dir}${name}`;
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || !('size' in info) || !info.size) continue;
    const same = (await google.listDriveFiles(folderId, { nameContains: name, max: 20, email: account })).find((f) => f.name === name && f.size === info.size);
    if (!same) await google.uploadFileUriToDrive({ folderId, name, mimeType: 'application/x-ndjson', uri, email: account });
    sent.push(tag);
    await AsyncStorage.setItem(ROTATED_SENT_KEY, JSON.stringify(sent));
  }
}

let autoRun: Promise<void> | null = null;

/**
 * 하루에 한 번(마닐라 날짜 기준) 자동 백업한다(드라이브 계정이 있을 때). 실패하면 이유를 남겨 백업 카드에
 * 보여 주고, 2시간 뒤에 다시 시도한다. 한 번에 하나만 돈다. 상태를 안 주면(백그라운드) 저장소에서 읽는다.
 * `held`: 앱 저장소가 읽지 못해 보류 중인 칸. 목록 칸이 하나라도 보류·못 읽음이면 이번엔 건너뛴다
 * (오늘 했다고 적지 않으니 다음에 다시 해 본다).
 */
export function autoBackupIfDue(s?: AppState, held: readonly string[] = []): Promise<void> {
  if (autoRun) return autoRun;
  autoRun = (async () => {
    if (!(await google.driveReady())) return;
    const today = manilaDayKey();
    if ((await AsyncStorage.getItem(DAY_KEY)) === today) return;
    const retryAt = Number(await AsyncStorage.getItem(RETRY_AT_KEY).catch(() => null)) || 0;
    if (Date.now() < retryAt) return;
    try {
      const failed: string[] = [];
      const state = s ?? (await readStoredState(failed));
      const missing = [...new Set([...held, ...failed])].filter((k) => LIST_KEYS.has(k));
      if (missing.length) {
        logError('backup.auto', `읽지 못한 칸이 있어 자동 백업을 건너뜀: ${missing.join(', ')}`);
        return;
      }
      // 새 폰·새로 설치한 직후처럼 지킬 것이 없으면 올리지 않는다: 빈 백업이 '가장 최근 백업'이 되어 복구를 가리지 않게.
      // 오늘 했다고 적지 않으니, 기억·할 일·대화가 생기면 그날 다시 해 본다.
      if (shouldSkipAutoBackup(state)) return;
      await backupToDrive(state);
      await AsyncStorage.setItem(DAY_KEY, today);
      await AsyncStorage.removeItem(RETRY_AT_KEY).catch(() => {});
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      logError('backup.auto', e);
      const account = await google.driveAccountEmail().catch(() => '');
      await AsyncStorage.setItem(LAST_ERROR_KEY, JSON.stringify({ at: new Date().toISOString(), message, account })).catch(() => {});
      await AsyncStorage.setItem(RETRY_AT_KEY, String(Date.now() + 2 * 3600_000)).catch(() => {});
    }
  })().finally(() => {
    autoRun = null;
  });
  return autoRun;
}

/** 자동 백업을 건너뛸 상태인지(지킬 것이 없음). */
export function shouldSkipAutoBackup(s: Partial<AppState>): boolean {
  return isTrivialBackup(s);
}

export type BackupFile = { id: string; name: string; email: string };

/** 드라이브 '도로시 백업' 폴더의 최근 백업 파일들(연결된 모든 계정에서, 최근 것부터 max개). */
export async function listBackups(max = 5): Promise<BackupFile[]> {
  const out: BackupFile[] = [];
  let lastErr: unknown = null;
  let reached = false;
  for (const email of await google.connectedEmails()) {
    try {
      const folderId = await google.findDriveFolder(FOLDER, email);
      reached = true;
      if (!folderId) continue;
      const files = await google.listDriveFiles(folderId, { nameContains: PREFIX, mimeType: 'application/json', orderBy: 'name desc', max, email });
      for (const f of files) if (f.name.startsWith(PREFIX)) out.push({ id: f.id, name: f.name, email });
    } catch (e) {
      lastErr = e;
    }
  }
  if (!reached && lastErr) throw lastErr;
  return out.sort((a, b) => b.name.localeCompare(a.name)).slice(0, max);
}

async function downloadBackup(f: BackupFile): Promise<Backup | null> {
  const uri = await google.downloadDriveFileToTemp(f.id, 'json', f.email);
  try {
    const text = await FileSystem.readAsStringAsync(uri);
    const data = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Backup) : null;
  } catch {
    return null;
  } finally {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}

export type RestoreCandidate = { file: BackupFile; backup: Backup; counts: ReturnType<typeof backupCounts>; skipped: number };

/**
 * 되살릴 백업을 고른다: 최근 백업부터 차례로 받아 보고, 비어 있지 않은 첫 백업. skipped = 건너뛴 빈(또는 깨진) 백업 수.
 * 모두 비었으면 가장 최근 것을 그대로(counts가 0이라 화면이 그렇게 알린다). 백업이 아예 없으면 null.
 */
export async function findRestoreCandidate(max = 5): Promise<RestoreCandidate | null> {
  const files = await listBackups(max);
  const seen: { name: string; backup: Backup | null; file: BackupFile }[] = [];
  for (const file of files) {
    const backup = await downloadBackup(file).catch(() => null);
    seen.push({ name: file.name, backup, file });
    if (backup && !isTrivialBackup(backup)) break;
  }
  const pick = pickRestoreCandidate(seen) ?? seen.find((x) => x.backup);
  if (!pick?.backup) return null;
  return { file: pick.file, backup: pick.backup, counts: backupCounts(pick.backup), skipped: seen.indexOf(pick) };
}

/** 백업 파일 이름(dorothy-backup-YYYYMMDD-HHMM.json, 마닐라 시각)을 '2026-11-29 21:05'로. 모양이 다르면 이름 그대로. */
export function backupLabel(name: string): string {
  const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : name;
}

/**
 * 복구 뒤 이 폰의 반복 알림을 되살린 설정에 맞춘다: 아침 정리(시각), 내일 할 일 정리(planHour), 주간 리포트(요일),
 * 주간 미수금(요일). 켜진 것은 다시 예약, 꺼진 것은 지운다. 실제로 예약한 것의 이름 목록과, 알림 권한이 없어
 * 못 한 것이 있는지를 돌려준다(화면은 이 결과만 말한다).
 */
export async function rearmAfterRestore(s: Pick<AppState, 'briefingHour' | 'planHour' | 'weeklyReportDay'>): Promise<{ armed: string[]; failed: string[] }> {
  const armed: string[] = [];
  const failed: string[] = [];
  const step = async (label: string, on: boolean, arm: () => Promise<boolean>, off: () => Promise<void>) => {
    try {
      if (!on) {
        await off();
        return;
      }
      if (await arm()) armed.push(label);
      else failed.push(label);
    } catch (e) {
      logError(`backup.rearm:${label}`, e);
      failed.push(label);
    }
  };
  const brief = s.briefingHour;
  await step(
    '아침 정리',
    typeof brief === 'number',
    async () => {
      if (!(await ensureNotificationPermission())) return false;
      // 되살린 시각으로 2주치를 맞춘다. 오늘 알림 글은 기본 글이 되고, 다음에 앱을 열 때(keepBriefingArmed) 오늘 항목으로 바뀐다.
      return armDailyBriefing(brief as number);
    },
    cancelDailyBriefing,
  );
  const plan = s.planHour;
  await step('내일 할 일 정리', typeof plan === 'number', () => scheduleNightlyPlan(plan as number), cancelNightlyPlan);
  const week = s.weeklyReportDay;
  await step('주간 리포트', typeof week === 'number', () => scheduleWeeklyReport(week as number, 9), cancelWeeklyReport);
  const recv = await receivablesWeekday();
  await step('주간 미수금', recv != null, () => scheduleReceivablesWeekly(recv as number, 9), cancelReceivablesWeekly);
  return { armed, failed };
}

/** 드라이브 '도로시 백업' 폴더의 가장 최근 백업 파일(드라이브 권한이 있는 모든 계정에서 찾음). 없으면 null. */
export async function latestBackup(): Promise<{ id: string; name: string; email: string } | null> {
  return google.newestDriveFileAcrossAccounts(FOLDER, { nameContains: PREFIX, mimeType: 'application/json' });
}

/** 되살릴 백업(가장 최근의 비어 있지 않은 것 — findRestoreCandidate)을 내려받아 파싱한다. 없거나 깨졌으면 null. */
export async function restoreFromDrive(): Promise<Backup | null> {
  return (await findRestoreCandidate())?.backup ?? null;
}

/** 백업 안의 통화 요약·처리 기록을 되살린다(앱 저장소 밖 파일이라 따로). 새로 생긴 요약 수. */
export async function restoreCallData(b: Backup): Promise<number> {
  return b.calls ? callStore.importCallData(b.calls) : 0;
}

/** 백업 안의 회의 기록을 되살린다(앱 저장소 밖 파일이라 따로). 새로 생긴 회의 수. */
export async function restoreMeetings(b: Backup): Promise<number> {
  return b.meetings ? meetings.importMeetings(b.meetings) : 0;
}
