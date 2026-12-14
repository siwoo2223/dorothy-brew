// 화물 진행 안내(백그라운드): 마닐라 월~토 9~18시, 3시간에 한 번 회사 서버의 화물 상태를 읽어, 하루 안에 바뀐 화물이
// 있는 거래처(카톡 방이 확정된 곳)에 안내 초안을 결재함으로 올린다. 보내기는 사장님이(또는 맡겨 두면 도로시가 30분 뒤).
// 고르는 규칙은 shipNotice.ts(순수). 본 저장 칸은 건드리지 않고 받은 함(incoming)에만 넣는다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseLinks } from './customerLinks';
import { logError } from './errorLog';
import { pushIncomingChat } from './incoming';
import { rulesFrom } from './rules';
import { mergeNoticed, noticeQuote, noticeText, pickNotices, STAGE_LABEL, type Noticed } from './shipNotice';
import { bumpAutoWork } from './teamLog';
import type { ChatDraft, Memory } from './types';

const ON_KEY = 'dorothy.shipNotice.on';
const NOTICED = 'dorothy.shipNoticed';
const LAST_RUN = 'dorothy.shipNotice.lastRun';
const OFF = 8 * 3600_000;
const GAP_MS = 3 * 3600_000;
/** 서버 상태 이름이 회사마다 조금 달라도 잡히게 넉넉히(없는 상태는 빈 목록이 온다). */
const STATUSES = ['입고', '출항', '입항', '도착', '통관', '배송중', '배송완료'];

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
export async function shipNoticeOn(): Promise<boolean> {
  return (await AsyncStorage.getItem(ON_KEY).catch(() => null)) === 'true';
}
export async function setShipNoticeOn(on: boolean): Promise<void> {
  await AsyncStorage.setItem(ON_KEY, on ? 'true' : 'false');
}

export function shipNoticeHour(now: number): boolean {
  const d = new Date(now + OFF);
  const h = d.getUTCHours();
  return d.getUTCDay() !== 0 && h >= 9 && h < 18;
}

export type ShipNoticeRun = { drafts: number; unlinked: string[] } | null;

/** 한 번 돌기. force면 시간 제한 없이(설정의 '지금 확인'). 못 돌았으면 null. */
export async function runShipNotice(opts: { force?: boolean; now?: number } = {}): Promise<ShipNoticeRun> {
  const now = opts.now ?? Date.now();
  if (!(await shipNoticeOn())) return null;
  if (!opts.force) {
    if (!shipNoticeHour(now)) return null;
    const last = Number(await AsyncStorage.getItem(LAST_RUN).catch(() => null)) || 0;
    if (now - last < GAP_MS) return null;
  }
  /* eslint-disable @typescript-eslint/no-require-imports */
  const company: typeof import('./company') = require('./company');
  const home: typeof import('./homeSummary') = require('./homeSummary');
  /* eslint-enable @typescript-eslint/no-require-imports */
  await company.loadCompanyConfig().catch(() => {});
  if (!company.companyConfigured()) return null;
  const pages = await Promise.all(STATUSES.map((status) => within(home.shipmentsPage({ status }), 10_000, null)));
  if (pages.every((p) => p == null)) return null; // 서버를 못 읽음 → 다음 실행에 다시
  await AsyncStorage.setItem(LAST_RUN, String(now)).catch(() => {});

  const [noticed, linksRaw, mems] = await Promise.all([
    readJson<Noticed>(NOTICED, {}),
    readJson<unknown>('dorothy.customerLinks', []),
    readJson<unknown>('dorothy.memories', []),
  ]);
  const pick = pickNotices({
    shipments: pages.flatMap((p) => p?.shipments ?? []),
    noticed: noticed && typeof noticed === 'object' ? noticed : {},
    links: parseLinks(linksRaw),
    rules: rulesFrom(Array.isArray(mems) ? (mems as Memory[]) : []),
    now,
  });
  await AsyncStorage.setItem(NOTICED, JSON.stringify(mergeNoticed(noticed, pick.marks, now))).catch(() => {});
  if (!pick.groups.length && !pick.unlinked.length) return { drafts: 0, unlinked: [] };

  const stamp = now.toString(36);
  const drafts: ChatDraft[] = pick.groups.map((g, i) => ({
    id: `d-${stamp}-ntc${i}`,
    kind: 'kakao',
    room: g.room,
    app: '카카오톡', // 거래처 연결에서 정해 둔 카톡 방
    text: noticeText(g.customer, g.items),
    who: g.customer,
    cat: 'notice',
    quote: noticeQuote(g.items),
  }));
  const lines = pick.groups.map((g) => `- ${g.customer}: ${g.items.map((it) => `${it.shipment.trackingNo} ${STAGE_LABEL[it.stage]}`).join(', ')}`);
  const unl = pick.unlinked.length
    ? `\n\n카톡 방이 확정 안 된 거래처 ${pick.unlinked.length}곳은 안내 초안을 못 썼어요: ${pick.unlinked.slice(0, 5).join(', ')}${pick.unlinked.length > 5 ? ' …' : ''}\n[거래처 연결](dorothy:/links)에서 방을 정해 주시면 다음부터 써 드려요.`
    : '';
  const head = drafts.length
    ? `🚢 화물 상태가 바뀐 거래처 ${drafts.length}곳에 진행 안내 초안을 써 뒀어요(조회번호·상태는 회사 서버 그대로).\n${lines.join('\n')}\n\n확인하고 보낼 것만 [보내기]를 눌러 주세요. 결재함에도 있어요.`
    : '🚢 화물 상태가 바뀐 거래처가 있어요.';
  await bumpAutoWork('shipNotice', drafts.length, AsyncStorage, now);
  await pushIncomingChat({ id: `ntc-${stamp}`, role: 'assistant', text: head + unl, createdAt: new Date(now).toISOString(), ...(drafts.length ? { drafts } : {}) });
  if (drafts.length) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const notifications: typeof import('./notifications') = require('./notifications');
      await notifications.notifyNow('todo', {
        title: `🚢 화물 진행 안내 초안 ${drafts.length}건`,
        body: `${pick.groups.map((g) => g.customer).join(' · ')} — 확인하고 보낼 것만 보내세요`,
        url: '/approvals',
      });
    } catch (e) {
      logError('shipNotice.notify', e);
    }
  }
  return { drafts: drafts.length, unlinked: pick.unlinked };
}
