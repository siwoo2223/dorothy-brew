/**
 * 폰 ↔ 컴퓨터 동기화(회사 서버 dorothy_sync.php). 받기(pull) → 이 기기에 합치기 → 올리기(push, base_version).
 * 다른 기기가 먼저 올렸으면(409) 돌려받은 것과 다시 합쳐 최대 3번 더 시도한다.
 *
 * - 회사 서버가 연결 안 됐거나 동기화를 껐으면 아무것도 안 한다.
 * - 바뀔 때마다 바로 올리지 않는다: 30초 이상 모아서, 그리고 마지막으로 맞춘 뒤 바뀐 게 없으면 서버에 묻지도 않는다.
 * - 비밀(API 키·회사 토큰·서버 두뇌 키)은 절대 올리지 않는다(syncMerge.ts의 SyncSettings에 없음).
 * - 화면을 막지 않는다: 모든 일은 뒤에서, 실패는 기록만(설정 화면에 마지막 오류로 보임).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { companyCall, companyConfigured } from './company';
import { logError } from './errorLog';
import { SYNC_FILE } from './pair';
import { DEFAULT_PRICING, DEFAULT_STYLE, type AppState } from './store';
import {
  blobHash,
  buildBlob,
  cleanBlob,
  mergeSettings,
  settingsBaseOf,
  syncSettingsOf,
  type SettingsBase,
  type SyncBlob,
  type SyncData,
  type SyncSettings,
} from './syncMerge';

const META_KEY = 'dorothy.sync.meta';
/** 두 번 동기화 사이 최소 간격(서버를 귀찮게 하지 않게). */
export const SYNC_GAP_MS = 30_000;
/** 서버 한도(8MB)보다 조금 작게. */
const MAX_BYTES = 7_500_000;
const MAX_RETRY = 3;

const DEFAULT_SETTINGS: SyncSettings = {
  profile: { name: '', about: '' },
  workspaceId: '',
  autoUpgrade: true,
  pricing: DEFAULT_PRICING,
  fxRooms: [],
  todoRooms: [],
  styleProfile: DEFAULT_STYLE,
  serverBrain: { url: '', model: '' },
  briefingHour: null,
};

type Meta = {
  /** 서버에서 마지막으로 본 버전. */
  version: number;
  /** 마지막으로 맞춘 뒤의 이 기기 내용 지문(바뀐 게 없으면 건너뛰려고). */
  localHash: string;
  lastSyncAt: number;
  base: SettingsBase | null;
};

/** 스토어와 이어 주는 손잡이(SyncRunner가 건다). */
type Bridge = {
  getState: () => AppState;
  heldKeys: () => string[];
  applySync: (remote: SyncBlob | null, take: Partial<SyncSettings>) => boolean;
};

// ───────────── 화면에 보일 상태 ─────────────

export type SyncStatus = { running: boolean; lastSyncAt: number; lastError: string };
let status: SyncStatus = { running: false, lastSyncAt: 0, lastError: '' };
const listeners = new Set<() => void>();
function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  for (const l of [...listeners]) l();
}
export const subscribeSync = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const syncStatus = (): SyncStatus => status;

// ───────────── 메타(이 기기에만) ─────────────

let metaCache: Meta | null = null;
async function loadMeta(): Promise<Meta> {
  if (metaCache) return metaCache;
  let m: Partial<Meta> = {};
  try {
    const raw = await AsyncStorage.getItem(META_KEY);
    if (raw) m = JSON.parse(raw);
  } catch {
    m = {};
  }
  metaCache = { version: Number(m.version) || 0, localHash: String(m.localHash ?? ''), lastSyncAt: Number(m.lastSyncAt) || 0, base: m.base && typeof m.base === 'object' ? m.base : null };
  if (metaCache.lastSyncAt && !status.lastSyncAt) setStatus({ lastSyncAt: metaCache.lastSyncAt });
  return metaCache;
}
async function saveMeta(m: Meta) {
  metaCache = m;
  try {
    await AsyncStorage.setItem(META_KEY, JSON.stringify(m));
  } catch (e) {
    logError('sync.meta', e);
  }
}

/** 화면이 처음 열릴 때 마지막 동기화 시각을 보이려고. */
export function loadSyncStatus(): void {
  loadMeta().catch(() => {});
}

// ───────────── 데이터 꺼내기 ─────────────

function dataOf(s: AppState): SyncData {
  return { chat: s.chat, memories: s.memories, tasks: s.tasks, followups: s.followups, documents: s.documents, journal: s.journal, expenses: s.expenses, tombstones: s.tombstones };
}

/** 이 기기 내용 지문(알림 번호처럼 이 기기 전용 값은 빼고). */
function localHashOf(s: AppState): string {
  const b = buildBlob(dataOf(s), syncSettingsOf(s), {}, '');
  return blobHash(b);
}

/** UTF-8 바이트 수(한글은 3바이트). */
function byteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? 2 : 3;
  }
  return n;
}

/** 너무 크면 오래된 문서·대화를 덜어 서버 한도 안으로. 그래도 크면 null. */
function fitBlob(b: SyncBlob): SyncBlob | null {
  if (byteLength(JSON.stringify(b)) <= MAX_BYTES) return b;
  const smaller = { ...b, documents: b.documents.slice(0, 100) };
  if (byteLength(JSON.stringify(smaller)) <= MAX_BYTES) return smaller;
  const smallest = { ...smaller, chat: smaller.chat.slice(-150) };
  if (byteLength(JSON.stringify(smallest)) <= MAX_BYTES) return smallest;
  return null;
}

// ───────────── 서버 ─────────────

type Pulled = { version: number; data: unknown };

async function pull(): Promise<Pulled> {
  const r = await companyCall<{ version?: number; data?: unknown }>(SYNC_FILE, { params: { action: 'pull' }, timeoutMs: 45000 });
  if (!r.ok) throw new Error(r.error === 'not_found' ? '회사 서버에 동기화 기능이 아직 없어요.' : `받기 실패(${r.error || r.message || '알 수 없음'})`);
  return { version: Number(r.version) || 0, data: r.data ?? null };
}

async function push(baseVersion: number, data: SyncBlob): Promise<{ ok: true; version: number } | { ok: false; conflict: Pulled }> {
  const r = await companyCall<{ version?: number; data?: unknown }>(SYNC_FILE, { params: { action: 'push' }, body: { base_version: baseVersion, data }, timeoutMs: 60000 });
  if (r.ok) return { ok: true, version: Number(r.version) || baseVersion + 1 };
  if (r.error === 'conflict') return { ok: false, conflict: { version: Number(r.version) || 0, data: r.data ?? null } };
  throw new Error(`올리기 실패(${r.error || r.message || '알 수 없음'})`);
}

// ───────────── 한 번 동기화 ─────────────

let bridge: Bridge | null = null;

/** SyncRunner가 스토어를 연결한다(null이면 끊기). */
export function connectSync(b: Bridge | null) {
  bridge = b;
}

/** 지금 동기화할 수 있는지(회사 연결 + 켜짐). */
export function syncReady(): boolean {
  return !!bridge && companyConfigured() && bridge.getState().syncOn !== false;
}

async function syncOnce(force: boolean): Promise<void> {
  const b = bridge;
  if (!b || !syncReady()) return;
  // 저장소 일부를 못 읽은 상태(빈 기본값)에서는 합치지도 올리지도 않는다.
  if (b.heldKeys().length) throw new Error('저장된 내용 일부를 아직 못 읽어서 잠시 멈췄어요. 앱을 껐다 켜 주세요.');
  const meta = await loadMeta();
  if (!force && meta.lastSyncAt && localHashOf(b.getState()) === meta.localHash) return;

  let pulled = await pull();
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    const now = new Date().toISOString();
    const remote = cleanBlob(pulled.data);
    const ms = mergeSettings(syncSettingsOf(b.getState()), meta.base, remote, now, DEFAULT_SETTINGS);
    b.applySync(remote, ms.take);
    const st = b.getState();
    const values = syncSettingsOf(st);
    const blob = buildBlob(dataOf(st), values, ms.at, now);
    const done = async (version: number) => {
      await saveMeta({ version, localHash: localHashOf(st), lastSyncAt: Date.now(), base: settingsBaseOf(values, ms.at) });
      setStatus({ lastSyncAt: Date.now(), lastError: '' });
    };
    if (remote && blobHash(blob) === blobHash(remote)) {
      await done(pulled.version); // 서버와 이미 같음 — 올릴 것 없음
      return;
    }
    const fit = fitBlob(blob);
    if (!fit) throw new Error('동기화할 내용이 너무 커요(8MB 넘음). 오래된 문서를 조금 지워 주세요.');
    const r = await push(pulled.version, fit);
    if (r.ok) {
      await done(r.version);
      return;
    }
    pulled = r.conflict; // 다른 기기가 먼저 올렸다: 그걸 받아 다시 합친다
  }
  throw new Error('다른 기기와 동시에 바뀌어서 이번엔 못 맞췄어요. 조금 뒤 다시 할게요.');
}

// ───────────── 언제 돌릴지 ─────────────

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let lastRunAt = 0;
let again = false;

async function run(force: boolean): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  lastRunAt = Date.now();
  setStatus({ running: true });
  running = syncOnce(force)
    .catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      logError('sync', msg);
      setStatus({ lastError: msg });
      if (force) throw e;
    })
    .finally(() => {
      running = null;
      setStatus({ running: false });
      if (again) {
        again = false;
        schedule('change');
      }
    });
  return running;
}

/**
 * 동기화를 예약한다. 'change' = 내용이 바뀜(30초 모아서), 'start'·'foreground' = 앱을 열거나 돌아옴
 * (마지막 동기화가 30초 넘었으면 곧바로). 이미 예약돼 있으면 그대로 둔다(계속 미뤄지지 않게).
 */
export function schedule(kind: 'change' | 'start' | 'foreground'): void {
  if (!syncReady() || timer) return;
  const sinceLast = Date.now() - lastRunAt;
  const wait = kind === 'change' ? SYNC_GAP_MS : Math.max(0, SYNC_GAP_MS - sinceLast);
  timer = setTimeout(() => {
    timer = null;
    run(kind !== 'change').catch(() => {});
  }, wait);
}

/** 앱이 뒤로 갈 때: 모아 둔 변경이 있고 간격이 지났으면 지금 올린다(폰이 앱을 재우기 전에). */
export function flushOnBackground(): void {
  if (!timer || Date.now() - lastRunAt < SYNC_GAP_MS) return;
  clearTimeout(timer);
  timer = null;
  run(false).catch(() => {});
}

/** '지금 동기화' 버튼: 바로 돌리고, 실패하면 이유를 던진다. */
export async function syncNow(): Promise<void> {
  if (!bridge) throw new Error('앱이 아직 준비 중이에요. 잠시 뒤 다시 눌러 주세요.');
  if (!companyConfigured()) throw new Error('회사 서버가 연결돼 있어야 동기화할 수 있어요.');
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  await run(true);
}

/** 연결을 끊거나 바꿀 때: 서버 버전·지문을 잊는다(다음에 처음부터 합침). */
export async function resetSyncMeta(): Promise<void> {
  await saveMeta({ version: 0, localHash: '', lastSyncAt: 0, base: null });
  setStatus({ lastSyncAt: 0, lastError: '' });
}
