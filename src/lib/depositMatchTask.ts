// 입금 확인 → 미수 정리(백그라운드): 30분마다 새 은행 문자·은행 앱 알림을 읽어 들어온 돈을 찾고, 회사 미수와 맞춘다.
// 이름이 확인되고 다 받았으면 '미수 입금 받기' 받을 것을 닫고, 그 거래처 독촉을 며칠 쉬게 하고, 감사 인사 초안을 결재함에.
// 금액만 같은 건(이름 없음)·누가 보냈는지 모르는 건 사장님께 묻기만. 회사 장부(서버)는 고치지 않는다. 고르기는 depositMatch.ts(순수).
import AsyncStorage from '@react-native-async-storage/async-storage';

import { linkFor, parseLinks } from './customerLinks';
import { BANK_APP, canClose, depositMoney, hitLine, matchDeposits, mergeSeen, parseDeposit, thanksText, type Deposit, type RawNote } from './depositMatch';
import { logError } from './errorLog';
import { pushIncoming, pushIncomingChat } from './incoming';
import { bumpAutoWork } from './teamLog';
import type { ChatDraft, Followup } from './types';
import { sameName } from './waiting';

const ON_KEY = 'dorothy.depositMatch.on';
const SEEN = 'dorothy.depositSeen';
const LAST_RUN = 'dorothy.depositMatch.lastRun';
const DAY = 86_400_000;
const GAP_MS = 25 * 60_000;
/** 독촉을 쉬게 하는 키(dunningTask.DUNNED와 같다). 다 받은 거래처는 장부 정리될 때까지 다시 독촉하지 않게. */
const DUNNED = 'dorothy.dunned';

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** 기본은 꺼짐(사장님이 켜야 돈다). */
export async function depositMatchOn(): Promise<boolean> {
  return (await AsyncStorage.getItem(ON_KEY).catch(() => null)) === 'true';
}
export async function setDepositMatchOn(on: boolean): Promise<void> {
  await AsyncStorage.setItem(ON_KEY, on ? 'true' : 'false');
}

export type DepositRun = { found: number; matched: number; closed: number; unknown: number } | null;

/** 한 번 돌기. force면 간격 제한 없이(설정의 '지금 확인'). 못 돌았으면 null. */
export async function runDepositMatch(opts: { force?: boolean; now?: number } = {}): Promise<DepositRun> {
  const now = opts.now ?? Date.now();
  if (!(await depositMatchOn())) return null;
  if (!opts.force) {
    const last = Number(await AsyncStorage.getItem(LAST_RUN).catch(() => null)) || 0;
    if (now - last < GAP_MS) return null;
  }
  /* eslint-disable @typescript-eslint/no-require-imports */
  const inbox: typeof import('./inbox') = require('./inbox');
  const company: typeof import('./company') = require('./company');
  const home: typeof import('./homeSummary') = require('./homeSummary');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const since = now - 3 * DAY;
  const [sms, msgs, seenRaw] = await Promise.all([
    within(inbox.getSms(since, 300), 5000, [] as import('./inbox').SmsEntry[]),
    within(inbox.getMessages(since, 800), 5000, [] as import('./inbox').InboxMessage[]),
    readJson<Record<string, number>>(SEEN, {}),
  ]);
  const notes: RawNote[] = [
    ...sms.filter((s) => s.type === 'received').map((s) => ({ time: s.time, source: `문자 ${s.address}`, text: s.body })),
    ...msgs.filter((m) => BANK_APP.test(m.app)).map((m) => ({ time: m.time, source: m.app, text: `${m.conversation} ${m.text}` })),
  ];
  const seen = seenRaw && typeof seenRaw === 'object' ? seenRaw : {};
  const deposits = notes.map(parseDeposit).filter((d): d is Deposit => d != null && !(d.key in seen));
  await AsyncStorage.setItem(LAST_RUN, String(now)).catch(() => {});
  if (!deposits.length) return { found: 0, matched: 0, closed: 0, unknown: 0 };

  await company.loadCompanyConfig().catch(() => {});
  if (!company.companyConfigured()) return null;
  const recv = await within(home.companyReceivables({ fresh: true }), 10_000, null);
  if (!recv || recv.kind !== 'ok') return null; // 미수를 못 읽음 → 본 것으로 치지 않고 다음에 다시

  const pick = matchDeposits(deposits, recv.data.customers);
  const [followupsRaw, linksRaw, dunned] = await Promise.all([
    readJson<Followup[]>('dorothy.followups', []),
    readJson<unknown>('dorothy.customerLinks', []),
    readJson<Record<string, number>>(DUNNED, {}),
  ]);
  const followups = Array.isArray(followupsRaw) ? followupsRaw : [];
  const links = parseLinks(linksRaw);
  const stamp = now.toString(36);
  const closing: Followup[] = [];
  const drafts: ChatDraft[] = [];
  const lines: string[] = [];
  for (const [i, h] of pick.hits.entries()) {
    const c = h.customer;
    const link = linkFor(links, { name: c.name, nameEn: c.nameEn, customerId: c.customerId });
    const room = link?.kakaoRooms[0] ?? '';
    let closed = false;
    if (canClose(h)) {
      const open = followups.filter(
        (f) => f && !f.done && f.direction === 'awaiting' && /미수|입금/.test(f.what) && (f.id.startsWith(`dun-${c.customerId}-`) || sameName(f.who, c.name) || (room && sameName(f.who, room))),
      );
      for (const f of open) closing.push({ ...f, done: true });
      closed = open.length > 0;
      dunned[String(c.customerId)] = now; // 장부 정리 전까지 다시 독촉하지 않게
    }
    lines.push(hitLine(h, closed));
    if (room) drafts.push({ id: `d-${stamp}-dep${i}`, kind: 'kakao', room, text: thanksText(h), app: '카카오톡', who: c.name, cat: 'notice' });
  }
  if (closing.length) await pushIncoming('followups', closing);
  if (pick.hits.some(canClose)) await AsyncStorage.setItem(DUNNED, JSON.stringify(dunned)).catch(() => {});
  // 본 것으로 기억(다시 알리지 않게).
  await AsyncStorage.setItem(SEEN, JSON.stringify(mergeSeen(seen, deposits.map((d) => d.key), now))).catch(() => {});
  await bumpAutoWork('depositMatch', deposits.length, AsyncStorage, now);

  const unk = pick.unknown.map((d) => `- ${depositMoney(d)} · ${d.source} · 누가 보냈는지 모름`);
  const parts = [
    `💵 들어온 돈 ${deposits.length}건을 찾았어요.`,
    lines.length ? `미수와 맞춘 것:\n${lines.join('\n')}` : '',
    unk.length ? `미수와 못 맞춘 것(어느 거래처인지 알려 주세요):\n${unk.join('\n')}` : '',
    pick.hits.length ? '회사 장부의 수금 처리는 직접 해 주세요(도로시는 서버를 고치지 않아요).' : '',
    drafts.length ? '감사 인사 초안은 결재함에 있어요 — 보낼 것만 [보내기].' : '',
  ].filter(Boolean);
  await pushIncomingChat({ id: `dep-${stamp}`, role: 'assistant', text: parts.join('\n\n'), createdAt: new Date(now).toISOString(), ...(drafts.length ? { drafts } : {}) });
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const notifications: typeof import('./notifications') = require('./notifications');
    await notifications.notifyNow('todo', {
      title: `💵 입금 ${deposits.length}건${pick.hits.length ? ` · 미수 ${pick.hits.length}곳 맞춤` : ''}`,
      body: [...pick.hits.map((h) => `${h.customer.name} ${depositMoney(h.deposit)}`), ...pick.unknown.map((d) => `${depositMoney(d)}(모름)`)].join(' · ').slice(0, 180),
      url: '/',
      ai: false,
    });
  } catch (e) {
    logError('deposit.notify', e);
  }
  return { found: deposits.length, matched: pick.hits.length, closed: closing.length, unknown: pick.unknown.length };
}
