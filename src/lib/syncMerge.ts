/**
 * 폰 ↔ 컴퓨터 동기화의 순수 계산(React Native 없이 돈다 → tests/sync.test.ts에서 바로 시험).
 *
 * - 목록(대화·기억·할 일·회신 대기·문서·일지·지출)은 id로 합친다. 같은 id면 더 최근에 바뀐 쪽(updatedAt, 없으면 createdAt).
 *   시각이 같으면 이 기기 것을 둔다.
 * - 지운 것은 '묘비'({id, at})로 남겨, 다른 기기에서도 지워지게 한다. 묘비보다 나중에 되살린(고친) 항목은 살아남는다.
 *   60일 지난 묘비는 버린다.
 * - 설정은 칸마다 마지막으로 바꾼 시각(settingsAt)을 비교해 최근 것이 이긴다.
 * - 비밀(API 키·회사 토큰·서버 두뇌 키)은 계속 동기화되는 묶음에 절대 넣지 않는다. 처음 연결(페어링)할 때만,
 *   코드로 암호화한 한 번짜리 묶음(PairSettings)으로 옮긴다.
 */
import type { ChatTurn, Expense, Followup, JournalEntry, Memory, PricingProfile, Profile, SavedDoc, StyleProfile, Task } from './types';

export const SYNC_VERSION = 1;
/** 동기화 묶음에 넣을 최근 대화 수(앱 화면에 남기는 최근 대화 수와 같음). */
export const CHAT_SYNC = 300;
export const DOCS_MAX = 500;
export const EXPENSES_MAX = 1000;
/** 묘비를 남겨 두는 기간. */
export const TOMB_DAYS = 60;

export const COLLECTIONS = ['chat', 'memories', 'tasks', 'followups', 'documents', 'journal', 'expenses'] as const;
export type CollectionName = (typeof COLLECTIONS)[number];

export type Tomb = { id: string; at: string };
export type Tombstones = Record<CollectionName, Tomb[]>;

export const emptyTombstones = (): Tombstones => ({ chat: [], memories: [], tasks: [], followups: [], documents: [], journal: [], expenses: [] });

/** 동기화되는 데이터 목록들 + 묘비. */
export type SyncData = {
  chat: ChatTurn[];
  memories: Memory[];
  tasks: Task[];
  followups: Followup[];
  documents: SavedDoc[];
  journal: JournalEntry[];
  expenses: Expense[];
  tombstones: Tombstones;
};

/** 계속 동기화되는 설정(비밀 없음). */
export type SyncSettings = {
  profile: Profile;
  workspaceId: string;
  autoUpgrade: boolean;
  pricing: PricingProfile;
  fxRooms: string[];
  todoRooms: string[];
  styleProfile: StyleProfile;
  /** 서버 두뇌 주소·모델만(키는 비밀이라 안 넣음). */
  serverBrain: { url: string; model: string };
  briefingHour: number | null;
};
export const SETTING_KEYS = ['profile', 'workspaceId', 'autoUpgrade', 'pricing', 'fxRooms', 'todoRooms', 'styleProfile', 'serverBrain', 'briefingHour'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];
export type SettingsAt = Partial<Record<SettingKey, string>>;

/** 서버에 올라가는 동기화 묶음. */
export type SyncBlob = SyncData & {
  v: number;
  /** 올린 시각(ISO). */
  at: string;
  settings: Partial<SyncSettings>;
  settingsAt: SettingsAt;
};

// ───────────── 작은 도구 ─────────────

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 항목이 마지막으로 바뀐 시각(updatedAt, 없으면 createdAt). */
export function stampOf(x: { createdAt?: unknown; updatedAt?: unknown }): string {
  const u = str(x.updatedAt);
  const c = str(x.createdAt);
  return u > c ? u : c;
}

const msOf = (iso: string): number => {
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
};

/** 문자열의 짧은 지문(cyrb53). 같은 내용을 두 번 올리지 않으려고 쓴다(보안용 아님). */
export function hashString(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

const json = (v: unknown): string => JSON.stringify(v ?? null);

// ───────────── 묘비 ─────────────

/** 두 묘비 목록을 합친다(같은 id는 더 늦은 시각). now 기준 TOMB_DAYS보다 오래된 것은 버린다. */
export function mergeTombs(a: Tomb[] | undefined, b: Tomb[] | undefined, nowMs: number): Tomb[] {
  const cutoff = nowMs - TOMB_DAYS * 24 * 60 * 60_000;
  const by = new Map<string, string>();
  for (const t of [...(a ?? []), ...(b ?? [])]) {
    if (!t || typeof t.id !== 'string' || !t.id) continue;
    const at = str(t.at);
    if (msOf(at) < cutoff) continue;
    const prev = by.get(t.id);
    if (prev === undefined || at > prev) by.set(t.id, at);
  }
  return [...by].map(([id, at]) => ({ id, at })).sort((x, y) => x.at.localeCompare(y.at) || x.id.localeCompare(y.id));
}

/** 지운 id들을 묘비에 더한다(같은 id면 시각만 새로). */
export function addTombs(list: Tomb[] | undefined, ids: string[], at: string, nowMs: number): Tomb[] {
  return mergeTombs(list, ids.filter(Boolean).map((id) => ({ id, at })), nowMs);
}

// ───────────── 목록 합치기 ─────────────

type Item = { id: string; createdAt?: string; updatedAt?: string };

/**
 * 두 목록을 id로 합친다. 같은 id면 더 최근 것(시각이 같으면 이 기기 것). pick(로컬, 원격)으로 이긴 원격 항목에
 * 이 기기 전용 값(알림 번호 등)을 되붙일 수 있다. 묘비보다 늦지 않은 항목은 지운다.
 * 순서: 이 기기 순서 그대로, 새로 온 것은 뒤에(order가 'asc'·'desc'면 createdAt 순으로 다시 정렬).
 */
export function mergeList<T extends Item>(
  local: T[],
  remote: T[] | undefined,
  tombs: Tomb[],
  opts: { order?: 'local' | 'asc' | 'desc'; pick?: (local: T, remote: T) => T } = {},
): T[] {
  const dead = new Map(tombs.map((t) => [t.id, t.at]));
  const rem = new Map<string, T>();
  for (const r of remote ?? []) if (r && typeof r.id === 'string' && r.id) rem.set(r.id, r);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const l of local) {
    if (!l || typeof l.id !== 'string' || seen.has(l.id)) continue;
    seen.add(l.id);
    const r = rem.get(l.id);
    let win = l;
    if (r && stampOf(r) > stampOf(l)) win = opts.pick ? opts.pick(l, r) : r;
    out.push(win);
  }
  for (const [id, r] of rem) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(r);
  }
  const alive = out.filter((x) => {
    const at = dead.get(x.id);
    return at === undefined || stampOf(x) > at;
  });
  if (opts.order === 'asc' || opts.order === 'desc') {
    const dir = opts.order === 'asc' ? 1 : -1;
    alive.sort((x, y) => dir * (str(x.createdAt).localeCompare(str(y.createdAt)) || x.id.localeCompare(y.id)));
  }
  return alive;
}

/** 대화는 시간순(createdAt, 같으면 id). */
export function sortChat(chat: ChatTurn[]): ChatTurn[] {
  return [...chat].sort((a, b) => str(a.createdAt).localeCompare(str(b.createdAt)) || a.id.localeCompare(b.id));
}

const draftRank = (s: unknown): number => (s === 'sent' ? 2 : s === 'cancelled' ? 1 : 0);

/**
 * 초안 카드의 '보냄·취소' 표시는 되돌아가지 않는다(#230). 대화는 말(턴) 통째로 최근 쪽이 이기는데, 한 말에 카드가 둘이면
 * 한 기기에서 보낸 표시가 다른 기기의 더 늦은 변경(다른 카드 취소)에 덮여 지워질 수 있다 — 그러면 보낸 메일 카드가
 * 안 보낸 카드로 되살아나 한 번 더 나간다. 그래서 이긴 쪽 말에, 진 쪽(이 기기·원격)의 더 앞선 표시를 카드마다 되붙인다:
 * 보냄 > 취소 > 없음. (표시가 없는 카드끼리는 예전처럼 최근 쪽 말 그대로다.)
 * 바뀐 게 없으면 받은 말을 그대로 돌려준다.
 */
export function keepDraftMarks(merged: ChatTurn[], ...sides: (ChatTurn[] | undefined)[]): ChatTurn[] {
  type D = NonNullable<ChatTurn['drafts']>[number];
  const maps = sides.map((side) => new Map((side ?? []).filter((t) => t && Array.isArray(t.drafts)).map((t) => [t.id, t] as const)));
  return merged.map((turn) => {
    if (!turn || !Array.isArray(turn.drafts)) return turn;
    let changed = false;
    const drafts = turn.drafts.map((d) => {
      let out: D = d;
      for (const m of maps) {
        const other = m.get(turn.id);
        if (!out || !other || other === turn) continue;
        const o = other.drafts?.find((x) => x && x.id === out.id) as D | undefined;
        if (!o || o.kind !== out.kind) continue;
        if (draftRank(o.status) > draftRank(out.status)) {
          // 보낸(닫은) 쪽의 카드를 통째로: 표시와 함께 보낸 결과(도장)·실제로 나간 제목·내용이 따라온다.
          out = o;
          changed = true;
        }
      }
      return out;
    });
    return changed ? { ...turn, drafts } : turn;
  });
}

/** 알림 번호처럼 이 기기에서만 뜻이 있는 값은 이 기기 것을 지킨다. */
const keepNotification = <T extends { notificationId?: string }>(l: T, r: T): T => ({ ...r, notificationId: l.notificationId });

/**
 * 이 기기 데이터에 원격 묶음을 합친다(순수 함수). 원격이 없으면 묘비 정리만 한다.
 * 대화: 이 기기에 이미 CHAT_SYNC개 이상 있으면, 이 기기의 가장 오래된 대화보다 옛날 것은 다시 들이지 않는다
 * (오래된 대화는 보관함으로 옮겨 둔 것이라, 다시 들이면 대화가 계속 불어난다).
 */
export function mergeData(local: SyncData, remote: Partial<SyncData> | null, nowIso: string): SyncData {
  const nowMs = msOf(nowIso) || Date.now();
  const lt = local.tombstones ?? emptyTombstones();
  const rt = remote?.tombstones ?? emptyTombstones();
  const tombs = emptyTombstones();
  for (const c of COLLECTIONS) tombs[c] = mergeTombs(lt[c], rt[c], nowMs);

  let remoteChat = remote?.chat ?? [];
  if (local.chat.length >= CHAT_SYNC) {
    const oldest = sortChat(local.chat)[0]?.createdAt ?? '';
    const have = new Set(local.chat.map((t) => t.id));
    remoteChat = remoteChat.filter((t) => have.has(t.id) || str(t.createdAt) >= oldest);
  }
  const chat = sortChat(keepDraftMarks(mergeList(local.chat, remoteChat, tombs.chat), local.chat, remoteChat));
  const memories = mergeList(local.memories, remote?.memories, tombs.memories);
  const tasks = mergeList(local.tasks, remote?.tasks, tombs.tasks, { pick: keepNotification });
  const followups = mergeList(local.followups, remote?.followups, tombs.followups, { pick: keepNotification });
  const documents = mergeList(local.documents, remote?.documents, tombs.documents, { order: 'desc' }).slice(0, DOCS_MAX);
  const journal = mergeList(local.journal, remote?.journal, tombs.journal);
  const expenses = mergeList(local.expenses, remote?.expenses, tombs.expenses, { order: 'desc' }).slice(0, EXPENSES_MAX);

  // 살아남은(되살린) 항목의 묘비는 더 들고 다닐 필요가 없다.
  const lists: Record<CollectionName, Item[]> = { chat, memories, tasks, followups, documents, journal, expenses };
  for (const c of COLLECTIONS) {
    const alive = new Set(lists[c].map((x) => x.id));
    tombs[c] = tombs[c].filter((t) => !alive.has(t.id));
  }
  return { chat, memories, tasks, followups, documents, journal, expenses, tombstones: tombs };
}

/** 같은 내용인지(순서 포함). 바뀐 칸만 저장하려고 쓴다. */
export function sameJson(a: unknown, b: unknown): boolean {
  return json(a) === json(b);
}

/**
 * 대화가 바뀐 뒤 '요약이 덮는 앞쪽 턴 수'를 다시 맞춘다: 예전에 요약된 마지막 턴(살아남은 것 중)의 새 위치 + 1.
 * 그 사이에 끼어든 옛 대화는 요약에 없지만, 이미 지난 이야기라 다시 요약하지 않는다.
 */
export function remapSummaryUpto(oldChat: ChatTurn[], upto: number, newChat: ChatTurn[]): number {
  const n = Math.max(0, Math.min(Math.trunc(upto) || 0, oldChat.length));
  if (!n) return 0;
  const pos = new Map(newChat.map((t, i) => [t.id, i]));
  for (let i = n - 1; i >= 0; i--) {
    const p = pos.get(oldChat[i].id);
    if (p !== undefined) return p + 1;
  }
  return 0;
}

// ───────────── 설정 ─────────────

/** 설정 칸별 '마지막으로 맞춘 값'(이 기기 기준) — 이걸로 이 기기에서 바꿨는지 안다. */
export type SettingsBase = { values: Partial<Record<SettingKey, string>>; at: SettingsAt };

/**
 * 설정을 합친다. 이 기기에서 base 이후 바뀐 칸은 now에 바뀐 것으로 본다. 원격 시각이 더 늦으면 원격 값이 이긴다.
 * 시각이 같으면(둘 다 기록 없음 등) 원격 값이 기본값이 아닐 때만 원격, 아니면 이 기기 값.
 * 돌려주는 take = 이 기기에 새로 넣을 원격 값들(이 기기 값과 다른 것만).
 */
export function mergeSettings(
  local: SyncSettings,
  base: SettingsBase | null,
  remote: { settings?: Partial<SyncSettings>; settingsAt?: SettingsAt } | null,
  nowIso: string,
  defaults: SyncSettings,
): { values: SyncSettings; at: SettingsAt; take: Partial<SyncSettings> } {
  const values = { ...local } as Record<SettingKey, unknown>;
  const at: SettingsAt = {};
  const take: Record<string, unknown> = {};
  for (const k of SETTING_KEYS) {
    const lj = json(local[k]);
    const baseJ = base?.values[k];
    const localAt = baseJ !== undefined && baseJ !== lj ? nowIso : (base?.at[k] ?? '');
    const has = !!remote?.settings && Object.prototype.hasOwnProperty.call(remote.settings, k) && remote.settings[k] !== undefined;
    const rv = has ? (remote!.settings as Record<string, unknown>)[k] : undefined;
    const rAt = str(remote?.settingsAt?.[k]);
    let useRemote = false;
    if (has) {
      if (rAt > localAt) useRemote = true;
      else if (rAt === localAt && json(rv) !== json(defaults[k])) useRemote = true;
    }
    if (useRemote) {
      values[k] = rv;
      at[k] = rAt;
      if (json(rv) !== lj) take[k] = rv;
    } else {
      at[k] = localAt;
    }
  }
  return { values: values as SyncSettings, at, take: take as Partial<SyncSettings> };
}

/** 지금 설정을 base로 적는다(다음 동기화 때 이 기기에서 바뀐 칸을 알아내려고). */
export function settingsBaseOf(values: SyncSettings, at: SettingsAt): SettingsBase {
  const v: Partial<Record<SettingKey, string>> = {};
  for (const k of SETTING_KEYS) v[k] = json(values[k]);
  return { values: v, at: { ...at } };
}

/** 앱 상태에서 동기화할 설정만 꺼낸다(서버 두뇌는 키를 뺀다). */
export function syncSettingsOf(s: {
  profile: Profile;
  workspaceId: string;
  autoUpgrade: boolean;
  pricing: PricingProfile;
  fxRooms: string[];
  todoRooms: string[];
  styleProfile: StyleProfile;
  serverBrain: { url: string; model: string; key?: string };
  briefingHour: number | null;
}): SyncSettings {
  return {
    profile: { name: s.profile?.name ?? '', about: s.profile?.about ?? '' },
    workspaceId: s.workspaceId ?? '',
    autoUpgrade: !!s.autoUpgrade,
    pricing: s.pricing,
    fxRooms: [...(s.fxRooms ?? [])],
    todoRooms: [...(s.todoRooms ?? [])],
    styleProfile: s.styleProfile,
    serverBrain: { url: s.serverBrain?.url ?? '', model: s.serverBrain?.model ?? '' },
    briefingHour: typeof s.briefingHour === 'number' ? s.briefingHour : null,
  };
}

// ───────────── 묶음 만들기·읽기 ─────────────

const stripNotification = <T extends { notificationId?: string }>(x: T): T => {
  if (x.notificationId === undefined) return x;
  const { notificationId: _drop, ...rest } = x;
  return rest as T;
};

/** 서버에 올릴 묶음을 만든다. 알림 번호(이 기기 전용)는 빼고, 대화는 최근 CHAT_SYNC개만. */
export function buildBlob(data: SyncData, settings: SyncSettings, settingsAt: SettingsAt, nowIso: string): SyncBlob {
  return {
    v: SYNC_VERSION,
    at: nowIso,
    chat: sortChat(data.chat).slice(-CHAT_SYNC),
    memories: data.memories,
    tasks: data.tasks.map(stripNotification),
    followups: data.followups.map(stripNotification),
    documents: data.documents,
    journal: data.journal,
    expenses: data.expenses,
    tombstones: data.tombstones,
    settings,
    settingsAt,
  };
}

/** 같은 내용인지 비교할 지문(올린 시각 at은 빼고). */
export function blobHash(b: SyncBlob | null | undefined): string {
  if (!b) return '';
  const { at: _at, ...rest } = b;
  return hashString(json(rest));
}

const idList = <T>(v: unknown, ok: (x: Record<string, unknown>) => boolean = () => true): T[] =>
  Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object' && typeof (x as Item).id === 'string' && (x as Item).id && ok(x as Record<string, unknown>)) as T[]) : [];

/** 서버에서 받은 묶음을 확인한다(모양이 이상한 항목은 뺀다). 묶음이 아니면 null. */
export function cleanBlob(raw: unknown): SyncBlob | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const tr = (r.tombstones && typeof r.tombstones === 'object' ? r.tombstones : {}) as Record<string, unknown>;
  const tombstones = emptyTombstones();
  for (const c of COLLECTIONS) tombstones[c] = idList<Tomb>(tr[c], (x) => typeof x.at === 'string');
  const settings = (r.settings && typeof r.settings === 'object' && !Array.isArray(r.settings) ? r.settings : {}) as Partial<SyncSettings>;
  const sat = (r.settingsAt && typeof r.settingsAt === 'object' ? r.settingsAt : {}) as Record<string, unknown>;
  const settingsAt: SettingsAt = {};
  for (const k of SETTING_KEYS) if (typeof sat[k] === 'string') settingsAt[k] = sat[k] as string;
  const cleanSettings: Partial<SyncSettings> = {};
  const s = settings as Record<string, unknown>;
  const isObj = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isStrList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (isObj(s.profile)) cleanSettings.profile = { name: str((s.profile as Profile).name), about: str((s.profile as Profile).about) };
  if (typeof s.workspaceId === 'string') cleanSettings.workspaceId = s.workspaceId;
  if (typeof s.autoUpgrade === 'boolean') cleanSettings.autoUpgrade = s.autoUpgrade;
  if (isObj(s.pricing)) cleanSettings.pricing = s.pricing as PricingProfile;
  if (isStrList(s.fxRooms)) cleanSettings.fxRooms = s.fxRooms as string[];
  if (isStrList(s.todoRooms)) cleanSettings.todoRooms = s.todoRooms as string[];
  if (isObj(s.styleProfile) && typeof (s.styleProfile as StyleProfile).guide === 'string') cleanSettings.styleProfile = s.styleProfile as StyleProfile;
  if (isObj(s.serverBrain)) cleanSettings.serverBrain = { url: str((s.serverBrain as { url?: unknown }).url), model: str((s.serverBrain as { model?: unknown }).model) };
  if (s.briefingHour === null || (typeof s.briefingHour === 'number' && s.briefingHour >= 0 && s.briefingHour < 24)) cleanSettings.briefingHour = s.briefingHour as number | null;
  return {
    v: Number(r.v) || SYNC_VERSION,
    at: str(r.at),
    chat: idList<ChatTurn>(r.chat, (x) => (x.role === 'user' || x.role === 'assistant') && typeof x.text === 'string'),
    memories: idList<Memory>(r.memories, (x) => typeof x.content === 'string'),
    tasks: idList<Task>(r.tasks, (x) => typeof x.title === 'string').map(stripNotification),
    followups: idList<Followup>(r.followups, (x) => typeof x.who === 'string' && typeof x.what === 'string').map(stripNotification),
    documents: idList<SavedDoc>(r.documents, (x) => typeof x.title === 'string'),
    journal: idList<JournalEntry>(r.journal, (x) => typeof x.title === 'string'),
    expenses: idList<Expense>(r.expenses, (x) => typeof x.amount === 'number'),
    tombstones,
    settings: cleanSettings,
    settingsAt,
  };
}

// ───────────── 처음 연결(페어링)할 때 옮기는 설정 ─────────────

/** 폰 → 컴퓨터로 한 번 옮기는 설정(비밀 포함 — 코드로 암호화해서만 보낸다). */
export type PairSettings = {
  companyUrl: string;
  companyToken: string;
  apiKey: string;
  workspaceId: string;
  model: string;
  profile: Profile;
  autoUpgrade: boolean;
  /** 받은 묶음에 없으면 비어 있음(그 칸은 건드리지 않음). */
  pricing?: PricingProfile;
  fxRooms: string[];
  todoRooms: string[];
  styleProfile?: StyleProfile;
  serverBrain: { url: string; model: string; key: string };
  briefingHour: number | null;
  /** 업무 패턴의 '내 이름'. */
  companyOwner: string;
};

export function pairSettingsOf(s: SyncSettings & { companyUrl: string; companyToken: string; apiKey: string; model: string; serverBrain: { url: string; model: string; key?: string } }, companyOwner: string): PairSettings {
  const base = syncSettingsOf(s);
  return {
    ...base,
    companyUrl: s.companyUrl,
    companyToken: s.companyToken,
    apiKey: s.apiKey,
    model: s.model,
    serverBrain: { url: base.serverBrain.url, model: base.serverBrain.model, key: s.serverBrain?.key ?? '' },
    companyOwner: companyOwner ?? '',
  };
}

/** 받은 페어링 설정을 확인한다. 회사 주소·토큰이 없으면 null(쓸 수 없는 묶음). */
export function cleanPairSettings(raw: unknown): PairSettings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!str(r.companyUrl).trim() || !str(r.companyToken).trim()) return null;
  const common = cleanBlob({ settings: r })?.settings ?? {};
  const sb = (r.serverBrain && typeof r.serverBrain === 'object' ? r.serverBrain : {}) as Record<string, unknown>;
  return {
    companyUrl: str(r.companyUrl).trim(),
    companyToken: str(r.companyToken).trim(),
    apiKey: str(r.apiKey).trim(),
    workspaceId: common.workspaceId ?? '',
    model: str(r.model),
    profile: common.profile ?? { name: '', about: '' },
    autoUpgrade: common.autoUpgrade ?? true,
    pricing: common.pricing,
    fxRooms: common.fxRooms ?? [],
    todoRooms: common.todoRooms ?? [],
    styleProfile: common.styleProfile,
    serverBrain: { url: str(sb.url), model: str(sb.model), key: str(sb.key) },
    briefingHour: common.briefingHour ?? null,
    companyOwner: str(r.companyOwner),
  };
}
