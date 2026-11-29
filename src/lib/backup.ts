import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

import * as callStore from './callStore';
import { logError } from './errorLog';
import * as google from './google';
import { peekIncoming, peekIncomingStyle } from './incoming';
import { manilaDayKey } from './manilaTime';
import * as meetings from './meetings';
import type { AppState } from './store';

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

const LAST_OK_KEY = 'dorothy.backupLast';
const LAST_ERROR_KEY = 'dorothy.backupLastError';
const DAY_KEY = 'dorothy.backupDay';
const RETRY_AT_KEY = 'dorothy.backupRetryAt';
const HISTORY_SENT_KEY = 'dorothy.backupHistorySent';
/** 가득 차서 따로 떼어 둔 옛 기록 파일(dorothy-history-<n>.jsonl, InboxStore.kt)과 이미 올린 것 목록. */
const ROTATED_HISTORY = /^dorothy-history-\d+\.jsonl$/;
const ROTATED_SENT_KEY = 'dorothy.backupHistoryRotated';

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
  chatSummary?: string;
  chatSummaryUpto?: number;
  todoCandidates?: AppState['todoCandidates'];
  /** 통화 녹음 요약·처리 기록. */
  calls?: callStore.CallData;
  /** 이 폰에만 있던 작은 설정(비밀 아님): 업무 패턴의 '내 이름', 받아쓰기로 배운 단어장. */
  device?: { companyOwner?: string; voiceVocab?: unknown };
  /** 회의 녹음 기록(제목·요약·받아쓰기 — 녹음 파일은 크기 때문에 빼고). */
  meetings?: meetings.MeetingsBackup;
};

/** 저장소 밖에서 따로 저장하는 작은 설정 칸(store.tsx KEYS에 없음). */
const DEVICE_KEYS = { companyOwner: 'dorothy.companyOwner', voiceVocab: 'dorothy.voiceVocab' } as const;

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
  return Object.keys(out).length ? out : undefined;
}

/**
 * 백업 속 작은 설정을 되살린다(합치기: '내 이름'은 이 폰에 없을 때만, 단어장은 고친 기록을 합침).
 * 화면(복구 버튼)에서만 부른다.
 */
export async function restoreDeviceSettings(b: Backup): Promise<void> {
  const d = b.device;
  if (!d) return;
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
    chat: chatTail,
    chatSummary: s.chatSummary ?? '',
    chatSummaryUpto: Math.max(0, (s.chatSummaryUpto ?? 0) - dropped),
    todoCandidates: s.todoCandidates ?? [],
    calls: calls ?? undefined,
  };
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
};

/**
 * 목록 칸. 읽지 못한 채 백업하면 빈 목록이 올라가고, 복구는 가장 최근 백업을 고르므로 그 빈 백업이 뽑힌다 —
 * 그래서 이 중 하나라도 못 읽었으면 자동 백업을 건너뛴다(다음 기회에 다시).
 */
const LIST_KEYS = new Set<string>(['memories', 'tasks', 'followups', 'routines', 'sailings', 'expenses', 'todoRooms', 'fxRooms', 'documents', 'journal', 'chat', 'todoCandidates']);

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
  try {
    const hour = await AsyncStorage.getItem('dorothy.briefingHour');
    out.briefingHour = hour ? Number(hour) : null;
  } catch {
    out.briefingHour = null;
  }
  const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  // 확인을 기다리는 '확인할 기억'(pending)은 아직 기억이 아니다 — 백업에 기억으로 싣지 않는다.
  const pendingMem = await peekIncoming<AppState['memories'][number] & { pending?: boolean }>('memories')
    .then((b) => b.items.filter((m) => !m.pending))
    .catch(() => []);
  const pendingCand = await peekIncoming<AppState['todoCandidates'][number]>('todoCandidates').then((b) => b.items).catch(() => []);
  const pendingStyle = await peekIncomingStyle().catch(() => null);
  const memIds = new Set(arr<{ id: string }>(out.memories).map((m) => m.id));
  const candIds = new Set(arr<{ id: string }>(out.todoCandidates).map((m) => m.id));
  const style = (out.styleProfile && typeof out.styleProfile === 'object' ? out.styleProfile : {}) as AppState['styleProfile'];
  return {
    ...out,
    profile: (out.profile as AppState['profile']) ?? { name: '', about: '' },
    memories: [...arr<AppState['memories'][number]>(out.memories), ...pendingMem.filter((m) => !memIds.has(m.id))],
    todoCandidates: [...arr<AppState['todoCandidates'][number]>(out.todoCandidates), ...pendingCand.filter((c) => !candIds.has(c.id))],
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
  return { name: res.name, size: res.size, account };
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

/** 드라이브 '도로시 백업' 폴더의 가장 최근 백업 파일(드라이브 권한이 있는 모든 계정에서 찾음). 없으면 null. */
export async function latestBackup(): Promise<{ id: string; name: string; email: string } | null> {
  return google.newestDriveFileAcrossAccounts(FOLDER, { nameContains: PREFIX, mimeType: 'application/json' });
}

/** 가장 최근 백업을 내려받아 파싱한다. 없거나 깨졌으면 null. */
export async function restoreFromDrive(): Promise<Backup | null> {
  const latest = await latestBackup();
  if (!latest) return null;
  const uri = await google.downloadDriveFileToTemp(latest.id, 'json', latest.email);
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

/** 백업 안의 통화 요약·처리 기록을 되살린다(앱 저장소 밖 파일이라 따로). 새로 생긴 요약 수. */
export async function restoreCallData(b: Backup): Promise<number> {
  return b.calls ? callStore.importCallData(b.calls) : 0;
}

/** 백업 안의 회의 기록을 되살린다(앱 저장소 밖 파일이라 따로). 새로 생긴 회의 수. */
export async function restoreMeetings(b: Backup): Promise<number> {
  return b.meetings ? meetings.importMeetings(b.meetings) : 0;
}
