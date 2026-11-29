// Call-recording backup. Samsung (and most Android) dialers save call recordings as audio files
// in a folder the user picks once via the Storage Access Framework (no broad storage permission
// needed). Dorothy uploads new recordings to a Drive folder and — when the user chose "move" —
// deletes the local original only after Drive confirms the upload, to free phone storage.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

import * as callStore from './callStore';
import { todosFromCallSummary } from './callTodos';
import { logError } from './errorLog';
import * as gemini from './gemini';
import * as google from './google';
import * as inbox from './inbox';
import * as voice from './voice';

const SAF = FileSystem.StorageAccessFramework;
const DRIVE_FOLDER = '도로시 통화녹음';

const KEYS = {
  folder: 'dorothy.rec.folder',
  delete: 'dorothy.rec.delete',
  enabled: 'dorothy.rec.enabled',
  done: 'dorothy.rec.done',
  lastRun: 'dorothy.rec.lastRun',
  summarize: 'dorothy.rec.summarize',
  /** 자동 실행(앱 열 때·백그라운드)이 마지막으로 시작한 시각(ms). 30분에 한 번만. */
  autoLastRun: 'dorothy.rec.autoLastRun',
};
// 요약·올린 파일·드라이브 요약 기록은 이제 callStore.ts의 파일에 있다(개수 제한으로 잘리지 않게).

// Gemini inline audio has to fit in one request; keep well under its ~20MB cap (base64 is ~1.33x).
const SUMMARIZE_MAX_BYTES = 12 * 1024 * 1024;

const AUDIO_EXT: Record<string, string> = {
  m4a: 'audio/mp4', mp3: 'audio/mpeg', amr: 'audio/amr', '3gp': 'audio/3gpp',
  '3ga': 'audio/3gpp', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', opus: 'audio/opus',
};

export type RecordingConfig = { folderUri: string; deleteAfter: boolean; enabled: boolean; summarize: boolean };

export async function getConfig(): Promise<RecordingConfig> {
  const [folderUri, del, en, sum] = await Promise.all([
    AsyncStorage.getItem(KEYS.folder),
    AsyncStorage.getItem(KEYS.delete),
    AsyncStorage.getItem(KEYS.enabled),
    AsyncStorage.getItem(KEYS.summarize),
  ]);
  return {
    folderUri: folderUri ?? '',
    deleteAfter: del == null ? true : del === 'true', // 사용자 선택: 올리고 삭제가 기본
    enabled: en === 'true',
    summarize: sum === 'true',
  };
}

export async function setDeleteAfter(v: boolean) { await AsyncStorage.setItem(KEYS.delete, String(v)); }
export async function setEnabled(v: boolean) { await AsyncStorage.setItem(KEYS.enabled, String(v)); }
export async function setSummarize(v: boolean) { await AsyncStorage.setItem(KEYS.summarize, String(v)); }
export async function getLastRun(): Promise<string> { return (await AsyncStorage.getItem(KEYS.lastRun)) ?? ''; }

/** A Gemini-made summary of one call recording, kept so Dorothy can recall what a call was about. */
export type CallSummary = callStore.CallSummary;
export const { sortByCallTime, callTimeLabel, parseRecordedAt } = callStore;

export async function getCallSummaries(): Promise<CallSummary[]> {
  return callStore.getSummaries();
}
// 같은 녹음(파일명)은 한 번만 저장한다 — 로컬 백업 경로와 드라이브 경로가 겹쳐 같은 통화가 두 번 요약되지 않게.
const appendSummary = (entry: CallSummary) => callStore.addSummary(entry);
/**
 * 새 요약을 저장하고, 새로 들어갔으면 그 통화에서 사장님이 할 일을 후보로 뽑는다(등록 전 후보, 실패해도 무시).
 * 앱에서 올릴 때와 백그라운드(음성만) 둘 다 여기로 온다.
 */
async function saveSummary(entry: CallSummary): Promise<void> {
  if (!(await appendSummary(entry))) return;
  await todosFromCallSummary(entry).catch((e) => logError('rec.todos', e));
}
/** 이미 요약이 저장된 녹음 파일명 집합(두 경로가 중복 처리하지 않게 공유). */
const summarizedNames = () => callStore.summarizedNames();
export async function clearCallSummaries() { await callStore.clearSummaries(); }

/** Opens the system folder picker; on success saves and returns the granted folder URI. */
export async function pickFolder(): Promise<string | null> {
  const perm = await SAF.requestDirectoryPermissionsAsync();
  if (!perm.granted || !perm.directoryUri) return null;
  await AsyncStorage.setItem(KEYS.folder, perm.directoryUri);
  return perm.directoryUri;
}

export async function folderLabel(): Promise<string> {
  const { folderUri } = await getConfig();
  if (!folderUri) return '';
  try {
    const decoded = decodeURIComponent(folderUri);
    const tail = decoded.split(/[:/]/).filter(Boolean).pop() ?? '';
    return tail || decoded;
  } catch {
    return folderUri;
  }
}

function fileNameOf(uri: string): string {
  try {
    const decoded = decodeURIComponent(uri);
    return decoded.split('/').pop() ?? decoded;
  } catch {
    return uri.split('/').pop() ?? uri;
  }
}

function isAudio(uri: string): boolean {
  const name = fileNameOf(uri).toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop()! : '';
  return ext in AUDIO_EXT;
}

function mimeOf(name: string): string {
  const ext = name.toLowerCase().includes('.') ? name.toLowerCase().split('.').pop()! : '';
  return AUDIO_EXT[ext] ?? 'application/octet-stream';
}

/**
 * Summarizes one LOCAL recording. First transcribes it on-device (the phone decodes m4a/amr that
 * Gemini can't read directly) and summarizes that text; if transcription yields nothing usable,
 * falls back to sending the audio straight to Gemini (works for mp3/wav/etc.).
 */
/** Transcribes a local audio file on-device and summarizes the text. Throws if nothing usable. */
async function summarizeByTranscript(uri: string): Promise<string> {
  const info = await inbox.audioInfo(uri);
  const transcript = await voice.transcribeAudioFile(uri, { sampleRate: info.sampleRate, channels: info.channels });
  if (!transcript || transcript.trim().length <= 10) throw new Error('전사 결과가 비었어요.');
  return gemini.summarizeCallText(transcript);
}

async function summarizeLocalRecording(uri: string, base64: string, name: string, audioOnly = false): Promise<string> {
  // 백그라운드에선 휴대폰 음성 인식기를 쓰지 않는다(마이크와 겹침·화면 없음) — Gemini에 음성을 바로 보낸다.
  if (audioOnly) return gemini.summarizeCallAudio(base64, mimeOf(name));
  try {
    return await summarizeByTranscript(uri);
  } catch (e) {
    // 사장님이 마이크를 쓰는 중이라 양보한 것: 지금은 건너뛰고 다음 백업 때 다시 한다(요약 안 된 녹음은 다시 처리됨).
    if (voice.isRecognizerBusyError(e)) throw e;
    return gemini.summarizeCallAudio(base64, mimeOf(name));
  }
}

const loadDone = () => callStore.getDone();
const saveDone = (done: Set<string>) => callStore.saveDone(done);

export type BackupResult = {
  total: number;
  uploaded: number;
  deleted: number;
  skipped: number;
  failed: number;
  freedBytes: number;
  summarized: number;
};

export type Progress = { index: number; total: number; name: string };

/** 자동 실행 옵션: audioOnly = 휴대폰 음성 인식기 대신 Gemini 음성만(백그라운드), maxFiles = 이번에 올릴 최대 파일 수, maxSummaries = 이번에 요약할 최대 수. */
export type RunOptions = { audioOnly?: boolean; maxFiles?: number; maxSummaries?: number };

const MAX_BYTES = 45 * 1024 * 1024; // skip anything huge so reading it as base64 can't exhaust memory

/**
 * Scans the chosen folder and backs up every audio file not already handled.
 * When deleteAfter is on, a local file is removed only after Drive returns a matching byte size.
 */
export async function backupNow(onProgress?: (p: Progress) => void, opts: RunOptions = {}): Promise<BackupResult> {
  const cfg = await getConfig();
  if (!cfg.folderUri) throw new Error('먼저 녹음 폴더를 선택해 주세요.');
  await google.driveAccountEmail(); // 드라이브를 쓸 계정이 없으면 그 이유(연결 안 됨·권한 빠짐)로 멈춘다

  const folderId = await google.ensureDriveFolder(DRIVE_FOLDER);
  let entries: string[];
  try {
    entries = await SAF.readDirectoryAsync(cfg.folderUri);
  } catch {
    throw new Error('녹음 폴더를 읽을 수 없어요. 폴더를 다시 선택해 주세요.');
  }
  const files = entries.filter(isAudio);
  const done = await loadDone();

  const res: BackupResult = { total: files.length, uploaded: 0, deleted: 0, skipped: 0, failed: 0, freedBytes: 0, summarized: 0 };
  const wantSummary = cfg.summarize && (await gemini.geminiConfigured());
  const alreadySummarized = wantSummary ? await summarizedNames() : new Set<string>();
  const maxFiles = opts.maxFiles ?? Infinity;
  const maxSummaries = opts.maxSummaries ?? Infinity;
  // 백그라운드(Gemini 음성만)에서 한 번 실패하면 이번 실행에선 더 시도하지 않는다(같은 실패로 비용만 듦).
  let audioFailed = false;
  let attempted = 0;

  for (let i = 0; i < files.length; i++) {
    const uri = files[i];
    const name = fileNameOf(uri);
    if (done.has(name)) { res.skipped++; continue; }
    if (attempted >= maxFiles) break; // 한 번에 처리할 양 제한(백그라운드 시간 한도)
    attempted++;
    onProgress?.({ index: i + 1, total: files.length, name });

    try {
      let size = 0;
      let mtime: number | undefined;
      try {
        const info = await FileSystem.getInfoAsync(uri);
        size = info.exists && 'size' in info ? (info.size ?? 0) : 0;
        mtime = info.exists && 'modificationTime' in info ? info.modificationTime : undefined;
      } catch {
        // size stays 0; verification will fall back to "id present"
      }
      if (size > MAX_BYTES) { res.skipped++; done.add(name); continue; }

      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });

      // Summarize with Gemini before uploading/deleting, so Dorothy remembers what the call was about.
      // A summary failure never blocks the backup.
      if (wantSummary && !audioFailed && res.summarized < maxSummaries && size > 0 && size <= SUMMARIZE_MAX_BYTES && !alreadySummarized.has(name)) {
        try {
          const summary = await summarizeLocalRecording(uri, base64, name, opts.audioOnly);
          // 통화 시각: 파일 이름(_YYMMDD_HHMMSS) → 없으면 파일 수정 시각.
          const recordedAt = parseRecordedAt(name) ?? (mtime ? new Date(mtime * 1000).toISOString() : undefined);
          await saveSummary({ id: `${Date.now()}-${i}`, name, at: new Date().toISOString(), summary, recordedAt });
          alreadySummarized.add(name);
          res.summarized++;
        } catch (e) {
          // leave it; the audio still gets backed up and the Drive backfill pass retries it later.
          if (opts.audioOnly) audioFailed = true;
          logError('rec.summary', e);
        }
      }

      const up = await google.uploadToDrive({ folderId, name, mimeType: mimeOf(name), base64 });
      res.uploaded++;

      const verified = !!up.id && (up.size === 0 || size === 0 || up.size === size);
      if (cfg.deleteAfter && verified) {
        try {
          await SAF.deleteAsync(uri);
          res.deleted++;
          res.freedBytes += size;
        } catch {
          done.add(name); // uploaded fine but couldn't delete; don't re-upload next time
        }
      } else {
        done.add(name); // keep local copy (or unverified) — remember so we don't upload twice
      }
    } catch {
      res.failed++;
    }
  }

  await saveDone(done);
  await AsyncStorage.setItem(KEYS.lastRun, new Date().toISOString());
  return res;
}

const AUTO_EVERY_MS = 30 * 60 * 1000;
let autoRun: Promise<void> | null = null;

/**
 * Best-effort silent run used when the app opens and by the background task (does nothing unless set
 * up and enabled). 한 번에 하나만 돌고(겹쳐 부르면 같은 실행을 기다림), 30분에 한 번만 실제로 돈다.
 */
export function autoBackupIfDue(opts: RunOptions = {}): Promise<void> {
  if (autoRun) return autoRun;
  autoRun = (async () => {
    const cfg = await getConfig();
    if (!cfg.enabled || !cfg.folderUri) return;
    if (!(await google.driveReady())) return;
    const last = Number(await AsyncStorage.getItem(KEYS.autoLastRun).catch(() => null)) || 0;
    if (Date.now() - last < AUTO_EVERY_MS) return;
    await AsyncStorage.setItem(KEYS.autoLastRun, String(Date.now())).catch(() => {});
    try {
      await backupNow(undefined, opts);
    } catch (e) {
      // silent — the Settings card is where errors are shown
      logError('rec.auto', e);
    }
    // 과거·실패한 요약 따라잡기: 드라이브에 올라와 있는데 아직 요약 안 된 녹음을 매번 소량씩 처리한다
    // (배터리 최적화로 앱이 쉬다가 켜져도 결국 다 요약되게). 이미 요약된 건 건너뛰어 비용이 안 든다.
    if (cfg.summarize) {
      try {
        await summarizeDriveFolder(undefined, opts.maxSummaries ?? 6, { audioOnly: opts.audioOnly });
      } catch (e) {
        logError('rec.autoDrive', e);
      }
    }
  })().finally(() => {
    autoRun = null;
  });
  return autoRun;
}

export type DriveSummaryProgress = { index: number; total: number; name: string };
export type DriveSummaryResult = { total: number; summarized: number; skipped: number; failed: number; lastError?: string; stopped?: boolean };

const loadDriveSummarized = () => callStore.getDriveSummarized();
const saveDriveSummarized = (ids: Set<string>) => callStore.saveDriveSummarized(ids);

/**
 * Goes through recordings already in the Drive "도로시 통화녹음" folder, summarizes any not yet
 * summarized with Gemini, and saves them so Dorothy remembers past calls too. Idempotent: a file
 * summarized before is skipped next time.
 */
export async function summarizeDriveFolder(
  onProgress?: (p: DriveSummaryProgress) => void,
  maxFiles = Infinity,
  opts: { audioOnly?: boolean } = {},
): Promise<DriveSummaryResult> {
  if (!(await gemini.geminiConfigured())) throw new Error('먼저 Gemini 키를 넣어 주세요 (설정 → 통화 녹음 백업).');
  await google.driveAccountEmail(); // 드라이브를 쓸 계정이 없으면 그 이유로 멈춘다
  const folderId = await google.ensureDriveFolder(DRIVE_FOLDER);
  const done = await loadDriveSummarized();
  const names = await summarizedNames(); // 로컬 백업 경로가 이미 요약한 건 다시 안 한다(중복·낭비 방지).
  // 최근에 올린 것부터 받고, 조금씩 처리할 땐 아직 안 한 파일이 넉넉히 모이면 목록 받기를 멈춘다(수천 개 매번 훑지 않게).
  const files = await google.listDriveFolderAudio(folderId, {
    isSeen: (f) => done.has(f.id) || names.has(f.name),
    stopAfterUnseen: Number.isFinite(maxFiles) ? maxFiles * 3 + 10 : undefined,
  });
  const res: DriveSummaryResult = { total: files.length, summarized: 0, skipped: 0, failed: 0 };

  let consecutiveFails = 0;
  for (let i = 0; i < files.length; i++) {
    if (res.summarized >= maxFiles) break; // 한 번에 처리할 양 제한(자동 백필 때 배터리·시간 고려).
    const f = files[i];
    if (done.has(f.id) || names.has(f.name)) { res.skipped++; done.add(f.id); continue; }
    if (f.size > SUMMARIZE_MAX_BYTES) { res.skipped++; done.add(f.id); continue; }
    onProgress?.({ index: i + 1, total: files.length, name: f.name });
    let tmp: string | null = null;
    try {
      // Download from Drive to a temp file, transcribe on-device (handles m4a), summarize the text.
      // The temp file is deleted right after — the recording is never kept on the phone.
      const ext = f.name.toLowerCase().includes('.') ? f.name.toLowerCase().split('.').pop()! : 'm4a';
      tmp = await google.downloadDriveFileToTemp(f.id, ext);
      let summary: string;
      if (opts.audioOnly) {
        // 백그라운드: 휴대폰 음성 인식기를 쓰지 않고 Gemini에 음성을 바로 보낸다.
        const base64 = await FileSystem.readAsStringAsync(tmp, { encoding: FileSystem.EncodingType.Base64 });
        summary = await gemini.summarizeCallAudio(base64, f.mimeType || mimeOf(f.name));
      } else {
        try {
          summary = await summarizeByTranscript(tmp);
        } catch (e) {
          if (voice.isRecognizerBusyError(e)) throw e; // 마이크에 양보: 아래에서 이번 차례를 멈춘다
          const base64 = await FileSystem.readAsStringAsync(tmp, { encoding: FileSystem.EncodingType.Base64 });
          summary = await gemini.summarizeCallAudio(base64, f.mimeType || mimeOf(f.name));
        }
      }
      // 통화 시각: 파일 이름(_YYMMDD_HHMMSS) → 없으면 드라이브에 올라간 시각.
      const recordedAt = parseRecordedAt(f.name) ?? f.createdTime;
      await saveSummary({ id: `drive-${f.id}`, name: f.name, at: new Date().toISOString(), summary, recordedAt });
      done.add(f.id);
      res.summarized++;
      consecutiveFails = 0;
    } catch (e) {
      // 사장님이 마이크를 쓰기 시작했다: 실패로 세지 말고 이번 차례는 여기서 멈춘다(다음에 이어서 함).
      if (voice.isRecognizerBusyError(e)) { res.lastError = e instanceof Error ? e.message : String(e); break; }
      res.failed++;
      res.lastError = e instanceof Error ? e.message : String(e);
      consecutiveFails++;
      // Don't churn through thousands of recordings when they all fail the same way (bad format,
      // rate limit, wrong key) — stop early and surface the reason so the user can fix it.
      if (consecutiveFails >= 8 && res.summarized === 0) { res.stopped = true; break; }
      // 백그라운드(음성만)는 한 번 실패하면 이번엔 그만(같은 이유로 계속 실패하며 비용만 들지 않게).
      if (opts.audioOnly) { res.stopped = true; break; }
    } finally {
      if (tmp) await FileSystem.deleteAsync(tmp, { idempotent: true }).catch(() => {});
    }
  }
  await saveDriveSummarized(done);
  return res;
}
