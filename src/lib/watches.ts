/**
 * 예약 실행·변화 감시 (wave4 PB · P1). 감시·예약은 회사 서버(backend/api/dorothy_watch.php)에 있고, 서버가 매시간
 * (서버 크론이 도는 낮 시간대) 확인해 바뀐 것만 '소식'으로 남긴다. 앱은 그 소식을 가져와 대화에 올리고 알림을 띄운다.
 * 읽기·알림만 한다 — 고객에게 보내는 일은 없다.
 *
 * 순수 함수(groupWatches·describeSchedule·eventChatText·voyageTarget)는 tests/watches.test.ts 에서 시험한다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { companyCall, companyConfigured, loadCompanyConfig } from './company';
import { pushIncomingChat } from './incoming';
import { notifyNow } from './notifications';
import { isQuietManila } from './waiting';

export type WatchKind = 'voyage_dates' | 'shipment_status' | 'receivable' | 'carrier_sailing' | 'run';

export type Watch = {
  id: number;
  kind: WatchKind;
  kind_label: string;
  target: string;
  label: string;
  prompt: string | null;
  repeat: 'watch' | 'once' | 'daily' | 'weekly';
  time: string;
  /** 0=월 … 6=일 */
  weekdays: number[];
  run_at: string | null;
  until: string | null;
  paused: boolean;
  next_run_at: string | null;
  last_checked_at: string | null;
  last_change_at: string | null;
  last_result: string | null;
  created_at: string;
};

export type WatchList = { watches: Watch[]; runReady: boolean; telegram: boolean; maxActive: number; quiet: string };

export type DorothyEvent = { id: number; watch_id: number | null; source: 'watch' | 'run' | 'kakao'; title: string; body: string; link: string | null; created_at: string };

export const WEEKDAY_KO = ['월', '화', '수', '목', '금', '토', '일'];

/* ───────────── 순수 함수 ───────────── */

/** 화면 묶음: 한 번 / 반복 / 감시 / 멈춤. */
export function groupWatches(ws: Watch[]): { once: Watch[]; repeat: Watch[]; watch: Watch[]; paused: Watch[] } {
  const g = { once: [] as Watch[], repeat: [] as Watch[], watch: [] as Watch[], paused: [] as Watch[] };
  for (const w of ws) {
    if (w.paused) g.paused.push(w);
    else if (w.kind !== 'run') g.watch.push(w);
    else if (w.repeat === 'once') g.once.push(w);
    else g.repeat.push(w);
  }
  return g;
}

/** '매주 금 09:00' · '매일 08:30' · '한 번 12/05 09:00' · '바뀌면 알림(약 1시간마다 확인)'. */
export function describeSchedule(w: Pick<Watch, 'kind' | 'repeat' | 'time' | 'weekdays' | 'run_at' | 'until'>): string {
  const until = w.until ? ` · ${w.until.slice(5).replace('-', '/')}까지` : '';
  if (w.kind !== 'run') return `바뀌면 알림(서버가 약 1시간마다 확인)${until}`;
  if (w.repeat === 'once') return w.run_at ? `한 번 ${w.run_at.slice(5, 16).replace('-', '/')}` : '한 번';
  if (w.repeat === 'weekly') return `매주 ${w.weekdays.map((d) => WEEKDAY_KO[d] ?? '?').join('·')} ${w.time}${until}`;
  return `매일 ${w.time}${until}`;
}

/** 서버 'YYYY-MM-DD HH:MM:SS'(마닐라) → '12/05 09:00'. */
export function shortWhen(s: string | null | undefined): string {
  if (!s) return '';
  const m = /^\d{4}-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
  return m ? `${m[1]}/${m[2]} ${m[3]}:${m[4]}` : s;
}

/** 소식 → 대화 글. 앱 안 주소가 있으면 링크를 붙인다. */
export function eventChatText(e: Pick<DorothyEvent, 'title' | 'body' | 'link' | 'source' | 'created_at'>): string {
  const link = e.link && /^dorothy:\/[a-z]/.test(e.link) ? `\n[열어 보기](${e.link})` : '';
  const tail =
    e.source === 'kakao'
      ? ''
      : `\n\n_(${shortWhen(e.created_at)} · 도로시 ${e.source === 'run' ? '예약 실행' : '감시'} — 고객에게 보낸 것은 없어요. [예약·감시 보기](dorothy:/watches))_`;
  return `${e.title}\n${e.body}${link}${tail}`;
}

/** "17차 냉동"·"냉동 17" → FROZEN17, "드라이 34차" → DRY34, "항공 5" → AIR5. 그 밖엔 공백 빼고 대문자. */
export function voyageTarget(s: string): string {
  const t = s.trim();
  const n = /(\d+)/.exec(t)?.[1];
  if (n) {
    if (/냉동|frozen/i.test(t)) return `FROZEN${n}`;
    if (/드라이|dry/i.test(t)) return `DRY${n}`;
    if (/항공|air/i.test(t)) return `AIR${n}`;
  }
  return t.replace(/\s+/g, '').toUpperCase();
}

/* ───────────── 서버 ───────────── */

const FILE = 'dorothy_watch.php';

export async function listWatches(): Promise<WatchList> {
  const r = await companyCall<{ watches?: Watch[]; run_ready?: boolean; telegram?: boolean; max_active?: number; quiet?: string }>(FILE, { params: { action: 'list' } });
  if (!r.ok) throw new Error(r.message || '예약·감시 목록을 못 읽었어요.');
  return { watches: r.watches ?? [], runReady: !!r.run_ready, telegram: !!r.telegram, maxActive: r.max_active ?? 10, quiet: r.quiet ?? '22:00~07:00' };
}

export type AddWatchInput = {
  kind: WatchKind;
  target?: string;
  label?: string;
  until?: string | null;
  prompt?: string;
  repeat?: 'once' | 'daily' | 'weekly';
  time?: string;
  weekdays?: number[];
  run_at?: string;
};

export async function addWatch(input: AddWatchInput): Promise<{ ok: boolean; message: string; watch?: Watch; snapshot?: unknown; error?: string }> {
  const r = await companyCall<{ watch?: Watch; snapshot?: unknown }>(FILE, { body: { action: 'add', ...input } });
  if (!r.ok) return { ok: false, message: r.message || '만들지 못했어요.', error: r.error };
  return { ok: true, message: '만들었어요', watch: r.watch, snapshot: r.snapshot };
}

export async function watchAction(id: number, action: 'pause' | 'resume' | 'delete' | 'check'): Promise<{ ok: boolean; message?: string; lines?: string[]; changed?: boolean; now?: unknown }> {
  const r = await companyCall<{ lines?: string[]; changed?: boolean; now?: unknown }>(FILE, { body: { action, id } });
  return { ok: !!r.ok, message: r.message, lines: r.lines, changed: r.changed, now: r.now };
}

export async function watchHistory(id: number): Promise<{ ran_at: string; changed: boolean; summary: string }[]> {
  const r = await companyCall<{ runs?: { ran_at: string; changed: boolean; summary: string }[] }>(FILE, { params: { action: 'history', id: String(id) } });
  return r.runs ?? [];
}

/* ───────────── 소식 가져오기(앱 열 때·백그라운드·사무실 PC 카톡 보낸 뒤) ───────────── */

const SEEN_KEY = 'dorothy.watchEvents.seen';
let lastPull = 0;
let pulling: Promise<number> | null = null;

/**
 * 서버 소식을 대화에 올리고 알림을 띄운 뒤 서버에 '올렸음'을 알린다. 같은 소식은 두 번 올리지 않는다(이 폰에 본 번호를 적어 둠).
 * 45초 안에 다시 부르면 건너뛴다(force 면 바로). 밤(22~07시)에는 대화에만 올리고 알림은 울리지 않는다.
 */
export function pullDorothyEvents(opts: { force?: boolean } = {}): Promise<number> {
  if (pulling) return pulling;
  if (!opts.force && Date.now() - lastPull < 45000) return Promise.resolve(0);
  pulling = (async () => {
    lastPull = Date.now();
    if (!companyConfigured() && !(await loadCompanyConfig())) return 0;
    const r = await companyCall<{ events?: DorothyEvent[] }>(FILE, { params: { action: 'events' }, timeoutMs: 20000 });
    const events = r.events ?? [];
    if (!events.length) return 0;
    let seen: number[] = [];
    try {
      seen = JSON.parse((await AsyncStorage.getItem(SEEN_KEY)) || '[]');
      if (!Array.isArray(seen)) seen = [];
    } catch {
      seen = [];
    }
    let posted = 0;
    for (const e of events) {
      if (seen.includes(e.id)) continue;
      const turnId = `pw-${e.id}-${Date.now().toString(36)}`;
      await pushIncomingChat({ id: turnId, role: 'assistant', text: eventChatText(e), createdAt: new Date().toISOString() });
      seen.push(e.id);
      posted++;
      if (!isQuietManila(Date.now())) {
        await notifyNow(e.source === 'kakao' ? 'urgent' : 'daily', { title: e.title.slice(0, 80), body: e.body.split('\n')[0].slice(0, 140), url: `/chat?turn=${turnId}`, data: { turnId } }).catch(() => undefined);
      }
    }
    await AsyncStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-300))).catch(() => {});
    await companyCall(FILE, { body: { action: 'ack', ids: events.map((e) => e.id) } }).catch(() => undefined);
    return posted;
  })().finally(() => {
    pulling = null;
  });
  return pulling;
}

let following: ReturnType<typeof setInterval> | null = null;

/** 사무실 PC 카톡을 보낸 뒤 몇 분 동안 결과(보냄·실패·만료)를 자주 확인한다(앱이 켜져 있는 동안만). */
export function followOfficeSend(minutes = 6): void {
  if (following) clearInterval(following);
  const until = Date.now() + minutes * 60000;
  following = setInterval(() => {
    if (Date.now() > until && following) {
      clearInterval(following);
      following = null;
      return;
    }
    pullDorothyEvents({ force: true }).catch(() => {});
  }, 25000);
}
