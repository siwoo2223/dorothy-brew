// 월 고정지출 알림·대조의 실행 쪽: 회사 장부(원화 통장)를 읽어 9일엔 미리 알림, 12일·말일엔 대조 글을 대화에 올리고 알림 하나.
// 계산·문구는 fixedCost.ts(순수), 서버 읽기는 fixedCostData.ts. AI는 쓰지 않는다(사용료 0). 회사 서버에는 읽기만 한다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { logError } from './errorLog';
import { addMonths, dueNotices, parseOverrides, preNoticeText, reconBrief, reconcile, reconText, ymOf, type FixedOverrides, type Recon } from './fixedCost';
import { loadLedger } from './fixedCostData';
import { pushIncomingChat } from './incoming';
import { manilaDayKey } from './manilaTime';

const SETTINGS = 'dorothy.fixedCost';
const OVERRIDES = 'dorothy.fixedCost.overrides';
const SENT = 'dorothy.fixedCost.sent';
const LAST_TRY = 'dorothy.fixedCost.lastTry';
const TRY_EVERY_MS = 3 * 3600_000;
const OFF = 8 * 3600_000;

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** 켜짐 여부(기본 켜짐 — 읽기만 하고 AI를 안 쓴다). */
export async function fixedCostOn(): Promise<boolean> {
  const v = await readJson<{ on?: unknown }>(SETTINGS, {});
  return v?.on !== false;
}

export async function setFixedCostOn(on: boolean): Promise<void> {
  await AsyncStorage.setItem(SETTINGS, JSON.stringify({ on }));
}

export async function readOverrides(): Promise<FixedOverrides> {
  return parseOverrides(await readJson<unknown>(OVERRIDES, {}));
}

export async function saveOverrides(next: FixedOverrides): Promise<void> {
  await AsyncStorage.setItem(OVERRIDES, JSON.stringify(parseOverrides(next)));
}

export type FixedView = { recon: Recon; /** 한국 통장 잔액 합(못 읽었으면 null). */ balance: number | null; /** 장부가 너무 길어 오래된 달을 다 못 읽음. */ truncated: boolean };

/** 회사 서버에서 읽어 한 달을 맞춰 본다. 연결이 없거나 못 읽으면 null. */
export async function loadFixedCost(opts: { now?: number; ym?: string } = {}): Promise<FixedView | null> {
  const now = opts.now ?? Date.now();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const company: typeof import('./company') = require('./company');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const home: typeof import('./homeSummary') = require('./homeSummary');
  await company.loadCompanyConfig().catch(() => {});
  if (!company.companyConfigured()) return null;
  // 원화 통장 목록과 잔액(자금 화면과 같은 숫자).
  const fin = await within(home.companyFinance(), 15_000, null);
  const krw = (fin?.accounts ?? []).filter((a) => a.currency === 'KRW' && a.id > 0);
  if (!krw.length) return null;
  const today = manilaDayKey(new Date(now));
  const ym = opts.ym && /^\d{4}-\d{2}$/.test(opts.ym) ? opts.ym : ymOf(today);
  try {
    const ledger = await loadLedger(company.fetchCompanyRows, krw, `${addMonths(ym, -6)}-01`);
    const recon = reconcile({ rows: ledger.rows, today, ym, overrides: await readOverrides(), accounts: ledger.accounts });
    return { recon, balance: fin?.fundsMissing ? null : krw.reduce((s, a) => s + a.balance, 0), truncated: ledger.truncated };
  } catch (e) {
    logError('fixedCost.load', e);
    return null;
  }
}

let inFlight = false;

/**
 * 한 번 돌기. 보낸 알림 수를 돌려준다(꺼져 있거나 못 읽었으면 null).
 * force = 설정 화면의 '지금 맞춰 보기'(날짜·시간 상관없이 이번 달 대조를 대화에 올림).
 */
export async function runFixedCostCheck(opts: { force?: boolean; now?: number } = {}): Promise<number | null> {
  if (inFlight) return null;
  inFlight = true;
  try {
    const now = opts.now ?? Date.now();
    if (!opts.force && !(await fixedCostOn())) return null;
    const today = manilaDayKey(new Date(now));
    const sent = await readJson<Record<string, string>>(SENT, {});
    const notices = opts.force ? [{ kind: 'mid' as const, ym: ymOf(today), retry: false }] : dueNotices(today, new Date(now + OFF).getUTCHours(), sent);
    if (!notices.length) return 0;
    if (!opts.force) {
      // 서버를 못 읽는 날에도 3시간에 한 번만 다시 해 본다.
      const last = Number(await AsyncStorage.getItem(LAST_TRY).catch(() => null)) || 0;
      if (now - last < TRY_EVERY_MS) return 0;
      await AsyncStorage.setItem(LAST_TRY, String(now)).catch(() => {});
    }
    let count = 0;
    let failed = false;
    for (const n of notices) {
      const view = await loadFixedCost({ now, ym: n.ym });
      if (!view) {
        failed = true; // 못 읽음 — 다음에 다시(이미 보낸 것은 아래에서 적어 둔다)
        break;
      }
      const r = view.recon;
      if (!r.items.length && !r.candidates.length) continue; // 장부에 아직 볼 게 없음
      const key = `${n.ym}:${n.kind}`;
      let title: string;
      let body: string;
      let text: string;
      if (n.kind === 'pre') {
        body = preNoticeText(r, view.balance);
        title = '💸 이번 달 고정지출';
        text = `💸 ${body}`;
        sent[key] = 'done';
      } else {
        // 통장 내역을 기다리던 대조: 아직도 덜 올라왔으면 조용히 다음 날 다시.
        if (n.retry && r.waiting.length) continue;
        title = n.retry ? '🧾 내역이 올라와 다시 맞춰 봤어요' : n.kind === 'end' ? '🧾 월말 고정지출 대조' : '🧾 고정지출 대조';
        body = reconBrief(r);
        text = `${n.retry ? '통장 내역이 올라와서 다시 맞춰 봤어요.\n' : ''}${reconText(r)}${view.truncated ? '\n(장부가 길어 오래된 달은 다 못 읽었어요.)' : ''}`;
        if (!opts.force) sent[key] = r.waiting.length ? 'waiting' : 'done';
      }
      const turnId = `fix-${n.kind}-${now.toString(36)}`;
      await pushIncomingChat({ id: turnId, role: 'assistant', text: `${text}\n\n[고정지출 보기](dorothy:/fixedcosts)`, createdAt: new Date(now).toISOString() });
      count += 1;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const notifications: typeof import('./notifications') = require('./notifications');
        await notifications.notifyNow('todo', { title, body: body.replace(/\n/g, ' ').slice(0, 240), url: '/fixedcosts', ai: false });
      } catch (e) {
        logError('fixedCost.notify', e);
      }
    }
    // 오래된 기록은 지운다(최근 3개월만).
    const keep = addMonths(ymOf(today), -3);
    for (const k of Object.keys(sent)) if (k.slice(0, 7) < keep) delete sent[k];
    await AsyncStorage.setItem(SENT, JSON.stringify(sent)).catch(() => {});
    return failed && !count ? null : count;
  } finally {
    inFlight = false;
  }
}
