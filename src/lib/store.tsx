import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState as RNAppState, Platform } from 'react-native';

import { cancelDailyBriefing, cancelReminder, scheduleDailyBriefing, scheduleReminder, scheduleRepeatingReminder } from './notifications';
import { mergeMemoryQueue } from './backup';
import { companyFileUrl, setCompanyConfig } from './company';
import { configurePhoneUplink, refreshPhoneUplink } from './inbox';
import { setSpeechRate, setSpeechVoice } from './voice';
import type { ModelChoice } from './assistant';
import type { ServerBrainConfig } from './serverBrain';
import type { ChatTurn, Expense, Followup, JournalEntry, Memory, MemorySource, PricingProfile, Profile, Routine, Sailing, SavedDoc, StyleProfile, Task, TodoCandidate } from './types';
import { archiveChatTurns } from './chatArchive';
import { sanitizeChat } from './chatWindow';
import { addRoomTurn, appendTarget, clearRoomTurns, createTalk, deleteTalk, isTalkRoom, newTalkId, renameTalk, withAutoTitle, emptyRooms, isRoomsState, MAIN_ROOM, markSeen, mergeRooms, overflowTurns, patchRoomTurn, removeRoomTurn, sanitizeRooms, type RoomsState } from './rooms';
import { loadRooms, makeRoomSaver, type RoomKv } from './roomStorage';
import { logError } from './errorLog';
import { clearIncoming, clearIncomingStyle, onIncoming, peekIncoming, peekIncomingStyle } from './incoming';
import type { MailCardState } from './mailCard';
import { QUEUE_MAX, readDismissedKeys, rememberDismissed } from './memoryReview';
import { memoryKey } from './recall';
import { dedupeBatch, matchStoredSailings } from './sailingKey';
import { addTombs, emptyTombstones, mergeData, remapSummaryUpto, sameJson, type CollectionName, type SyncBlob, type SyncSettings, type Tombstones } from './syncMerge';
import { autoSentKeys } from './trustLog';

const KEYS = {
  tasks: 'dorothy.tasks',
  followups: 'dorothy.followups',
  memories: 'dorothy.memories',
  profile: 'dorothy.profile',
  chat: 'dorothy.chat',
  briefingHour: 'dorothy.briefingHour',
  voiceOnOpen: 'dorothy.voiceOnOpen',
  workspaceId: 'dorothy.workspaceId',
  model: 'dorothy.model',
  planHour: 'dorothy.planHour',
  speakerMatch: 'dorothy.speakerMatch',
  voiceId: 'dorothy.voiceId',
  companyUrl: 'dorothy.companyUrl',
  weeklyReportDay: 'dorothy.weeklyReportDay',
  speechRate: 'dorothy.speechRate',
  routines: 'dorothy.routines',
  standbyShortcut: 'dorothy.standbyShortcut',
  voiceHiAccuracy: 'dorothy.voiceHiAccuracy',
  sailings: 'dorothy.sailings',
  todoRooms: 'dorothy.todoRooms',
  fxRooms: 'dorothy.fxRooms',
  expenses: 'dorothy.expenses',
  todoCandidates: 'dorothy.todoCandidates',
  chatSummary: 'dorothy.chatSummary',
  chatSummaryUpto: 'dorothy.chatSummaryUpto',
  autoUpgrade: 'dorothy.autoUpgrade',
  serverBrain: 'dorothy.serverBrain',
  documents: 'dorothy.documents',
  pricing: 'dorothy.pricing',
  styleProfile: 'dorothy.styleProfile',
  journal: 'dorothy.journal',
  voiceAutoSend: 'dorothy.voiceAutoSend',
  memoryQueue: 'dorothy.memoryQueue',
  // ↓ 새 칸은 항상 맨 끝에 붙인다(아래 읽기 순서와 맞물려 있음).
  tombstones: 'dorothy.tombstones',
  syncOn: 'dorothy.syncOn',
  /** 대화방 목록·곁정보(방마다 말은 'dorothy.room.<id>' 따로 — roomStorage.ts). */
  rooms: 'dorothy.rooms',
};
const API_KEY = 'dorothy.anthropicApiKey';
const COMPANY_TOKEN = 'dorothy.companyToken';

export type ImportBundle = {
  profile?: { name?: string; about?: string };
  memories?: { category?: string; content: string }[];
  tasks?: { title: string; dueAt?: string; notes?: string }[];
};

export type AppState = {
  tasks: Task[];
  /** Replies to send / requests to handle, tracked from messages & calls. */
  followups: Followup[];
  /** Recurring reminders (daily/weekly) the owner set, e.g. "매일 저녁 8시 개인톡 미회신 확인". */
  routines: Routine[];
  memories: Memory[];
  profile: Profile;
  chat: ChatTurn[];
  apiKey: string;
  /** Needed only for organization-level API keys that aren't scoped to a workspace. */
  workspaceId: string;
  /** Which Claude model answers: cheap Haiku by default, Opus for harder questions. */
  model: ModelChoice;
  /** Hour (0-23) of the daily briefing notification, or null when off. */
  briefingHour: number | null;
  /** Hour (0-23) of the nightly "plan tomorrow" reminder, or null when off. */
  planHour: number | null;
  /** In standby, only act on the owner's voice (needs a voiceprint enrolled in Settings). */
  speakerMatch: boolean;
  /** Chosen system TTS voice id for Dorothy's spoken replies ('' = phone default). */
  voiceId: string;
  /** How fast Dorothy speaks (1.0 = normal). */
  speechRate: number;
  /** What happens when the app is opened: nothing, listen once, or enter standby. */
  voiceOnOpen: VoiceOnOpen;
  /** Read-only company-status endpoint (e.g. .../dorothy_report.php). '' = not connected. */
  companyUrl: string;
  /** Secret token for the company endpoint (kept in SecureStore, like the API key). */
  companyToken: string;
  /** Weekday (expo: 1=Sun … 7=Sat) for the weekly business report, or null when off. */
  weeklyReportDay: number | null;
  /** Keep a persistent lock-screen notification that opens straight into standby. Android only. */
  standbyShortcut: boolean;
  /** 음성 받아쓰기를 회사 Gemini로(정확하지만 조금 느림). 끄면 폰 실시간 인식으로 바로 전송(빠름). */
  voiceHiAccuracy: boolean;
  /** Booking/sailing schedules Dorothy read from the forwarder's photos (shown as calendar/list). */
  sailings: Sailing[];
  /** Room names (partial match) to watch for to-do/requests in KakaoTalk etc. Empty = off. */
  todoRooms: string[];
  /** 단톡방 평균 환율을 뽑을 방(부분 일치). 기본은 사장님이 쓰는 두 환전방. */
  fxRooms: string[];
  /** To-dos Dorothy detected from watched rooms, awaiting the owner's 등록/무시 decision. */
  todoCandidates: TodoCandidate[];
  /** 개인 지출 기록(주로 영수증 사진에서 읽어 저장). */
  expenses: Expense[];
  /** 길어진 대화에서 최근 창(window) 밖으로 밀려난 이전 대화를 접어 둔 요약. 긴 대화에서도 맥락을 잃지 않게 한다. */
  chatSummary: string;
  /** chatSummary에 이미 반영된 앞쪽 대화 턴 수(증분 요약용). */
  chatSummaryUpto: number;
  /** 기본 두뇌(haiku)일 때, 회사·숫자·사진처럼 어려운 질문은 자동으로 고급(Opus)으로 올릴지. 끄면 항상 저렴한 두뇌(비용 절약). */
  autoUpgrade: boolean;
  /** 사장님이 직접 운영하는 서버/컴퓨터의 오픈 모델(OpenAI 호환) 연결 설정. url이 비면 미설정. */
  serverBrain: ServerBrainConfig;
  /** 도로시가 만들어 보관한 견적서·인보이스 등 문서(거래처별로 다시 찾아봄). */
  documents: SavedDoc[];
  /** 즉석 견적용 표준 단가(운임·면장·픽업·배송·부가세). */
  pricing: PricingProfile;
  /** 사장님 말투·성격 프로필(도로시가 실제 메시지를 보고 스스로 학습). guide가 비면 아직 학습 전. */
  styleProfile: StyleProfile;
  /** 여행·생활 일지(날짜별). '작년 오늘 뭐 했는지'를 되살려 준다. */
  journal: JournalEntry[];
  /** 입력칸을 길게 눌러 말한 뒤 손을 떼면 바로 보낼지(켜짐) / 입력칸에 넣어 고친 뒤 ↑로 보낼지(꺼짐, 기본). */
  voiceAutoSend: boolean;
  /** '확인할 기억': 도로시가 메시지·통화 등에서 알아낸 사실. 사장님이 맞다고 해야 memories로 옮겨진다. */
  memoryQueue: Memory[];
  /** 지운 대화·기억·할 일 등의 id(폰·컴퓨터 동기화에서 다른 기기에서도 지우려고). 60일 지나면 버린다. */
  tombstones: Tombstones;
  /** 폰·컴퓨터 동기화 켜짐(기본). 회사 서버가 연결돼 있을 때만 실제로 돈다. */
  syncOn: boolean;
  /** 팀별 대화방 등 main 밖의 대화방(rooms.ts). 도로시 대화(main)는 위 chat 그대로. */
  rooms: RoomsState;
};

/** 말투 학습 전 기본값: 비어 있고, 켜지면 사장님 말투를 흉내 내도록 mirror는 true. */
export const DEFAULT_STYLE: StyleProfile = { guide: '', mirror: true, learnedAt: '' };

/**
 * 견적 단가 기본값: 전부 0(미설정). 공개 저장소라 실제 단가는 코드에 두지 않는다 — 사장님이 설정 →
 * 즉석 견적 단가에 넣거나 말로 알려 주면(set_quote_rates, 확인 카드) 이 폰에만 저장된다.
 * 부가세율은 법정 세율이라 기본값으로 둔다.
 */
export const DEFAULT_PRICING: PricingProfile = {
  cbmOnce: 0,
  kgOnce: 0,
  cbmRegular: 0,
  kgRegular: 0,
  exportDecl: 0,
  koreaPickup: 0,
  phDelivery: 0,
  vatKoreaPct: 10,
  vatPhPct: 12,
  note: '',
  fclKrw: 0,
  fclVatIncluded: false,
  customerRates: [],
};

export type VoiceOnOpen = 'off' | 'listen' | 'standby';

const initialState: AppState = {
  tasks: [],
  followups: [],
  routines: [],
  memories: [],
  profile: { name: '', about: '' },
  chat: [],
  apiKey: '',
  workspaceId: '',
  model: 'haiku',
  briefingHour: null,
  planHour: null,
  speakerMatch: false,
  voiceId: '',
  speechRate: 1.05,
  voiceOnOpen: 'off',
  companyUrl: '',
  companyToken: '',
  weeklyReportDay: null,
  standbyShortcut: false,
  voiceHiAccuracy: true,
  sailings: [],
  todoRooms: [],
  // 기본값 없음(공개 저장소라 실제 방 이름을 적지 않는다): 설정 → 단톡방 환율 방에서 사장님이 넣는다.
  fxRooms: [],
  expenses: [],
  todoCandidates: [],
  chatSummary: '',
  chatSummaryUpto: 0,
  autoUpgrade: true,
  serverBrain: { url: '', model: '', key: '' },
  documents: [],
  pricing: DEFAULT_PRICING,
  styleProfile: DEFAULT_STYLE,
  journal: [],
  voiceAutoSend: false,
  memoryQueue: [],
  tombstones: emptyTombstones(),
  syncOn: true,
  rooms: emptyRooms(),
};

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** 서류마감·반입마감·출항일 '하루 전 오전 9시' 로컬 알림을 예약하고 그 id들을 돌려준다(지난 날짜는 건너뜀). */
async function scheduleSailingReminders(s: Sailing): Promise<string[]> {
  const ids: string[] = [];
  const plan: { label: string; date?: string }[] = [
    { label: '서류마감', date: s.docCutoff },
    { label: '반입마감', date: s.cyCutoff },
    { label: '출항(ETD)', date: s.etd },
  ];
  for (const p of plan) {
    if (!p.date || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) continue;
    const remind = new Date(`${p.date}T09:00:00`);
    remind.setDate(remind.getDate() - 1);
    if (remind.getTime() <= Date.now()) continue;
    const route = [s.from, s.to].filter(Boolean).join('→');
    const title = `🚢 ${s.carrier}${s.voyageNo ? ' ' + s.voyageNo : ''} ${p.label} 하루 전`;
    const body = `${p.label} ${p.date}${route ? ` · ${route}` : ''}`;
    const id = await scheduleReminder(title, body, remind).catch(() => undefined);
    if (id) ids.push(id);
  }
  return ids;
}

// SecureStore is native-only; fall back to AsyncStorage so the web preview still works.
const secret = {
  get: (k: string) => (Platform.OS === 'web' ? AsyncStorage.getItem(k) : SecureStore.getItemAsync(k)),
  set: (k: string, v: string) => (Platform.OS === 'web' ? AsyncStorage.setItem(k, v) : SecureStore.setItemAsync(k, v)),
};

/** 대화방 저장(방마다 한 칸). 읽기 코드 안의 '안전한' AsyncStorage 와 따로, 모듈의 것을 쓴다. */
const roomKv: RoomKv = {
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  removeItem: (k) => AsyncStorage.removeItem(k),
};
const roomSaver = makeRoomSaver(roomKv);

// ───────────── 저장소 안전장치 ─────────────
// 칸 하나가 안 읽힌다고(용량 초과·복호화 실패·깨진 값) 앱 전체가 빈 상태로 시작해 다음 저장 때 진짜 기억·할 일을
// 빈 목록으로 덮어쓰는 일을 막는다. 못 읽은 칸은 '보류'해 덮어쓰지 않고, 깨진 값은 파일로 따로 남겨 둔다.

/** 화면에 남겨 둘 최근 대화 수. 이보다 CHAT_SLACK 넘게 쌓이면 오래된 것을 보관함 파일로 옮긴다. */
const CHAT_KEEP = 300;
const CHAT_SLACK = 30;
/** 보관함에 못 옮기는 상황(저장 공간 부족 등)이 계속돼도, 이보다 길어지면 앱이 아예 못 읽게 되므로 자른다. */
const CHAT_HARD_MAX = 800;
/** 연속으로 못 읽은 칸 횟수(앱을 켤 때마다 셈). */
const UNREADABLE_KEY = 'dorothy.store.unreadable';

type StateKey = keyof AppState;

/** 저장 칸 이름 → 상태 이름. */
function stateKeyOf(storageKey: string): StateKey | undefined {
  if (storageKey === API_KEY) return 'apiKey';
  if (storageKey === COMPANY_TOKEN) return 'companyToken';
  const hit = (Object.keys(KEYS) as (keyof typeof KEYS)[]).find((k) => KEYS[k] === storageKey);
  return hit as StateKey | undefined;
}

/** 한 번 읽기(load)에서 생긴 문제를 모은다. */
type LoadGuard = {
  /** getItem 자체가 실패한 칸 → 저장 보류. */
  unreadable: Set<StateKey>;
  /** 값은 읽혔는데 JSON이 깨진 칸 → 원문을 파일로 남긴 뒤 기본값으로. */
  badJson: Map<StateKey, string>;
};

/**
 * 읽기 코드를 그대로 두고 그 안의 AsyncStorage/secret/JSON만 '안전한 것'으로 바꿔 끼우기 위한 도구.
 * 실패한 칸은 null(=기본값)로 넘기고 guard에 기록한다. 그래서 칸 하나가 실패해도 나머지는 정상으로 읽힌다.
 */
function makeLoadReaders(guard: LoadGuard) {
  const keysOfRaw = new Map<string, Set<StateKey>>();
  const track = (storageKey: string, v: string | null) => {
    const k = stateKeyOf(storageKey);
    if (k && v != null) keysOfRaw.set(v, (keysOfRaw.get(v) ?? new Set<StateKey>()).add(k));
    return v;
  };
  const fail = (storageKey: string, e: unknown, hold: boolean) => {
    const k = stateKeyOf(storageKey);
    if (k && hold) guard.unreadable.add(k);
    logError(`store.read:${k ?? storageKey}`, e);
    return null;
  };
  return {
    AsyncStorage: {
      getItem: (k: string): Promise<string | null> =>
        Promise.resolve()
          .then(() => AsyncStorage.getItem(k))
          .then((v) => track(k, v), (e) => fail(k, e, true)),
    },
    // 비밀(API 키·회사 토큰)은 복호화가 깨지면 되살릴 길이 없으니 보류하지 않는다 — 다시 넣으면 저장되게.
    secret: {
      get: (k: string): Promise<string | null> =>
        Promise.resolve()
          .then(() => secret.get(k))
          .then((v) => v, (e) => fail(k, e, false)),
    },
    JSON: {
      parse: (raw: string): any => {
        try {
          return globalThis.JSON.parse(raw);
        } catch (e) {
          for (const k of keysOfRaw.get(raw) ?? []) guard.badJson.set(k, raw);
          logError('store.parse', e);
          return undefined;
        }
      },
    },
  };
}

/** 읽은 값의 모양이 기본값과 다르면(배열 자리에 null 등) 기본값으로 바꾼다. 화면이 터지지 않게. */
function sanitizeLoaded(s: AppState): AppState {
  const out = { ...s } as Record<string, unknown>;
  const init = initialState as unknown as Record<string, unknown>;
  for (const k of Object.keys(init)) {
    const d = init[k];
    const v = out[k];
    if (v === undefined) out[k] = d;
    else if (Array.isArray(d)) out[k] = Array.isArray(v) ? v.filter((x) => x != null) : d;
    else if (d === null) out[k] = v === null || typeof v === 'number' ? v : null;
    else if (typeof d === 'object') out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(d as object), ...(v as object) } : d;
    else if (typeof v !== typeof d) out[k] = d;
  }
  return out as unknown as AppState;
}

/** 깨진 값을 휴대폰 안 파일로 남긴다(지우지 않음). 남겼으면 true → 그 칸은 새 값으로 저장해도 된다. */
async function saveRecovery(key: StateKey, raw: string): Promise<boolean> {
  try {
    const dir = FileSystem.documentDirectory;
    if (!dir) return false;
    await FileSystem.makeDirectoryAsync(`${dir}store-recovery`, { intermediates: true }).catch(() => {});
    await FileSystem.writeAsStringAsync(`${dir}store-recovery/${key}-${Date.now()}.txt`, raw);
    return true;
  } catch (e) {
    logError(`store.recovery:${key}`, e);
    return false;
  }
}

let warnedWrite = false;
let warnedHeld = false;

function onWriteError(key: StateKey, e: unknown) {
  logError(`store.save:${key}`, e);
  if (warnedWrite) return;
  warnedWrite = true;
  Alert.alert('저장 공간 부족', '방금 바뀐 내용을 휴대폰에 저장하지 못했어요. 휴대폰 저장 공간을 비우거나 오래된 대화를 지운 뒤 다시 해 주세요.');
}

function onHeldWrite(key: StateKey) {
  logError(`store.held:${key}`, '읽지 못한 칸이라 저장을 보류함');
  if (warnedHeld) return;
  warnedHeld = true;
  Alert.alert(
    '저장을 잠시 멈췄어요',
    '저장된 내용 일부를 읽지 못해서, 지워지지 않게 그 부분은 저장하지 않고 있어요. 앱을 완전히 껐다 켜 주세요. 계속되면 설정 → 건의·버그 신고로 알려 주세요.',
  );
}

/** 상태 한 칸을 저장한다. 실패는 기록하고 한 번 알린다(절대 throw하지 않음). 저장됐으면 true. */
function persistKey<K extends StateKey>(key: K, value: AppState[K]): Promise<boolean> {
  let job: Promise<unknown>;
  try {
    if (key === 'apiKey') job = secret.set(API_KEY, value as string);
    else if (key === 'companyToken') job = secret.set(COMPANY_TOKEN, value as string);
    else if (key === 'rooms') job = roomSaver.save(value as RoomsState);
    else if (key === 'briefingHour') job = value === null ? AsyncStorage.removeItem(KEYS.briefingHour) : AsyncStorage.setItem(KEYS.briefingHour, String(value));
    else job = AsyncStorage.setItem(KEYS[key as Exclude<StateKey, 'apiKey' | 'companyToken'>], JSON.stringify(value));
  } catch (e) {
    job = Promise.reject(e);
  }
  return Promise.resolve(job).then(
    () => true,
    (e) => {
      onWriteError(key, e);
      return false;
    },
  );
}

/** 한 칸을 단독으로 다시 읽는다(보류 해제 시도용). 실패하면 throw. */
async function readKey(key: StateKey): Promise<{ found: boolean; value: unknown }> {
  if (key === 'apiKey' || key === 'companyToken') {
    const v = await secret.get(key === 'apiKey' ? API_KEY : COMPANY_TOKEN);
    return { found: v != null, value: v ?? '' };
  }
  if (key === 'rooms') {
    const r = await loadRooms(roomKv);
    if (r.failed) throw new Error('대화방 칸을 아직 못 읽음');
    roomSaver.loaded(r.rooms);
    return { found: true, value: r.rooms };
  }
  const raw = await AsyncStorage.getItem(KEYS[key as Exclude<StateKey, 'apiKey' | 'companyToken'>]);
  if (raw == null) return { found: false, value: undefined };
  if (key === 'briefingHour') return { found: true, value: Number(raw) };
  return { found: true, value: JSON.parse(raw) };
}

type WithId = { id: string };
const isIdList = (v: unknown): v is WithId[] => Array.isArray(v) && v.every((x) => x && typeof x === 'object' && typeof (x as WithId).id === 'string');

/** 저장돼 있던 목록에, 메모리에서 새로 생긴 항목(id 기준)을 덧붙인다. 목록이 아니면 메모리 값이 이긴다. */
function mergeStoredWithMemory(stored: unknown, memory: unknown): unknown {
  if (isRoomsState(stored) && isRoomsState(memory)) return mergeRooms(stored, memory);
  if (isIdList(stored) && isIdList(memory)) {
    const have = new Set(stored.map((x) => x.id));
    return [...stored, ...memory.filter((x) => !have.has(x.id))];
  }
  return memory;
}

/** 저장·받은 함에서 읽은 기억 출처를 확인한다(모양이 이상하면 없음 = '예전 기억'). */
function cleanSource(v: unknown): MemorySource | undefined {
  const s = v as MemorySource | undefined;
  if (!s || typeof s !== 'object' || (s.kind !== 'said' && s.kind !== 'inferred' && s.kind !== 'import')) return undefined;
  return { kind: s.kind, ...(typeof s.ref === 'string' && s.ref ? { ref: s.ref } : {}), at: typeof s.at === 'string' ? s.at : '' };
}

// ───────────── 폰·컴퓨터 동기화 연결점 ─────────────
/** 동기화되는 칸. 이 칸이 바뀌면 sync.ts에 알려(30초 이상 모아서) 서버에 올리게 한다. */
const SYNCED_KEYS = new Set<StateKey>([
  'chat', 'memories', 'tasks', 'followups', 'documents', 'journal', 'expenses', 'tombstones',
  'profile', 'workspaceId', 'autoUpgrade', 'pricing', 'fxRooms', 'todoRooms', 'styleProfile', 'serverBrain', 'briefingHour',
]);
let syncHook: (() => void) | null = null;
/** 동기화로 받은 것을 넣는 중(그 변경은 다시 '바뀜'으로 알리지 않는다). */
let applyingSync = false;

/** sync.ts가 '동기화할 것이 바뀜' 알림을 받으려고 건다(null이면 끔). */
export function setSyncChangeHook(fn: (() => void) | null) {
  syncHook = fn;
}

function useStoreValue() {
  const [state, setState] = useState<AppState>(initialState);
  const [loaded, setLoaded] = useState(false);
  // The assistant's tool loop runs across several awaits; it reads the latest state through this ref.
  const ref = useRef(state);
  /** 다 읽었는지(렌더와 무관하게 즉시 확인). 다 읽기 전의 변경은 저장하지 않고 early에 모은다. */
  const loadedRef = useRef(false);
  const early = useRef(new Map<StateKey, unknown>());
  /** 읽지 못해 저장을 보류 중인 칸. 덮어쓰면 진짜 데이터가 지워지므로 다시 읽힐 때까지 저장하지 않는다. */
  const held = useRef(new Set<StateKey>());
  /** 칸별 마지막 저장 작업(받은 함 비우기 전에 저장이 끝났는지 기다릴 때). */
  const writes = useRef(new Map<StateKey, Promise<boolean>>());
  /** 보류 중에 메모리에서 바뀐 칸(다시 읽히면 저장값과 합쳐야 함). */
  const heldDirty = useRef(new Set<StateKey>());
  /** 저장된 값을 다 읽어 ref에 올렸는지(그 뒤의 실패는 전체 보류까지 할 일은 아님). */
  const readOk = useRef(false);
  /** 렌더마다 최신 함수로 바꿔 끼우는 내부 작업들(효과에서 deps 없이 부르려고). */
  const jobs = useRef({
    afterLoad: async (_guard: LoadGuard) => {},
    refresh: async () => {},
    mergeIncoming: async () => {},
    trimChat: () => {},
    trimRooms: () => {},
  });

  useEffect(() => {
    (async () => {
      // 아래 읽기 코드는 그대로 두고, 이 안에서만 AsyncStorage·secret·JSON을 '안전한 것'으로 바꿔 끼운다:
      // 칸 하나가 실패해도 나머지는 읽고, 실패한 칸은 guard에 적어 덮어쓰지 않게 한다.
      const guard: LoadGuard = { unreadable: new Set(), badJson: new Map() };
      const { AsyncStorage, secret, JSON } = makeLoadReaders(guard);
      const [tasks, followups, memories, profile, chat, hour, apiKey, voiceOnOpen, workspaceId, model, planHour, speakerMatch, voiceId, companyUrl, companyToken, weeklyReportDay, speechRate, routines, standbyShortcut, voiceHiAccuracy, sailings, todoRooms, todoCandidates, fxRooms, expenses, chatSummary, chatSummaryUpto, autoUpgrade, serverBrain, documents, pricing, styleProfile, journal, voiceAutoSend, memoryQueue, tombstones, syncOn] = await Promise.all([
        AsyncStorage.getItem(KEYS.tasks),
        AsyncStorage.getItem(KEYS.followups),
        AsyncStorage.getItem(KEYS.memories),
        AsyncStorage.getItem(KEYS.profile),
        AsyncStorage.getItem(KEYS.chat),
        AsyncStorage.getItem(KEYS.briefingHour),
        secret.get(API_KEY),
        AsyncStorage.getItem(KEYS.voiceOnOpen),
        AsyncStorage.getItem(KEYS.workspaceId),
        AsyncStorage.getItem(KEYS.model),
        AsyncStorage.getItem(KEYS.planHour),
        AsyncStorage.getItem(KEYS.speakerMatch),
        AsyncStorage.getItem(KEYS.voiceId),
        AsyncStorage.getItem(KEYS.companyUrl),
        secret.get(COMPANY_TOKEN),
        AsyncStorage.getItem(KEYS.weeklyReportDay),
        AsyncStorage.getItem(KEYS.speechRate),
        AsyncStorage.getItem(KEYS.routines),
        AsyncStorage.getItem(KEYS.standbyShortcut),
        AsyncStorage.getItem(KEYS.voiceHiAccuracy),
        AsyncStorage.getItem(KEYS.sailings),
        AsyncStorage.getItem(KEYS.todoRooms),
        AsyncStorage.getItem(KEYS.todoCandidates),
        AsyncStorage.getItem(KEYS.fxRooms),
        AsyncStorage.getItem(KEYS.expenses),
        AsyncStorage.getItem(KEYS.chatSummary),
        AsyncStorage.getItem(KEYS.chatSummaryUpto),
        AsyncStorage.getItem(KEYS.autoUpgrade),
        AsyncStorage.getItem(KEYS.serverBrain),
        AsyncStorage.getItem(KEYS.documents),
        AsyncStorage.getItem(KEYS.pricing),
        AsyncStorage.getItem(KEYS.styleProfile),
        AsyncStorage.getItem(KEYS.journal),
        AsyncStorage.getItem(KEYS.voiceAutoSend),
        AsyncStorage.getItem(KEYS.memoryQueue),
        AsyncStorage.getItem(KEYS.tombstones),
        AsyncStorage.getItem(KEYS.syncOn),
      ]);
      // 대화방은 방마다 따로 읽는다(roomStorage). 못 읽으면 덮어쓰지 않게 보류, 깨진 글은 파일로 남긴다.
      const roomsLoad = await loadRooms(roomKv);
      if (roomsLoad.failed) guard.unreadable.add('rooms');
      else roomSaver.loaded(roomsLoad.rooms);
      if (roomsLoad.broken.length) guard.badJson.set('rooms', roomsLoad.broken.join('\n\n----\n\n'));
      ref.current = {
        tasks: tasks ? JSON.parse(tasks) : [],
        followups: followups ? JSON.parse(followups) : [],
        memories: memories ? JSON.parse(memories) : [],
        profile: profile ? JSON.parse(profile) : initialState.profile,
        chat: chat ? sanitizeChat(JSON.parse(chat)) : [],
        briefingHour: hour ? Number(hour) : null,
        planHour: planHour ? JSON.parse(planHour) : null,
        speakerMatch: speakerMatch ? JSON.parse(speakerMatch) : false,
        voiceId: voiceId ? JSON.parse(voiceId) : '',
        voiceOnOpen: voiceOnOpen ? JSON.parse(voiceOnOpen) : 'off',
        apiKey: apiKey ?? '',
        workspaceId: workspaceId ? JSON.parse(workspaceId) : '',
        model: model ? JSON.parse(model) : 'haiku',
        companyUrl: companyUrl ? JSON.parse(companyUrl) : '',
        companyToken: companyToken ?? '',
        weeklyReportDay: weeklyReportDay ? JSON.parse(weeklyReportDay) : null,
        speechRate: speechRate ? JSON.parse(speechRate) : 1.05,
        routines: routines ? JSON.parse(routines) : [],
        standbyShortcut: standbyShortcut ? JSON.parse(standbyShortcut) : false,
        voiceHiAccuracy: voiceHiAccuracy ? JSON.parse(voiceHiAccuracy) : true,
        sailings: sailings ? JSON.parse(sailings) : [],
        todoRooms: todoRooms ? JSON.parse(todoRooms) : [],
        todoCandidates: todoCandidates ? JSON.parse(todoCandidates) : [],
        fxRooms: fxRooms ? JSON.parse(fxRooms) : initialState.fxRooms,
        expenses: expenses ? JSON.parse(expenses) : [],
        chatSummary: chatSummary ? JSON.parse(chatSummary) : '',
        chatSummaryUpto: chatSummaryUpto ? JSON.parse(chatSummaryUpto) : 0,
        autoUpgrade: autoUpgrade ? JSON.parse(autoUpgrade) : true,
        serverBrain: serverBrain ? JSON.parse(serverBrain) : initialState.serverBrain,
        documents: documents ? JSON.parse(documents) : [],
        pricing: pricing ? { ...DEFAULT_PRICING, ...JSON.parse(pricing) } : DEFAULT_PRICING,
        styleProfile: styleProfile ? { ...DEFAULT_STYLE, ...JSON.parse(styleProfile) } : DEFAULT_STYLE,
        journal: journal ? JSON.parse(journal) : [],
        voiceAutoSend: voiceAutoSend ? JSON.parse(voiceAutoSend) : false,
        memoryQueue: memoryQueue ? JSON.parse(memoryQueue) : [],
        tombstones: tombstones ? { ...emptyTombstones(), ...JSON.parse(tombstones) } : emptyTombstones(),
        syncOn: syncOn ? JSON.parse(syncOn) : true,
        rooms: roomsLoad.rooms,
      };
      await jobs.current.afterLoad(guard);
      setSpeechVoice(ref.current.voiceId);
      setSpeechRate(ref.current.speechRate);
      setCompanyConfig(ref.current.companyUrl, ref.current.companyToken);
      setState(ref.current);
      setLoaded(true);
    })()
      .catch((e) => {
        logError('store.load', e);
        // 값을 다 읽기도 전에 실패했다면 지금 상태는 빈 기본값뿐: 모든 칸을 보류해 진짜 데이터를 덮어쓰지 않게 한다.
        if (!readOk.current) for (const k of Object.keys(initialState) as StateKey[]) if (k !== 'apiKey' && k !== 'companyToken') held.current.add(k);
      })
      .finally(() => {
        // 무슨 일이 있어도 '다 읽음'으로 넘어간다(예전엔 실패하면 화면이 영원히 빙글빙글). 두 번 불려도 무해.
        loadedRef.current = true;
        setState(ref.current);
        setLoaded(true);
      });
  }, []);

  // 앱이 다시 앞으로 오면: 못 읽었던 칸을 다시 읽어 보고, 백그라운드가 넘겨준 새 기억·후보·말투를 합친다.
  // 같은 실행 안에서 백그라운드 작업이 새 항목을 넣으면(앱이 열려 있을 때) 바로 합친다.
  useEffect(() => {
    const sub = RNAppState.addEventListener('change', (s) => {
      if (s === 'active') jobs.current.refresh().catch((e) => logError('store.refresh', e));
    });
    const off = onIncoming(() => {
      jobs.current.mergeIncoming().catch((e) => logError('store.incoming', e));
    });
    return () => {
      sub.remove();
      off();
    };
  }, []);

  const update = useCallback(<K extends keyof AppState>(key: K, value: AppState[K]) => {
    ref.current = { ...ref.current, [key]: value };
    setState(ref.current);
    if (key === 'voiceId') setSpeechVoice(value as string);
    if (key === 'speechRate') setSpeechRate(value as number);
    if (key === 'companyUrl' || key === 'companyToken') {
      const { companyUrl, companyToken } = ref.current;
      setCompanyConfig(companyUrl, companyToken);
      // 카톡 알림 올리기(알림 서비스)는 주소·토큰을 따로 갖고 있다 → 바뀌면 같이 바꾸고, 연결을 끊으면 같이 끈다.
      if (!companyUrl && !companyToken) configurePhoneUplink(false, '', '');
      else if (companyUrl && companyToken) refreshPhoneUplink(companyFileUrl('dorothy_kakao_phone.php'), companyToken);
    }
    // 다 읽기 전의 변경은 바로 저장하지 않는다(빈 목록으로 덮어쓰기 방지) — 다 읽은 뒤 저장된 값과 합쳐 저장.
    if (!loadedRef.current) {
      early.current.set(key, value);
      return;
    }
    // 읽지 못한 칸은 덮어쓰지 않는다(이번 실행 동안 메모리에서만 바뀜). 다시 읽히면 합쳐서 저장한다.
    if (held.current.has(key)) {
      heldDirty.current.add(key);
      onHeldWrite(key);
      return;
    }
    writes.current.set(key, persistKey(key, value));
    if (SYNCED_KEYS.has(key) && !applyingSync) syncHook?.();
  }, []);

  /** 오래된 대화를 보관함 파일로 옮기고 최근 CHAT_KEEP턴만 남긴다(보관에 성공한 뒤에만 지움). */
  const trimming = useRef(false);
  const trimChat = () => {
    const chat = ref.current.chat;
    if (trimming.current || held.current.has('chat') || chat.length <= CHAT_KEEP + CHAT_SLACK) return;
    trimming.current = true;
    const old = chat.slice(0, chat.length - CHAT_KEEP);
    const cut = (ids: Set<string>) => {
      const cur = ref.current.chat;
      const kept = cur.filter((t) => !ids.has(t.id));
      const removed = cur.length - kept.length;
      if (!removed) return;
      update('chat', kept);
      // 요약이 덮고 있던 앞쪽 턴 수도 지운 만큼 당긴다(요약 내용은 그대로).
      update('chatSummaryUpto', Math.max(0, (ref.current.chatSummaryUpto ?? 0) - removed));
    };
    archiveChatTurns(old)
      .then(() => cut(new Set(old.map((t) => t.id))))
      .catch((e) => {
        logError('chat.archive', e);
        // 보관이 계속 안 되는데 너무 길어지면 앱이 대화를 아예 못 읽게 된다 — 그때만 보관 없이 자른다.
        if (ref.current.chat.length > CHAT_HARD_MAX) cut(new Set(ref.current.chat.slice(0, ref.current.chat.length - CHAT_KEEP).map((t) => t.id)));
      })
      .finally(() => {
        trimming.current = false;
      });
  };

  /** 대화방도 넘치면 오래된 말을 보관함 파일로(말마다 방 이름이 적혀 있어 검색에서 어느 방인지 보인다). */
  const trimmingRooms = useRef(false);
  const trimRooms = () => {
    if (trimmingRooms.current || held.current.has('rooms')) return;
    const old = Object.values(ref.current.rooms.turns).flatMap((list) => overflowTurns(list));
    if (!old.length) return;
    trimmingRooms.current = true;
    const ids = new Set(old.map((t) => t.id));
    archiveChatTurns(old)
      .then(() => {
        const cur = ref.current.rooms;
        const turns: RoomsState['turns'] = {};
        for (const [room, list] of Object.entries(cur.turns)) turns[room] = list.some((t) => ids.has(t.id)) ? list.filter((t) => !ids.has(t.id)) : list;
        update('rooms', { ...cur, turns });
      })
      .catch((e) => logError('rooms.archive', e))
      .finally(() => {
        trimmingRooms.current = false;
      });
  };

  /** 백그라운드가 넘겨준 기억·할 일 후보·말투를 합치고 받은 함을 비운다(한 번에 하나씩). */
  const mergeChain = useRef<Promise<void>>(Promise.resolve());
  const mergeIncomingNow = async () => {
    if (!loadedRef.current) return;
    const saved = async (key: StateKey) => (await writes.current.get(key)) !== false;
    if (!held.current.has('memories') && !held.current.has('memoryQueue')) {
      // pending: true 인 것은 백그라운드가 알아낸 사실 → 바로 기억하지 않고 '확인할 기억' 줄로.
      const inc = await peekIncoming<Memory & { pending?: boolean }>('memories');
      if (inc.keys.length) {
        const cur = ref.current.memories;
        const queue = ref.current.memoryQueue ?? [];
        const dismissed = inc.items.some((m) => m.pending) ? await readDismissedKeys() : new Set<string>();
        const ids = new Set([...cur, ...queue].map((m) => m.id));
        const texts = new Set([...cur, ...queue].map((m) => memoryKey(String(m.content ?? ''))));
        const add: Memory[] = [];
        const ask: Memory[] = [];
        for (const m of inc.items) {
          const text = String(m.content ?? '').trim();
          const norm = memoryKey(text);
          if (!norm || ids.has(m.id) || texts.has(norm) || (m.pending && dismissed.has(norm))) continue;
          ids.add(m.id);
          texts.add(norm);
          const source = cleanSource(m.source);
          const mem: Memory = { id: m.id, category: m.category || '기타', content: text, createdAt: m.createdAt || new Date().toISOString(), ...(source ? { source } : {}) };
          (m.pending ? ask : add).push(mem);
        }
        let ok = true;
        if (add.length) {
          update('memories', [...cur, ...add]);
          ok = await saved('memories');
        }
        if (ask.length) {
          update('memoryQueue', [...queue, ...ask].slice(-QUEUE_MAX));
          ok = (await saved('memoryQueue')) && ok;
        }
        if (ok) await clearIncoming(inc.keys);
      }
    }
    if (!held.current.has('todoCandidates')) {
      const inc = await peekIncoming<TodoCandidate>('todoCandidates');
      if (inc.keys.length) {
        const cur = ref.current.todoCandidates;
        const ids = new Set(cur.map((c) => c.id));
        const seen = new Set(cur.map((c) => `${c.who}|${c.title}`.toLowerCase()));
        const add: TodoCandidate[] = [];
        for (const c of inc.items) {
          const k = `${c.who ?? ''}|${c.title ?? ''}`.toLowerCase();
          if (!c.title?.trim() || ids.has(c.id) || seen.has(k)) continue;
          ids.add(c.id);
          seen.add(k);
          add.push({ ...c, who: c.who ?? '', room: c.room ?? '', createdAt: c.createdAt || new Date().toISOString() });
        }
        let ok = true;
        if (add.length) {
          update('todoCandidates', [...cur, ...add].slice(-30));
          ok = await saved('todoCandidates');
        }
        if (ok) await clearIncoming(inc.keys);
      }
    }
    if (!held.current.has('styleProfile')) {
      const st = await peekIncomingStyle();
      if (st) {
        const cur = ref.current.styleProfile;
        let ok = true;
        if (st.guide.trim() && (!cur.learnedAt || st.learnedAt >= cur.learnedAt)) {
          update('styleProfile', { ...cur, guide: st.guide, learnedAt: st.learnedAt });
          ok = await saved('styleProfile');
        }
        if (ok) await clearIncomingStyle(st);
      }
    }
    if (!held.current.has('followups')) {
      // 도로시가 백그라운드에서 찾은 회신 대기·받을 것. 같은 상대(·같은 받을 것)가 이미 열려 있으면 더 쌓지 않는다.
      const inc = await peekIncoming<Followup>('followups');
      if (inc.keys.length) {
        const cur = ref.current.followups;
        const ids = new Set(cur.map((f) => f.id));
        const norm = (v: unknown) => String(v ?? '').replace(/\s/g, '').toLowerCase();
        const add: Followup[] = [];
        // 2026-12-07 #197 - 백그라운드가 '사무실 PC 에서 답장함'을 보면 같은 id 를 done:true 로 넣는다 → 여기서 끝냄 처리.
        const doneIds = new Set(inc.items.filter((f) => f && f.done === true && typeof f.id === 'string').map((f) => f.id));
        for (const f of inc.items) {
          if (doneIds.has(f.id)) continue;
          if (!String(f.who ?? '').trim() || !String(f.what ?? '').trim() || ids.has(f.id)) continue;
          const dir = f.direction === 'awaiting' ? 'awaiting' : 'owe';
          const dup = [...cur, ...add].some(
            (o) => !o.done && (o.direction ?? 'owe') === dir && norm(o.who) === norm(f.who) && (dir === 'owe' || norm(o.what) === norm(f.what)),
          );
          if (dup) continue;
          ids.add(f.id);
          add.push({ ...f, direction: dir, done: false, createdAt: f.createdAt || new Date().toISOString(), notificationId: undefined });
        }
        const finish = cur.filter((f) => doneIds.has(f.id) && !f.done);
        for (const f of finish) if (f.notificationId) cancelReminder(f.notificationId).catch(() => {});
        let ok = true;
        if (add.length || finish.length) {
          const stamp = new Date().toISOString();
          const next = finish.length ? cur.map((f) => (doneIds.has(f.id) && !f.done ? { ...f, done: true, notificationId: undefined, updatedAt: stamp } : f)) : cur;
          update('followups', [...next, ...add]);
          ok = await saved('followups');
        }
        if (ok) await clearIncoming(inc.keys);
      }
    }
    if (!held.current.has('chat')) {
      // 도로시가 먼저 확인해 올린 말(회신 대기·받을 것 묶음). 대화 끝에 붙인다.
      const inc = await peekIncoming<ChatTurn>('chat');
      if (inc.keys.length) {
        const cur = ref.current.chat;
        const ids = new Set(cur.map((x) => x.id));
        const add = inc.items
          .filter((x) => !ids.has(x.id) && typeof x.text === 'string' && x.text.trim())
          .map((x): ChatTurn => ({ ...x, role: 'assistant', createdAt: x.createdAt || new Date().toISOString(), drafts: Array.isArray(x.drafts) ? x.drafts : undefined }))
          .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
        let ok = true;
        if (add.length) {
          update('chat', [...cur, ...add]);
          ok = await saved('chat');
          trimChat();
        }
        if (ok) await clearIncoming(inc.keys);
      }
      // 단계적 위임: 백그라운드가 대신 보낸 초안은 카드를 '보냄'으로 닫는다(백그라운드는 대화 칸을 직접 못 고침).
      if (ref.current.chat.some((t) => Array.isArray(t.drafts) && t.drafts.some((d) => d && !d.status && d.kind === 'kakao'))) {
        const autos = await autoSentKeys().catch(() => new Set<string>());
        if (autos.size) {
          let hit = false;
          const next = ref.current.chat.map((t) => {
            if (!Array.isArray(t.drafts) || !t.drafts.some((d) => d && !d.status && autos.has(`${t.id}:${d.id}`))) return t;
            hit = true;
            return { ...t, drafts: t.drafts.map((d) => (d && !d.status && autos.has(`${t.id}:${d.id}`) ? { ...d, status: 'sent' as const } : d)), updatedAt: new Date().toISOString() };
          });
          if (hit) update('chat', next);
        }
      }
    }
  };
  const mergeIncoming = () => {
    const run = mergeChain.current.then(mergeIncomingNow);
    mergeChain.current = run.catch((e) => logError('store.incoming', e));
    return run;
  };

  /** 보류 중인 칸을 다시 읽어 본다. 읽히면 저장된 값에 이번 실행 중 새로 생긴 항목만 합쳐 저장하고 보류를 푼다. */
  const retryHeld = async () => {
    for (const k of [...held.current]) {
      try {
        const { found, value } = await readKey(k);
        const dirty = heldDirty.current.has(k);
        const memory = ref.current[k];
        const next = !found ? memory : dirty ? mergeStoredWithMemory(value, memory) : value;
        held.current.delete(k);
        heldDirty.current.delete(k);
        const clean = sanitizeLoaded({ ...ref.current, [k]: next } as AppState)[k];
        if (found && !dirty) {
          // 이번 실행 중 안 바뀐 칸: 저장된 값을 화면에만 올린다(다시 쓸 필요 없음).
          ref.current = { ...ref.current, [k]: clean };
          setState(ref.current);
        } else {
          update(k, clean as never);
        }
      } catch (e) {
        logError(`store.reread:${k}`, e);
      }
    }
  };

  const afterLoad = async (guard: LoadGuard) => {
    readOk.current = true;
    try {
      ref.current = sanitizeLoaded(ref.current);
    } catch (e) {
      logError('store.sanitize', e);
    }
    for (const k of guard.unreadable) held.current.add(k);
    for (const [k, raw] of guard.badJson) {
      // 깨진 값은 파일로 남겼으면 기본값으로 새로 시작해도 된다. 못 남겼으면 덮어쓰지 않게 보류.
      if (!(await saveRecovery(k, raw))) held.current.add(k);
    }
    // 대화 칸이 너무 커져 두 번 연속 못 읽었다면 앞으로도 못 읽는다(안드로이드 한 칸 2MB 한계): 보류를 풀어
    // 새 대화라도 저장되게 한다. 다른 칸은 작아서 보통 일시적이니 계속 보류한다.
    try {
      const raw = await AsyncStorage.getItem(UNREADABLE_KEY).catch(() => null);
      const prev: Record<string, number> = raw ? JSON.parse(raw) : {};
      const next: Record<string, number> = {};
      for (const k of guard.unreadable) next[k] = (Number(prev[k]) || 0) + 1;
      if (next.chat >= 2) {
        held.current.delete('chat');
        logError('store.chat', '대화 칸을 두 번 연속 못 읽어 새로 시작함');
      }
      if (Object.keys(next).length) await AsyncStorage.setItem(UNREADABLE_KEY, JSON.stringify(next));
      else if (raw) await AsyncStorage.removeItem(UNREADABLE_KEY);
    } catch (e) {
      logError('store.unreadable', e);
    }
    loadedRef.current = true;
    const pending = [...early.current];
    early.current.clear();
    for (const [k, v] of pending) update(k, mergeStoredWithMemory(ref.current[k], v) as never);
    await mergeIncoming().catch(() => {});
    trimChat();
  };
  const refresh = async () => {
    if (!loadedRef.current) return;
    await retryHeld();
    await mergeIncoming().catch(() => {});
  };
  // 효과(effect)들이 늘 최신 함수를 부르도록 렌더 뒤에 바꿔 끼운다(렌더 중 ref 쓰기 금지 규칙).
  useEffect(() => {
    jobs.current = {
      afterLoad,
      refresh,
      mergeIncoming: async () => {
        await mergeIncoming();
      },
      trimChat,
      trimRooms,
    };
  });

  const actions = useMemo(() => {
    /** 지운 id를 묘비로 남긴다(다른 기기에서도 지워지게). */
    const bury = (kind: CollectionName, ids: string[]) => {
      if (!ids.length) return;
      const cur = ref.current.tombstones ?? emptyTombstones();
      update('tombstones', { ...cur, [kind]: addTombs(cur[kind], ids, new Date().toISOString(), Date.now()) });
    };
    /** 할 일의 알림 번호만 바꾼다(동기화 뒤 알림 맞추기 — '고친 시각'은 그대로). */
    const patchNotification = (id: string, notificationId: string | undefined) => {
      applyingSync = true;
      try {
        update('tasks', ref.current.tasks.map((x) => (x.id === id ? { ...x, notificationId } : x)));
      } finally {
        applyingSync = false;
      }
    };
    const a = {
      setSyncOn: (on: boolean) => update('syncOn', on),
      setProfile: (profile: Profile) => update('profile', profile),
      setApiKey: (key: string) => update('apiKey', key.trim()),
      setWorkspaceId: (id: string) => update('workspaceId', id.trim()),
      setModel: (model: ModelChoice) => update('model', model),
      setBriefingHour: (hour: number | null) => update('briefingHour', hour),
      setPlanHour: (hour: number | null) => update('planHour', hour),
      setSpeakerMatch: (on: boolean) => update('speakerMatch', on),
      setVoiceId: (id: string) => update('voiceId', id),
      setSpeechRate: (rate: number) => update('speechRate', rate),
      setVoiceOnOpen: (mode: VoiceOnOpen) => update('voiceOnOpen', mode),
      setCompanyUrl: (url: string) => update('companyUrl', url.trim()),
      setCompanyToken: (tkn: string) => update('companyToken', tkn.trim()),
      setWeeklyReportDay: (day: number | null) => update('weeklyReportDay', day),
      setStandbyShortcut: (on: boolean) => update('standbyShortcut', on),
      setVoiceHiAccuracy: (on: boolean) => update('voiceHiAccuracy', on),
      setVoiceAutoSend: (on: boolean) => update('voiceAutoSend', on),
      setAutoUpgrade: (on: boolean) => update('autoUpgrade', on),
      setServerBrain: (config: ServerBrainConfig) =>
        update('serverBrain', { url: config.url.trim(), model: config.model.trim(), key: config.key.trim() }),

      async addTask(input: { title: string; dueAt?: string; notes?: string }): Promise<Task> {
        const task: Task = { id: newId(), done: false, createdAt: new Date().toISOString(), ...input };
        if (task.dueAt) {
          task.notificationId = await scheduleReminder('⏰ ' + task.title, task.notes ?? '도로시가 알려드려요', new Date(task.dueAt), { taskId: task.id });
        }
        update('tasks', [...ref.current.tasks, task]);
        return task;
      },
      async setTaskDone(id: string, done: boolean): Promise<Task | undefined> {
        const task = ref.current.tasks.find((t) => t.id === id);
        if (!task) return undefined;
        if (done) await cancelReminder(task.notificationId);
        const next = { ...task, done, notificationId: done ? undefined : task.notificationId, updatedAt: new Date().toISOString() };
        update('tasks', ref.current.tasks.map((t) => (t.id === id ? next : t)));
        return next;
      },
      async deleteTask(id: string) {
        await cancelReminder(ref.current.tasks.find((t) => t.id === id)?.notificationId);
        update('tasks', ref.current.tasks.filter((t) => t.id !== id));
        bury('tasks', [id]);
      },
      /** Edits a task and, when dueAt changes (including snoozing it later or clearing it), reschedules the reminder. */
      async updateTask(id: string, patch: { title?: string; notes?: string; dueAt?: string | null }): Promise<Task | undefined> {
        const task = ref.current.tasks.find((t) => t.id === id);
        if (!task) return undefined;
        let notificationId = task.notificationId;
        let dueAt = task.dueAt;
        if (patch.dueAt !== undefined) {
          await cancelReminder(task.notificationId);
          notificationId = undefined;
          dueAt = patch.dueAt ?? undefined;
          if (dueAt && new Date(dueAt).getTime() > Date.now()) {
            notificationId = await scheduleReminder('⏰ ' + (patch.title ?? task.title), (patch.notes ?? task.notes) ?? '도로시가 알려드려요', new Date(dueAt), { taskId: id });
          }
        }
        const next: Task = {
          ...task,
          title: patch.title ?? task.title,
          notes: patch.notes !== undefined ? patch.notes : task.notes,
          dueAt,
          notificationId,
          updatedAt: new Date().toISOString(),
        };
        update('tasks', ref.current.tasks.map((t) => (t.id === id ? next : t)));
        return next;
      },

      /** Creates a recurring reminder (daily, or weekly when weekday is set) and schedules it. */
      async addRoutine(input: { title: string; hour: number; minute: number; repeat: 'daily' | 'weekly'; weekday?: number }): Promise<Routine> {
        const routine: Routine = { id: newId(), createdAt: new Date().toISOString(), ...input };
        routine.notificationId = await scheduleRepeatingReminder(
          '🔁 ' + routine.title,
          '도로시가 챙겨 드려요',
          routine.hour,
          routine.minute,
          routine.repeat === 'weekly' ? routine.weekday : undefined,
        );
        update('routines', [...ref.current.routines, routine]);
        return routine;
      },
      async deleteRoutine(id: string): Promise<boolean> {
        const routine = ref.current.routines.find((r) => r.id === id);
        if (!routine) return false;
        await cancelReminder(routine.notificationId);
        update('routines', ref.current.routines.filter((r) => r.id !== id));
        return true;
      },

      addMemory(category: string, content: string, source?: MemorySource): Memory {
        const memory: Memory = { id: newId(), category, content, createdAt: new Date().toISOString(), ...(source ? { source } : {}) };
        update('memories', [...ref.current.memories, memory]);
        return memory;
      },
      /** 지금 기억 전체(대화 도중 바뀐 것까지). */
      getMemories: (): Memory[] => ref.current.memories,
      /** 지운 기억을 되살린다(같은 id·출처 그대로, 가능하면 원래 자리에). 이미 있으면 그대로. */
      restoreMemory(m: Memory, index?: number): void {
        const cur = ref.current.memories;
        if (!m || cur.some((x) => x.id === m.id)) return;
        const at = typeof index === 'number' && index >= 0 && index <= cur.length ? index : cur.length;
        // 되살린 시각을 적어, 다른 기기에 남은 '지움' 묘비보다 최근 것이 되게 한다.
        update('memories', [...cur.slice(0, at), { ...m, updatedAt: new Date().toISOString() }, ...cur.slice(at)]);
      },
      /** '확인할 기억'에 넣는다(바로 기억하지 않음). 이미 기억·줄에 있거나 비면 건너뛴다. 넣은 것을 돌려준다. */
      queueMemories(list: { category: string; content: string; source?: MemorySource }[]): Memory[] {
        const queue = ref.current.memoryQueue ?? [];
        const known = new Set([...ref.current.memories, ...queue].map((m) => memoryKey(m.content ?? '')));
        const fresh: Memory[] = [];
        for (const f of list) {
          const content = String(f.content ?? '').trim();
          const k = memoryKey(content);
          if (!k || known.has(k)) continue;
          known.add(k);
          const at = new Date().toISOString();
          fresh.push({ id: newId(), category: f.category?.trim() || '기타', content, createdAt: at, source: f.source ?? { kind: 'inferred', at } });
        }
        if (fresh.length) update('memoryQueue', [...queue, ...fresh].slice(-QUEUE_MAX));
        return fresh;
      },
      /** 확인할 기억을 '맞아요'로 기억에 넣는다(고쳐서 넣을 수도). 넣은 기억을 돌려준다. */
      approveQueuedMemory(id: string, patch?: { category?: string; content?: string }): Memory | undefined {
        const q = (ref.current.memoryQueue ?? []).find((m) => m.id === id);
        if (!q) return undefined;
        update('memoryQueue', (ref.current.memoryQueue ?? []).filter((m) => m.id !== id));
        const content = (patch?.content ?? q.content).trim();
        if (!content) return undefined;
        const k = memoryKey(content);
        const dup = ref.current.memories.find((m) => memoryKey(m.content ?? '') === k);
        if (dup) return dup;
        const memory: Memory = { ...q, category: patch?.category?.trim() || q.category || '기타', content, source: q.source ?? { kind: 'inferred', at: q.createdAt } };
        update('memories', [...ref.current.memories, memory]);
        return memory;
      },
      /** 확인할 기억을 '아니에요'로 버린다(같은 사실을 다시 묻지 않게 적어 둠). remember=false면 적지 않고 줄에서만 뺀다. */
      dismissQueuedMemory(id: string, remember = true): void {
        const q = (ref.current.memoryQueue ?? []).find((m) => m.id === id);
        if (!q) return;
        update('memoryQueue', (ref.current.memoryQueue ?? []).filter((m) => m.id !== id));
        if (remember) rememberDismissed([q.content]).catch(() => {});
      },
      deleteMemory(id: string): boolean {
        const exists = ref.current.memories.some((m) => m.id === id);
        update('memories', ref.current.memories.filter((m) => m.id !== id));
        if (exists) bury('memories', [id]);
        return exists;
      },
      /** Fixes a memory in place (wrong fact or category) instead of deleting and re-adding it. */
      updateMemory(id: string, patch: { category?: string; content?: string }): boolean {
        const m = ref.current.memories.find((x) => x.id === id);
        if (!m) return false;
        const next: Memory = { ...m, category: patch.category ?? m.category, content: patch.content ?? m.content, updatedAt: new Date().toISOString() };
        update('memories', ref.current.memories.map((x) => (x.id === id ? next : x)));
        return true;
      },

      /** Saves one sailing/booking Dorothy read from a schedule photo (shown on the 스케줄 calendar/list). */
      addSailing(input: Omit<Sailing, 'id' | 'createdAt'>): Sailing {
        // Skip an obvious duplicate (same carrier + voyage + ETD still listed).
        const dup = ref.current.sailings.find(
          (s) => s.carrier === input.carrier && (s.voyageNo ?? '') === (input.voyageNo ?? '') && (s.etd ?? '') === (input.etd ?? ''),
        );
        if (dup) {
          // 자동 수집된 같은 배를 사장님이 직접 저장했다 = 이 배를 챙긴다 → 부킹함으로 표시하고 알림을 건다.
          if (dup.source === 'auto' && !dup.booked) {
            (async () => {
              for (const nid of dup.reminderIds ?? []) await cancelReminder(nid);
              const ids = await scheduleSailingReminders(dup);
              update('sailings', ref.current.sailings.map((x) => (x.id === dup.id ? { ...x, booked: true, reminderIds: ids } : x)));
            })().catch(() => {});
          }
          return dup;
        }
        const sailing: Sailing = { id: newId(), createdAt: new Date().toISOString(), source: 'manual', ...input };
        update('sailings', [...ref.current.sailings, sailing]);
        // 서류마감·반입마감·출항일 '하루 전 오전 9시'에 자동 알림 예약(지난 날짜는 건너뜀). 백그라운드로.
        (async () => {
          const ids = await scheduleSailingReminders(sailing);
          if (ids.length) update('sailings', ref.current.sailings.map((x) => (x.id === sailing.id ? { ...x, reminderIds: ids } : x)));
        })().catch(() => {});
        return sailing;
      },
      /**
       * 선사 사이트에서 자동 수집한 선편들을 Sailing에 공급한다(매일). sailingKey(선사+선박명+항차+출발항,
       * 선박명이 없으면 선사+항차+ETD)로 중복을 막아, 같은 선편이 날마다 쌓이거나 알림이 중복되지 않게 한다.
       * 항차 번호만으로는 같은 번호를 쓰는 다른 배끼리 서로 덮어써서 키에 선박명을 넣는다. ETD·마감이 바뀌면 갱신(알림 재예약),
       * 날짜가 그대로면 선박명·소요일 등만 조용히 갱신. 사진으로 직접 등록한(source='manual') 건은 덮지 않는다.
       * 자동 수집분은 사장님이 '부킹함'(booked)으로 표시한 배만 알림을 건다 — 수집된 모든 배에 '하루 전' 알림이
       * 울리던 문제. 예전 버전이 걸어 둔 알림은 이번 동기화 때 지운다.
       */
      async upsertAutoSailings(incoming: Omit<Sailing, 'id' | 'createdAt'>[]): Promise<{ added: number; updated: number; unchanged: number }> {
        const cur = [...ref.current.sailings];
        const batch = dedupeBatch(incoming);
        const matches = matchStoredSailings(cur, batch);
        let added = 0, updated = 0, unchanged = 0;
        for (let j = 0; j < batch.length; j++) {
          const raw = batch[j];
          const inc: Sailing = { id: newId(), createdAt: new Date().toISOString(), ...raw, source: 'auto' };
          const idx = matches[j];
          if (idx == null) {
            cur.push(inc);
            added++;
          } else {
            const ex = cur[idx];
            if (ex.source === 'manual') { unchanged++; continue; } // 수동 등록은 존중(덮지 않음)
            const datesChanged = (ex.etd ?? '') !== (inc.etd ?? '') || (ex.cyCutoff ?? '') !== (inc.cyCutoff ?? '') || (ex.docCutoff ?? '') !== (inc.docCutoff ?? '');
            if (datesChanged) {
              for (const nid of ex.reminderIds ?? []) await cancelReminder(nid);
              const merged: Sailing = { ...ex, ...raw, id: ex.id, createdAt: ex.createdAt, source: 'auto' };
              merged.reminderIds = ex.booked ? await scheduleSailingReminders(merged) : undefined;
              cur[idx] = merged;
              updated++;
            } else {
              let reminderIds = ex.reminderIds;
              if (!ex.booked && reminderIds?.length) {
                for (const nid of reminderIds) await cancelReminder(nid);
                reminderIds = undefined;
              }
              cur[idx] = { ...ex, ...raw, id: ex.id, createdAt: ex.createdAt, source: 'auto', reminderIds };
              unchanged++;
            }
          }
        }
        update('sailings', cur);
        return { added, updated, unchanged };
      },
      /** 자동 수집된 배를 '부킹함'으로 표시/해제한다. 표시하면 마감·출항 하루 전 알림을 걸고, 해제하면 지운다. */
      async setSailingBooked(id: string, booked: boolean) {
        const s = ref.current.sailings.find((x) => x.id === id);
        if (!s) return;
        for (const nid of s.reminderIds ?? []) await cancelReminder(nid);
        const ids = booked ? await scheduleSailingReminders(s) : [];
        update('sailings', ref.current.sailings.map((x) => (x.id === id ? { ...x, booked, reminderIds: ids.length ? ids : undefined } : x)));
      },
      async deleteSailing(id: string) {
        const s = ref.current.sailings.find((x) => x.id === id);
        for (const nid of s?.reminderIds ?? []) await cancelReminder(nid);
        update('sailings', ref.current.sailings.filter((x) => x.id !== id));
      },
      async clearSailings() {
        for (const s of ref.current.sailings) for (const nid of s.reminderIds ?? []) await cancelReminder(nid);
        update('sailings', []);
      },

      // ── 견적서·인보이스 보관함 ──
      /** id를 주면(매일 새로 만드는 파일) 같은 id의 옛 문서를 바꾼다 — 하나만 남고, 옛 링크도 최신을 연다. */
      addDocument(input: Omit<SavedDoc, 'id' | 'createdAt'> & { id?: string }): SavedDoc {
        const doc: SavedDoc = { ...input, id: input.id ?? newId(), createdAt: new Date().toISOString() };
        update('documents', [doc, ...ref.current.documents.filter((d) => d.id !== doc.id)].slice(0, 500));
        return doc;
      },
      deleteDocument(id: string) {
        update('documents', ref.current.documents.filter((d) => d.id !== id));
        bury('documents', [id]);
      },
      /** 최신 보관 문서 목록(도구에서 실시간으로 조회). */
      getDocuments: (): SavedDoc[] => ref.current.documents,

      // ── 즉석 견적용 표준 단가 ──
      setPricing: (p: PricingProfile) => update('pricing', { ...DEFAULT_PRICING, ...p, customerRates: Array.isArray(p.customerRates) ? p.customerRates : [] }),
      getPricing: (): PricingProfile => ref.current.pricing,

      // ── 사장님 말투·성격 프로필 ──
      setStyleProfile: (p: Partial<StyleProfile>) => update('styleProfile', { ...ref.current.styleProfile, ...p }),
      getStyleProfile: (): StyleProfile => ref.current.styleProfile,

      // ── 여행·생활 일지 ──
      addJournalEntry(input: { date?: string; title: string; place?: string; note?: string }): JournalEntry {
        const date = (input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date)) ? input.date : new Date().toISOString().slice(0, 10);
        const entry: JournalEntry = { id: newId(), date, title: input.title, place: input.place, note: input.note, createdAt: new Date().toISOString() };
        update('journal', [...ref.current.journal, entry]);
        return entry;
      },
      deleteJournalEntry: (id: string) => {
        update('journal', ref.current.journal.filter((j) => j.id !== id));
        bury('journal', [id]);
      },
      getJournal: (): JournalEntry[] => ref.current.journal,

      // ── 개인 지출 기록(영수증 등) ──
      addExpense(input: Omit<Expense, 'id' | 'createdAt'>): Expense {
        const exp: Expense = { id: newId(), createdAt: new Date().toISOString(), ...input, currency: input.currency || 'PHP' };
        update('expenses', [exp, ...ref.current.expenses].slice(0, 1000));
        return exp;
      },
      deleteExpense(id: string) {
        update('expenses', ref.current.expenses.filter((e) => e.id !== id));
        bury('expenses', [id]);
      },

      // ── 단톡방 평균 환율: 환율을 뽑을 방 목록(부분 일치) ──
      setFxRooms(rooms: string[]) {
        update('fxRooms', Array.from(new Set(rooms.map((r) => r.trim()).filter(Boolean))));
      },

      // ── 카톡 할 일 감지: 감지할 방 목록 + 등록 전 후보 ──
      setTodoRooms(rooms: string[]) {
        const clean = Array.from(new Set(rooms.map((r) => r.trim()).filter(Boolean)));
        update('todoRooms', clean);
        // A removed room's pending candidates are dropped too (spec: 방을 끄면 그 기록도 지움).
        // 통화 요약·회의 녹음에서 찾은 후보(source 'call'·'meeting')는 방과 상관없으니 남긴다.
        update('todoCandidates', ref.current.todoCandidates.filter((c) => !!c.source || clean.some((r) => c.room.includes(r) || r.includes(c.room))));
      },
      /** Adds detected to-dos awaiting approval, skipping ones already pending or clearly duplicated. */
      addTodoCandidates(list: Omit<TodoCandidate, 'id' | 'createdAt'>[]): number {
        const existing = ref.current.todoCandidates;
        const openTasks = ref.current.tasks.filter((t) => !t.done);
        const openFollowups = ref.current.followups.filter((f) => !f.done);
        const fresh: TodoCandidate[] = [];
        for (const c of list) {
          const key = `${c.who}|${c.title}`.toLowerCase();
          const dup =
            existing.some((e) => `${e.who}|${e.title}`.toLowerCase() === key) ||
            fresh.some((e) => `${e.who}|${e.title}`.toLowerCase() === key) ||
            openTasks.some((tsk) => tsk.title.toLowerCase().includes(c.title.toLowerCase().slice(0, 8))) ||
            openFollowups.some((f) => f.what.toLowerCase().includes(c.title.toLowerCase().slice(0, 8)));
          if (!dup && c.title.trim()) fresh.push({ id: newId(), createdAt: new Date().toISOString(), ...c });
        }
        if (fresh.length) update('todoCandidates', [...existing, ...fresh].slice(-30));
        return fresh.length;
      },
      dismissTodoCandidate(id: string) {
        update('todoCandidates', ref.current.todoCandidates.filter((c) => c.id !== id));
      },
      /** 백그라운드 점검이 넘겨준 할 일 후보(·기억·말투)를 지금 합친다. 앱이 열려 있을 때 들어온 것도. */
      async reloadTodoCandidates() {
        await jobs.current.mergeIncoming().catch(() => {});
      },
      /** Approves a candidate: a task when it has a time, else a 회신 대기 followup. Then removes it. patch.title = 사장님이 고친 제목. */
      async approveTodoCandidate(id: string, patch?: { title?: string }): Promise<void> {
        const found = ref.current.todoCandidates.find((x) => x.id === id);
        if (!found) return;
        const title = patch?.title?.trim();
        const c = title ? { ...found, title } : found;
        const from = [c.room, c.shipment].filter(Boolean).join(' · ');
        // 날짜를 못 읽으면(옛 후보·잘못된 값) 할 일 대신 회신 대기로 둔다.
        const due = c.dueAt ? Date.parse(c.dueAt) : NaN;
        if (Number.isFinite(due)) await a.addTask({ title: c.title, dueAt: new Date(due).toISOString(), notes: from || undefined });
        else a.addFollowup({ who: c.who || c.room, what: c.title, source: from || '카톡' });
        update('todoCandidates', ref.current.todoCandidates.filter((x) => x.id !== id));
      },
      /** 후보를 이미 해 둔 일로: 완료된 할 일 하나로 남기고(알림 없음 · '최근 완료한 일'에 보임) 후보에서 뺀다. */
      completeTodoCandidate(id: string, patch?: { title?: string }): Task | undefined {
        const c = ref.current.todoCandidates.find((x) => x.id === id);
        if (!c) return undefined;
        const title = patch?.title?.trim() || c.title;
        const from = [c.source === 'call' ? c.room : c.who || c.room, c.shipment].filter(Boolean).join(' · ');
        const now = new Date().toISOString();
        const due = c.dueAt ? Date.parse(c.dueAt) : NaN;
        const task: Task = {
          id: newId(),
          title,
          done: true,
          createdAt: now,
          updatedAt: now,
          ...(Number.isFinite(due) ? { dueAt: new Date(due).toISOString() } : {}),
          ...(from ? { notes: from } : {}),
        };
        update('tasks', [...ref.current.tasks, task]);
        update('todoCandidates', ref.current.todoCandidates.filter((x) => x.id !== id));
        return task;
      },

      addFollowup(input: {
        who: string;
        what: string;
        source?: string;
        direction?: Followup['direction'];
        dueAt?: string;
        dueNote?: string;
        via?: Followup['via'];
      }): Followup {
        // Skip an obvious duplicate (same person + same thing still open).
        const dup = ref.current.followups.find((f) => !f.done && f.who === input.who && f.what === input.what);
        if (dup) return dup;
        const followup: Followup = { id: newId(), done: false, createdAt: new Date().toISOString(), ...input };
        update('followups', [...ref.current.followups, followup]);
        // 기한이 있는 '해 줄 것'은 그 시각에 알림. 받을 것은 기한이 지나면 도로시가 재촉 초안과 함께 알린다(백그라운드).
        const due = followup.dueAt ? Date.parse(followup.dueAt) : NaN;
        if (followup.direction !== 'awaiting' && due > Date.now()) {
          (async () => {
            const nid = await scheduleReminder(`📮 ${followup.who} · ${followup.what}`, '회신할 시간이에요', new Date(due), { channel: 'todo' }).catch(() => undefined);
            if (!nid) return;
            const now = ref.current.followups.find((f) => f.id === followup.id);
            if (!now || now.done) await cancelReminder(nid);
            else update('followups', ref.current.followups.map((f) => (f.id === followup.id ? { ...f, notificationId: nid } : f)));
          })().catch(() => {});
        }
        return followup;
      },
      completeFollowup(id: string): boolean {
        const f0 = ref.current.followups.find((f) => f.id === id);
        if (f0?.notificationId) cancelReminder(f0.notificationId).catch(() => {});
        update('followups', ref.current.followups.map((f) => (f.id === id ? { ...f, done: true, notificationId: undefined, updatedAt: new Date().toISOString() } : f)));
        return !!f0;
      },
      deleteFollowup(id: string) {
        const f0 = ref.current.followups.find((f) => f.id === id);
        if (f0?.notificationId) cancelReminder(f0.notificationId).catch(() => {});
        update('followups', ref.current.followups.filter((f) => f.id !== id));
        bury('followups', [id]);
      },

      /** Merges an exported/handwritten JSON bundle; skips memories and tasks that already exist. */
      async importData(data: ImportBundle): Promise<{ memories: number; tasks: number }> {
        if (data.profile) {
          const cur = ref.current.profile;
          update('profile', {
            name: data.profile.name?.trim() || cur.name,
            about: [cur.about, data.profile.about?.trim()].filter(Boolean).join('\n\n'),
          });
        }
        const known = new Set(ref.current.memories.map((m) => m.content.trim()));
        const newMemories = (data.memories ?? [])
          .filter((m) => m.content?.trim() && !known.has(m.content.trim()))
          .map((m) => {
            const at = new Date().toISOString();
            return { id: newId(), category: m.category?.trim() || '기타', content: m.content.trim(), createdAt: at, source: { kind: 'import' as const, at } };
          });
        update('memories', [...ref.current.memories, ...newMemories]);

        const taskKey = (t: { title: string; dueAt?: string }) => `${t.title.trim()}|${t.dueAt ? new Date(t.dueAt).getTime() : ''}`;
        const knownTasks = new Set(ref.current.tasks.map(taskKey));
        let added = 0;
        for (const t of data.tasks ?? []) {
          if (!t.title?.trim() || knownTasks.has(taskKey(t))) continue;
          const dueAt = t.dueAt && !Number.isNaN(Date.parse(t.dueAt)) ? new Date(t.dueAt).toISOString() : undefined;
          await a.addTask({ title: t.title.trim(), dueAt, notes: t.notes });
          added++;
        }
        return { memories: newMemories.length, tasks: added };
      },

      /** 드라이브 백업(backup.ts의 Backup)으로 복구한다. 목록은 id로 합쳐 중복 없이 추가, 설정·프로필·방은 백업 값으로. */
      async applyBackup(b: {
        profile?: Profile;
        memories?: Memory[];
        tasks?: Task[];
        followups?: Followup[];
        routines?: Routine[];
        sailings?: Sailing[];
        expenses?: Expense[];
        todoRooms?: string[];
        fxRooms?: string[];
        settings?: Partial<Pick<AppState, 'model' | 'briefingHour' | 'planHour' | 'weeklyReportDay' | 'speechRate' | 'voiceId' | 'voiceOnOpen' | 'companyUrl' | 'autoUpgrade' | 'voiceHiAccuracy' | 'voiceAutoSend'>> & {
          serverBrain?: { url?: string; model?: string };
        };
        // ── 백업 v2 ──
        documents?: SavedDoc[];
        pricing?: Partial<PricingProfile>;
        journal?: JournalEntry[];
        styleProfile?: Partial<StyleProfile>;
        chat?: ChatTurn[];
        chatSummary?: string;
        chatSummaryUpto?: number;
        todoCandidates?: TodoCandidate[];
        /** '확인할 기억'(아직 승인 안 한 것). */
        memoryQueue?: Memory[];
        /** 팀별 대화방 등(백업 v2 + rooms). 예전 백업엔 없음 → 예전 대화는 chat 으로 main 에 들어간다. */
        rooms?: unknown;
      }): Promise<{ memories: number; tasks: number; followups: number; documents: number; journal: number; chat: number; memoryQueue: number }> {
        const mergeById = <T extends { id: string }>(cur: T[], incoming?: T[]) => {
          const have = new Set(cur.map((x) => x.id));
          const add = (Array.isArray(incoming) ? incoming : []).filter((x) => x && typeof x.id === 'string' && x.id && !have.has(x.id));
          return { merged: [...cur, ...add], added: add.length, fresh: add };
        };
        if (b.profile && (b.profile.name?.trim() || b.profile.about?.trim())) update('profile', { name: b.profile.name ?? '', about: b.profile.about ?? '' });
        const m = mergeById(ref.current.memories, b.memories); update('memories', m.merged);
        // 확인할 기억: 이미 기억이 됐거나 줄에 있는 id는 빼고, 줄 길이 한도(QUEUE_MAX)를 지킨다.
        const q = mergeMemoryQueue(ref.current.memoryQueue ?? [], b.memoryQueue, m.merged, QUEUE_MAX);
        if (q.added) update('memoryQueue', q.merged);
        const f = mergeById(ref.current.followups, b.followups); update('followups', f.merged);
        const ex = mergeById(ref.current.expenses, b.expenses); update('expenses', ex.merged);

        // 알림이 달린 것(할 일·반복 알림·선편 마감)은 옛 폰의 알림 번호가 이 폰에선 의미 없으니 새로 예약한다.
        const t = mergeById(ref.current.tasks, b.tasks);
        const tasksIn: Task[] = [];
        for (const task of t.fresh) {
          const next: Task = { ...task, notificationId: undefined };
          if (!task.done && task.dueAt && new Date(task.dueAt).getTime() > Date.now()) {
            next.notificationId = await scheduleReminder('⏰ ' + task.title, task.notes ?? '도로시가 알려드려요', new Date(task.dueAt), { taskId: task.id }).catch(() => undefined);
          }
          tasksIn.push(next);
        }
        update('tasks', [...ref.current.tasks.filter((x) => !tasksIn.some((y) => y.id === x.id)), ...tasksIn]);

        const r = mergeById(ref.current.routines, b.routines);
        const routinesIn: Routine[] = [];
        for (const routine of r.fresh) {
          const notificationId = await scheduleRepeatingReminder(
            '🔁 ' + routine.title,
            '도로시가 챙겨 드려요',
            routine.hour,
            routine.minute,
            routine.repeat === 'weekly' ? routine.weekday : undefined,
          ).catch(() => undefined);
          routinesIn.push({ ...routine, notificationId });
        }
        update('routines', [...ref.current.routines.filter((x) => !routinesIn.some((y) => y.id === x.id)), ...routinesIn]);

        const s = mergeById(ref.current.sailings, b.sailings);
        const sailingsIn: Sailing[] = [];
        for (const sailing of s.fresh) {
          const reminderIds = await scheduleSailingReminders(sailing).catch(() => [] as string[]);
          sailingsIn.push({ ...sailing, reminderIds });
        }
        update('sailings', [...ref.current.sailings.filter((x) => !sailingsIn.some((y) => y.id === x.id)), ...sailingsIn]);

        if (Array.isArray(b.todoRooms)) update('todoRooms', b.todoRooms);
        if (Array.isArray(b.fxRooms)) update('fxRooms', b.fxRooms);

        // ── v2: 견적·인보이스 보관함, 단가, 일지, 말투, 할 일 후보, 대화 ──
        const d = mergeById(ref.current.documents, b.documents);
        if (d.added) update('documents', [...d.merged].sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).slice(0, 500));
        const j = mergeById(ref.current.journal, b.journal);
        if (j.added) update('journal', j.merged);
        if (b.pricing && typeof b.pricing === 'object') update('pricing', { ...DEFAULT_PRICING, ...b.pricing });
        if (b.styleProfile && typeof b.styleProfile.guide === 'string' && b.styleProfile.guide.trim()) {
          const cur = ref.current.styleProfile;
          if (!cur.guide.trim() || String(b.styleProfile.learnedAt ?? '') > String(cur.learnedAt ?? '')) update('styleProfile', { ...DEFAULT_STYLE, ...cur, ...b.styleProfile });
        }
        const tc = mergeById(ref.current.todoCandidates, b.todoCandidates);
        if (tc.added) update('todoCandidates', tc.merged.slice(-30));
        let chatAdded = 0;
        if (Array.isArray(b.chat) && b.chat.length) {
          const good = b.chat.filter((x) => x && typeof x.id === 'string' && (x.role === 'user' || x.role === 'assistant') && typeof x.text === 'string');
          if (!ref.current.chat.length) {
            // 새 폰(대화 없음): 백업한 최근 대화와 그 요약을 그대로 되살린다.
            update('chat', good);
            chatAdded = good.length;
            if (typeof b.chatSummary === 'string' && b.chatSummary.trim() && !ref.current.chatSummary.trim()) {
              update('chatSummary', b.chatSummary);
              update('chatSummaryUpto', Math.min(Math.max(0, Math.trunc(Number(b.chatSummaryUpto) || 0)), good.length));
            }
          } else {
            // 이미 대화가 있으면 빠진 턴만 시간순으로 끼워 넣는다(요약은 지금 것 유지).
            const c = mergeById(ref.current.chat, good);
            chatAdded = c.added;
            if (c.added) {
              update('chat', [...c.merged].sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt))));
              update('chatSummaryUpto', 0); // 순서가 바뀌었으니 요약 범위를 처음부터 다시 잡는다(요약 내용은 유지)
            }
          }
          jobs.current.trimChat();
        }
        // 대화방: 빠진 말만 id로 합친다(방마다 날짜순). 읽어 둔 곁정보(안 읽은 표시)는 이 폰 것이 이긴다.
        if (b.rooms != null) {
          const incoming = sanitizeRooms(b.rooms);
          const merged = mergeRooms(incoming, ref.current.rooms);
          let roomAdded = 0;
          for (const [room, list] of Object.entries(merged.turns)) roomAdded += list.length - (ref.current.rooms.turns[room]?.length ?? 0);
          if (roomAdded > 0 || Object.keys(merged.info).length !== Object.keys(ref.current.rooms.info).length) update('rooms', merged);
          chatAdded += Math.max(0, roomAdded);
          jobs.current.trimRooms();
        }

        const st = b.settings ?? {};
        if (st.serverBrain && typeof st.serverBrain.url === 'string' && st.serverBrain.url.trim() && !ref.current.serverBrain.url.trim()) {
          // 서버 두뇌 주소·모델만(키는 백업에 없음 — 필요하면 다시 넣기).
          update('serverBrain', { url: st.serverBrain.url.trim(), model: String(st.serverBrain.model ?? '').trim(), key: '' });
        }
        if (st.model) {
          // '서버 두뇌'로 돼 있는데 이 폰에 서버 설정이 없으면, 대화가 안 되니 기본 두뇌로.
          update('model', st.model === 'server' && !ref.current.serverBrain.url.trim() ? 'haiku' : st.model);
        }
        if (st.briefingHour !== undefined) update('briefingHour', st.briefingHour);
        if (st.planHour !== undefined) update('planHour', st.planHour);
        if (st.weeklyReportDay !== undefined) update('weeklyReportDay', st.weeklyReportDay);
        if (typeof st.speechRate === 'number') update('speechRate', st.speechRate);
        if (typeof st.voiceId === 'string') update('voiceId', st.voiceId);
        if (st.voiceOnOpen) update('voiceOnOpen', st.voiceOnOpen);
        if (typeof st.companyUrl === 'string') update('companyUrl', st.companyUrl);
        if (typeof st.autoUpgrade === 'boolean') update('autoUpgrade', st.autoUpgrade);
        if (typeof st.voiceHiAccuracy === 'boolean') update('voiceHiAccuracy', st.voiceHiAccuracy);
        if (typeof st.voiceAutoSend === 'boolean') update('voiceAutoSend', st.voiceAutoSend);
        return { memories: m.added, tasks: t.added, followups: f.added, documents: d.added, journal: j.added, chat: chatAdded, memoryQueue: q.added };
      },

      /**
       * 대화에 말 하나를 붙인다. room 을 안 주면(예전 호출 모두) 도로시 대화(main). 팀 대화방 등은 room 으로(rooms.ts).
       * 모르는 방이면 말을 잃지 않게 main 으로 간다.
       */
      appendChat(turn: Omit<ChatTurn, 'id' | 'createdAt'>, room?: string) {
        let target = appendTarget(room);
        // 지운 새 대화로 늦게 온 답은 잃지 않게 main 으로.
        if (isTalkRoom(target) && !ref.current.rooms.info[target]) target = MAIN_ROOM;
        if (target !== MAIN_ROOM) {
          const next = addRoomTurn(ref.current.rooms, target, { ...turn, room: target, id: newId(), createdAt: new Date().toISOString() });
          update('rooms', withAutoTitle(next, target, turn));
          jobs.current.trimRooms();
          return;
        }
        update('chat', [...ref.current.chat, { ...turn, id: newId(), createdAt: new Date().toISOString() }]);
        // 너무 길어지면 오래된 대화는 보관함 파일로(앱 저장 칸이 커져 못 읽게 되는 것 방지).
        jobs.current.trimChat();
      },
      /** 그 대화방을 지금 봤다(안 읽은 수를 지운다). main 은 세지 않는다. */
      markRoomSeen: (room: string) => {
        if (!room || room === MAIN_ROOM) return;
        const next = markSeen(ref.current.rooms, room, new Date().toISOString());
        if (next !== ref.current.rooms) update('rooms', next);
      },
      /** [새 대화]: 빈 도로시 대화를 하나 만들고 그 id 를 돌려준다. 맥락은 그 대화의 말뿐(알림·자동 카드는 main 으로). */
      newTalk: (): string => {
        const id = newTalkId();
        update('rooms', createTalk(ref.current.rooms, id, new Date().toISOString()));
        return id;
      },
      /** 새 대화 제목 고치기(빈 제목 = 첫 말에서 자동). */
      renameTalk: (id: string, title: string) => {
        const next = renameTalk(ref.current.rooms, id, title);
        if (next !== ref.current.rooms) update('rooms', withAutoTitle(next, id, ref.current.rooms.turns[id]?.find((t) => t.role === 'user') ?? { role: 'assistant', text: '' }));
      },
      /** 새 대화 지우기(도로시 대화·팀 방은 못 지움). */
      deleteTalk: (id: string) => {
        const next = deleteTalk(ref.current.rooms, id);
        if (next !== ref.current.rooms) update('rooms', next);
      },
      /** 대화방 하나의 말을 비운다(main 은 clearChat). */
      clearRoom: (room: string) => {
        if (!room || room === MAIN_ROOM) return;
        const next = clearRoomTurns(ref.current.rooms, room);
        if (next !== ref.current.rooms) update('rooms', next);
      },
      /** 도로시 대화(main) + 모든 대화방의 말(날짜순은 아님). 지난 대화 찾기에 쓴다. */
      getAllTurns: (): ChatTurn[] => [...ref.current.chat, ...Object.values(ref.current.rooms?.turns ?? {}).flat()],
      /**
       * Stores the rolling conversation summary, which covers the turns up to and including `lastId`.
       * The summary is written while the chat may be trimmed (or cleared), so how many leading turns it
       * covers is worked out from where that turn is now. If it is gone (대화를 지움), the summary is stale
       * and is dropped.
       */
      setChatSummary: (summary: string, lastId: string, basedOn?: string) => {
        const at = ref.current.chat.findIndex((t) => t.id === lastId);
        if (at < 0) return;
        // 요약을 쓰는 사이 사장님이 기억 화면에서 요약을 고쳤으면 덮어쓰지 않는다(다음 접기 때 고친 것에 이어 붙음).
        if (basedOn !== undefined && (ref.current.chatSummary ?? '') !== basedOn) return;
        update('chatSummary', summary);
        update('chatSummaryUpto', at + 1);
      },
      /** 기억 화면에서 사장님이 대화 요약을 직접 고칠 때(접은 범위는 그대로). */
      setChatSummaryText: (text: string) => update('chatSummary', text.trim()),
      clearChat: () => {
        const ids = ref.current.chat.map((t) => t.id);
        update('chat', []);
        bury('chat', ids);
        update('chatSummary', '');
        update('chatSummaryUpto', 0);
      },
      /** ⏹ 멈춤으로 보낸 말을 되돌릴 때: 그 턴 하나만 대화에서 뺀다(아무 작업도 안 된 경우에만 호출). */
      removeChatTurn: (id: string) => {
        if (!ref.current.chat.some((t) => t.id === id)) {
          const next = removeRoomTurn(ref.current.rooms, id);
          if (next !== ref.current.rooms) update('rooms', next);
          return;
        }
        update('chat', ref.current.chat.filter((t) => t.id !== id));
        bury('chat', [id]);
      },
      /** 도로시가 먼저 써 둔 초안 카드를 보냈거나 취소했다고 적는다(다시 뜨지 않게). */
      setChatDraftStatus: (turnId: string, draftId: string, status: 'sent' | 'cancelled') => {
        // 대화방에 올라온 카드(어느 방이든 같은 모양)면 그 방에서 고친다.
        if (!ref.current.chat.some((t) => t.id === turnId)) {
          const next = patchRoomTurn(ref.current.rooms, turnId, (t) => (Array.isArray(t.drafts) ? { ...t, drafts: t.drafts.map((d) => (d.id === draftId ? { ...d, status } : d)), updatedAt: new Date().toISOString() } : t));
          if (next !== ref.current.rooms) update('rooms', next);
          return;
        }
        update(
          'chat',
          ref.current.chat.map((t) =>
            t.id === turnId && Array.isArray(t.drafts) ? { ...t, drafts: t.drafts.map((d) => (d.id === draftId ? { ...d, status } : d)), updatedAt: new Date().toISOString() } : t,
          ),
        );
      },
      /** 송장방 카드(2026-12-15): 후보를 누르면 초안 글을 그 고객 답으로 바꾼다(보내기는 여전히 사장님이). */
      setChatDraftText: (turnId: string, draftId: string, text: string) => {
        update(
          'chat',
          ref.current.chat.map((t) =>
            t.id === turnId && Array.isArray(t.drafts) ? { ...t, drafts: t.drafts.map((d) => (d.id === draftId && d.kind === 'kakao' && !d.status ? { ...d, text } : d)), updatedAt: new Date().toISOString() } : t,
          ),
        );
      },
      /** 메일 카드(#230)의 보내는 중·실패 이유·보낸 결과를 초안에 적는다. status 가 오면 같이 적는다(보냄). 보냈으면 실제로 나간 제목·내용도. */
      setChatDraftMail: (turnId: string, draftId: string, patch: { status?: 'sent'; mail: MailCardState; subject?: string; body?: string }) => {
        const fix = (t: ChatTurn): ChatTurn =>
          Array.isArray(t.drafts)
            ? { ...t, drafts: t.drafts.map((d) => (d.id === draftId && d.kind === 'gmail' ? { ...d, ...(patch.status ? { status: patch.status } : {}), ...(patch.subject != null ? { subject: patch.subject } : {}), ...(patch.body != null ? { body: patch.body } : {}), mail: patch.mail } : d)), updatedAt: new Date().toISOString() }
            : t;
        if (!ref.current.chat.some((t) => t.id === turnId)) {
          const next = patchRoomTurn(ref.current.rooms, turnId, fix);
          if (next !== ref.current.rooms) update('rooms', next);
          return;
        }
        update(
          'chat',
          ref.current.chat.map((t) => (t.id === turnId ? fix(t) : t)),
        );
      },

      /**
       * 폰·컴퓨터 동기화: 서버에서 받은 묶음을 지금 데이터에 합쳐 넣는다(바뀐 칸만 저장). take = 원격이 이긴 설정.
       * 기다림(await) 없이 한 번에 합쳐 넣으므로, 그 사이 대화가 늘어도 덮어쓰지 않는다. 알림 예약·취소는 그 뒤에 따로.
       * 무언가 바뀌었으면 true.
       */
      applySync(remote: SyncBlob | null, take: Partial<SyncSettings>): boolean {
        const cur = ref.current;
        const merged = mergeData(
          { chat: cur.chat, memories: cur.memories, tasks: cur.tasks, followups: cur.followups, documents: cur.documents, journal: cur.journal, expenses: cur.expenses, tombstones: cur.tombstones ?? emptyTombstones() },
          remote,
          new Date().toISOString(),
        );
        const oldTasks = new Map(cur.tasks.map((x) => [x.id, x]));
        const oldFollowups = new Map(cur.followups.map((x) => [x.id, x]));
        let changed = false;
        applyingSync = true;
        try {
          const keys = ['memories', 'tasks', 'followups', 'documents', 'journal', 'expenses', 'tombstones'] as const;
          for (const k of keys) {
            if (!sameJson(cur[k], merged[k])) {
              update(k, merged[k] as never);
              changed = true;
            }
          }
          if (!sameJson(cur.chat, merged.chat)) {
            const upto = remapSummaryUpto(cur.chat, cur.chatSummaryUpto ?? 0, merged.chat);
            update('chat', merged.chat);
            if (upto !== cur.chatSummaryUpto) update('chatSummaryUpto', upto);
            changed = true;
          }
          if (take.profile) update('profile', { name: take.profile.name ?? '', about: take.profile.about ?? '' });
          if (typeof take.workspaceId === 'string') update('workspaceId', take.workspaceId.trim());
          if (typeof take.autoUpgrade === 'boolean') update('autoUpgrade', take.autoUpgrade);
          if (take.pricing) update('pricing', { ...DEFAULT_PRICING, ...take.pricing, customerRates: Array.isArray(take.pricing.customerRates) ? take.pricing.customerRates : [] });
          if (take.fxRooms) update('fxRooms', take.fxRooms);
          if (take.todoRooms) update('todoRooms', take.todoRooms);
          if (take.styleProfile) update('styleProfile', { ...DEFAULT_STYLE, ...take.styleProfile });
          if (take.serverBrain) update('serverBrain', { url: take.serverBrain.url ?? '', model: take.serverBrain.model ?? '', key: cur.serverBrain.key });
          if (take.briefingHour !== undefined) {
            update('briefingHour', take.briefingHour);
            // 폰이면 아침 브리핑 알림도 새 시각으로(컴퓨터 웹에선 알림이 없어 건너뜀).
            if (Platform.OS !== 'web') (take.briefingHour === null ? cancelDailyBriefing() : scheduleDailyBriefing(take.briefingHour).then(() => {})).catch(() => {});
          }
          if (Object.keys(take).length) changed = true;
        } finally {
          applyingSync = false;
        }
        if (changed) jobs.current.trimChat();

        // 알림 맞추기: 다른 기기에서 지웠거나 끝낸 할 일은 이 기기 알림을 끄고, 새로 왔거나 시간이 바뀐 할 일은 다시 건다.
        (async () => {
          const now = Date.now();
          const alive = new Map(merged.tasks.map((x) => [x.id, x]));
          for (const [id, old] of oldTasks) if (!alive.has(id) && old.notificationId) await cancelReminder(old.notificationId).catch(() => {});
          for (const task of merged.tasks) {
            const old = oldTasks.get(task.id);
            const due = task.dueAt ? new Date(task.dueAt).getTime() : NaN;
            const want = !task.done && Number.isFinite(due) && due > now;
            const moved = !!old && (old.dueAt ?? '') !== (task.dueAt ?? '');
            if (old?.notificationId && (!want || moved)) {
              await cancelReminder(old.notificationId).catch(() => {});
              patchNotification(task.id, undefined);
            }
            if (want && (!old || moved || (old.done && !task.done))) {
              const nid = await scheduleReminder('⏰ ' + task.title, task.notes ?? '도로시가 알려드려요', new Date(due), { taskId: task.id }).catch(() => undefined);
              if (nid) patchNotification(task.id, nid);
            }
          }
          const fAlive = new Map(merged.followups.map((x) => [x.id, x]));
          for (const [id, old] of oldFollowups) {
            const f = fAlive.get(id);
            if (old.notificationId && (!f || f.done)) await cancelReminder(old.notificationId).catch(() => {});
          }
        })().catch((e) => logError('sync.reminders', e));
        return changed;
      },
    };
    return a;
  }, [update]);

  return {
    state,
    loaded,
    actions,
    getState: () => ref.current,
    /** 읽지 못해 저장을 보류 중인 칸들(메모리엔 빈 기본값뿐이라, 이대로 백업하면 빈 목록이 올라간다). */
    heldKeys: (): StateKey[] => [...held.current],
  };
}

export type Store = ReturnType<typeof useStoreValue>;
export type StoreActions = Store['actions'];

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useStoreValue();
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

/** 가게 밖(따로 그리는 화면)에서도 깨지지 않게: 없으면 null. */
export function useStoreOptional(): Store | null {
  return useContext(StoreContext);
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}
