// 회사 서버 기록장(영구 보관·검색). 사장님 요청: "로그는 전부 다 저장을 해두고, 필요하면 내가 언제든지 검색해서 확인할 수 있게 해줘."
//
// 앱에서 일어난 일(오류·자동 작업 결과·사무실 PC 카톡 넣기·회사 자료 적용/되돌리기·백그라운드 실행 요약)을 한 줄씩
// 이 폰의 대기 줄(AsyncStorage, 최대 5000줄)에 넣고, 회사가 연결돼 있으면 묶어서(한 번에 200줄) 회사 서버
// backend/api/dorothy_log.php?action=append 로 보낸다. 서버는 dorothy_logs 표에 지우지 않고 계속 쌓고,
// 도로시(log_search 도구)와 '기록 검색' 화면이 ?action=search 로 찾아본다.
//
// 지키는 것:
//   - 절대 throw 하지 않는다(어디서 불러도 앱이 죽지 않게). 기다릴 필요도 없다.
//   - 인터넷이 없거나 서버가 안 받으면 대기 줄에 남겨 두고 다음 보내기(앱을 열 때·백그라운드 끝) 때 다시 보낸다.
//   - 대기 줄이 5000줄을 넘으면 오래된 것부터 버린다(폰 저장 공간 보호).
//   - 비밀(키·토큰·비밀번호)은 보내기 전에 가린다(서버도 한 번 더 가림). 개인 메시지 본문은 부르는 쪽이 넣지 않는다.
//
// 순수 부분과 대기 줄/보내기는 tests/serverLog.test.ts 에서 메모리 저장소와 가짜 fetch로 시험한다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { companyCall, companyConfigured, loadCompanyConfig } from './company';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogSource = 'app' | 'pc' | 'server';
export type LogEntry = { at: string; source: LogSource; kind: string; level: LogLevel; message: string; data?: Record<string, unknown> };
/** 대기 줄의 한 줄(qid = 이 폰에서만 쓰는 번호, 보낼 때는 뺀다). */
type Queued = LogEntry & { qid: string };
type KV = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };

export const LOG_FILE = 'dorothy_log.php';
const KEY = 'dorothy.serverLog.queue';
export const MAX_QUEUE = 5000;
export const BATCH = 200;
/** 한 번 보내기에서 최대 몇 묶음까지(앱 시작을 오래 붙잡지 않게). */
const MAX_BATCHES = 10;
const DATA_MAX = 8000;
/** 기록을 넣은 뒤 이만큼 조용하면 알아서 보낸다. */
const SOON_MS = 20_000;

let store: KV | null = null;
const S = (): KV => store ?? AsyncStorage;
let chain: Promise<unknown> = Promise.resolve();
let flushing: Promise<FlushResult> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

/** 비밀이 섞여 있으면 가린다(API 키·GitHub 토큰·Bearer·구글 토큰·주소의 key=·password=/token= 같은 값). */
export function redactSecrets(s: string): string {
  return String(s ?? '')
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-***')
    .replace(/github_pat_[A-Za-z0-9_]+/g, 'github_pat_***')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, 'gh*_***')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza***')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, 'ya29.***')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, '***:***') // 텔레그램 봇 토큰
    .replace(/([?&](?:key|token|access_token|refresh_token|api_key|apikey|password|pass|pw)=)[^&\s"']+/gi, '$1***')
    .replace(/\b((?:password|passwd|pwd|secret|api[_-]?key|token|x-dorothy-token|x-kf-token)\s*["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, '$1***');
}

const SECRET_KEY = /pass(word)?|passwd|pwd|secret|token|api[_-]?key|apikey|authorization|cookie|signature/i;

/** data 안의 비밀 칸 이름(password·token 등)의 값은 통째로 가리고, 글은 redactSecrets. 깊이·크기 제한. */
export function cleanData(v: unknown, depth = 0): unknown {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return redactSecrets(v).slice(0, 1000);
  if (depth > 4) return '…';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => cleanData(x, depth + 1));
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 50)) out[k] = SECRET_KEY.test(k) ? '***' : cleanData(x, depth + 1);
    return out;
  }
  return String(v).slice(0, 200);
}

/** 한 줄 만들기(서버 약속에 맞게 자르고 가림). 잘못된 값은 고쳐서 넣는다. */
export function makeEntry(kind: string, level: string, message: unknown, data?: unknown, now = new Date()): LogEntry {
  const lv: LogLevel = level === 'error' || level === 'warn' ? level : 'info';
  const e: LogEntry = {
    at: now.toISOString(),
    source: 'app',
    kind: String(kind || 'app').replace(/\s+/g, ' ').trim().slice(0, 60) || 'app',
    level: lv,
    message: redactSecrets(typeof message === 'string' ? message : String(message ?? '')).slice(0, 2000),
  };
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const d = cleanData(data) as Record<string, unknown>;
    let json = '';
    try {
      json = JSON.stringify(d);
    } catch {
      json = '';
    }
    if (json && json !== '{}') e.data = json.length <= DATA_MAX ? d : { truncated: true, preview: json.slice(0, 2000) };
  }
  return e;
}

/** 대기 줄 끝에 붙이고 넘치면 오래된 것부터 버린다. */
export function pushQueue<T>(list: T[], items: T[], max = MAX_QUEUE): T[] {
  const all = [...list, ...items];
  return all.length > max ? all.slice(all.length - max) : all;
}

function parseQueue(raw: string | null): Queued[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && typeof x.qid === 'string') : [];
  } catch {
    return [];
  }
}

/** 저장소 일은 한 줄로 세운다(넣기·지우기가 서로 덮어쓰지 않게). */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

async function readQueue(): Promise<Queued[]> {
  try {
    return parseQueue(await S().getItem(KEY));
  } catch {
    return [];
  }
}

async function writeQueue(q: Queued[]): Promise<void> {
  try {
    await S().setItem(KEY, JSON.stringify(q));
  } catch {
    // 저장이 안 되면 더 할 수 있는 게 없다
  }
}

/**
 * 기록 한 줄. 기다릴 필요 없고 절대 실패하지 않는다. 개인 메시지 본문은 넣지 말 것(방 이름·건수·상태·사유만).
 * 예: logEvent('bookingRelay', 'info', '12-07-11 3건 보냄', { slot: '2026-12-07-11', count: 3 })
 */
export function logEvent(kind: string, level: LogLevel, message: string, data?: Record<string, unknown>): void {
  let q: Queued;
  try {
    q = { ...makeEntry(kind, level, message, data), qid: `${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 6)}` };
  } catch {
    return;
  }
  serial(async () => writeQueue(pushQueue(await readQueue(), [q]))).catch(() => {});
  try {
    if (companyConfigured()) flushSoon();
  } catch {
    // 무시
  }
}

/** 조금 뒤 알아서 보내기(여러 줄을 한 번에 묶으려고). */
function flushSoon(): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flushServerLog().catch(() => {});
  }, SOON_MS);
  // 시험(node)에서 이 타이머가 프로세스를 붙잡지 않게.
  (timer as unknown as { unref?: () => void }).unref?.();
}

/** 보내기 결과: 'bad' = 서버가 이 묶음을 못 읽음(다시 보내도 소용없어 버림). */
type SendResult = 'ok' | 'retry' | 'bad';

async function sendBatch(entries: LogEntry[]): Promise<SendResult> {
  try {
    const r = await companyCall<{ saved?: number }>(LOG_FILE, { params: { action: 'append' }, body: { entries }, timeoutMs: 20000 });
    if (r.ok === true) return 'ok';
    return r.error === 'bad_request' ? 'bad' : 'retry';
  } catch {
    return 'retry'; // 인터넷·서버 없음·배포 전 → 다음에 다시
  }
}

export type FlushResult = { sent: number; left: number };

/**
 * 대기 줄을 회사 서버로 보낸다(앱을 열 때·앞으로 올 때·백그라운드 끝에 부름). 회사 미연결이면 아무것도 안 함.
 * 동시에 두 번 불러도 한 번만 돈다. 절대 throw 하지 않는다.
 */
export function flushServerLog(): Promise<FlushResult> {
  if (flushing) return flushing;
  flushing = (async (): Promise<FlushResult> => {
    let sent = 0;
    try {
      if (!companyConfigured() && !(await loadCompanyConfig().catch(() => false))) return { sent, left: (await readQueue()).length };
      for (let i = 0; i < MAX_BATCHES; i++) {
        await chain; // 막 넣은 줄까지 저장된 뒤에 읽는다
        const batch = (await readQueue()).slice(0, BATCH);
        if (!batch.length) break;
        const r = await sendBatch(batch.map(({ qid: _qid, ...e }) => e));
        if (r === 'retry') break;
        const done = new Set(batch.map((b) => b.qid));
        await serial(async () => writeQueue((await readQueue()).filter((x) => !done.has(x.qid))));
        if (r === 'ok') sent += batch.length;
        if (batch.length < BATCH) break;
      }
      return { sent, left: (await readQueue()).length };
    } catch {
      return { sent, left: -1 };
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** 대기 줄 길이(설정·화면 표시용). */
export async function pendingLogCount(): Promise<number> {
  await chain;
  return (await readQueue()).length;
}

/* ───────────── 찾기(?action=search) ───────────── */

export type LogItem = { id: number; at: string; source: string; kind: string; level: string; message: string; data: unknown };
export type LogQuery = { q?: string; kind?: string; source?: string; level?: string; from?: string; to?: string; limit?: number; beforeId?: number | null };

/** 찾기 조건 → 주소 칸(빈 것은 뺌). 날짜는 YYYY-MM-DD 만. */
export function searchParams(p: LogQuery): Record<string, string> {
  const out: Record<string, string> = { action: 'search' };
  const put = (k: string, v: unknown, n = 100) => {
    const s = typeof v === 'string' ? v.trim().slice(0, n) : '';
    if (s) out[k] = s;
  };
  put('q', p.q, 200);
  put('kind', p.kind, 60);
  if (p.source === 'app' || p.source === 'pc' || p.source === 'server') out.source = p.source;
  if (p.level === 'info' || p.level === 'warn' || p.level === 'error') out.level = p.level;
  if (p.from && /^\d{4}-\d{2}-\d{2}$/.test(p.from)) out.from = p.from;
  if (p.to && /^\d{4}-\d{2}-\d{2}$/.test(p.to)) out.to = p.to;
  out.limit = String(Math.max(1, Math.min(200, Math.floor(Number(p.limit) || 50))));
  if (p.beforeId && Number(p.beforeId) > 0) out.before_id = String(Math.floor(Number(p.beforeId)));
  return out;
}

/** 회사 서버 기록 찾기(최신순). 회사 미연결·서버 오류는 한국어 오류로 던진다. */
export async function searchServerLog(p: LogQuery): Promise<{ items: LogItem[]; nextBeforeId: number | null }> {
  const r = await companyCall<{ items?: unknown[]; next_before_id?: number | null }>(LOG_FILE, { params: searchParams(p) });
  if (!Array.isArray(r.items)) throw new Error(r.message || (r.error ? `기록을 찾지 못했어요(${r.error}).` : '기록을 찾지 못했어요.'));
  const items = r.items
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => ({
      id: Number(x.id) || 0,
      at: String(x.at ?? ''),
      source: String(x.source ?? ''),
      kind: String(x.kind ?? ''),
      level: String(x.level ?? ''),
      message: String(x.message ?? ''),
      data: x.data ?? null,
    }));
  return { items, nextBeforeId: typeof r.next_before_id === 'number' && r.next_before_id > 0 ? r.next_before_id : null };
}

/** 서버 시각('YYYY-MM-DD HH:MM:SS', 마닐라) → 'M/D HH:MM'. */
export function shortAt(at: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(at || '');
  return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}:${m[4]}` : at;
}

/** 도로시에게 줄 한 줄: '12/7 11:02 [app·error] bookingRelay — 사유'. */
export function logLine(i: LogItem): string {
  const lv = i.level === 'error' ? '⚠️오류' : i.level === 'warn' ? '주의' : '';
  return `${shortAt(i.at)} [${i.source}${lv ? `·${lv}` : ''}] ${i.kind} — ${i.message.replace(/\s+/g, ' ').slice(0, 300)}`;
}

/* ───────────── 시험용 ───────────── */

/** 시험 전용: 저장소를 바꿔 끼우고(없으면 AsyncStorage) 상태를 비운다. */
export function _setServerLogStoreForTests(s: KV | null): void {
  store = s;
  chain = Promise.resolve();
  flushing = null;
  if (timer) clearTimeout(timer);
  timer = null;
}
