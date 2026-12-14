// 미수 자동 독촉의 실행 쪽(백그라운드): 하루 한 번(마닐라 월~토 10~17시) 회사 미수를 읽어, 오래된 거래처마다
// 카톡 방을 찾아 입금 요청 초안을 결재함에 올리고 알림 하나. 고르기·문구는 dunning.ts(순수).
// 결재함 규칙상 followupId 없는 초안은 '재촉'이라, 그 거래처의 열린 받을 것(미수 입금 받기)이 있어야 보인다 →
// 없으면 받을 것을 먼저 만든다(입금이 확인돼 사장님이 '받았어요'를 누르면 초안도 결재함에서 빠진다).
import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseLinks } from './customerLinks';
import { DEFAULT_DUNNING, dunningText, parseDunningSettings, pickDunning, type DunningSettings } from './dunning';
import { logError } from './errorLog';
import { pushIncoming, pushIncomingChat } from './incoming';
import { bumpAutoWork } from './teamLog';
import type { ChatDraft, Followup } from './types';
import { sameName } from './waiting';

const SETTINGS = 'dorothy.dunning';
const DUNNED = 'dorothy.dunned';
const LAST_RUN = 'dorothy.dunningLastRun';
const DAY = 86_400_000;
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

export async function dunningSettings(): Promise<DunningSettings> {
  return parseDunningSettings(await readJson<unknown>(SETTINGS, DEFAULT_DUNNING));
}

export async function setDunningSettings(next: Partial<DunningSettings>): Promise<void> {
  const cur = await dunningSettings();
  await AsyncStorage.setItem(SETTINGS, JSON.stringify({ ...cur, ...next }));
}

/** 마닐라 업무 시간(월~토 10~17시)인지. */
export function dunningHour(now: number): boolean {
  const d = new Date(now + OFF);
  const h = d.getUTCHours();
  return d.getUTCDay() !== 0 && h >= 10 && h < 17;
}

/**
 * 한 번 돌기. force면 하루 한 번·시간 제한 없이(설정 화면의 '지금 확인').
 * 돌려주는 값: 새로 만든 초안 수(못 돌았으면 null).
 */
export async function runDunningCheck(opts: { force?: boolean; now?: number } = {}): Promise<number | null> {
  const now = opts.now ?? Date.now();
  const settings = await dunningSettings();
  if (!settings.on) return null;
  if (!opts.force) {
    if (!dunningHour(now)) return null;
    const last = Number(await AsyncStorage.getItem(LAST_RUN).catch(() => null)) || 0;
    if (now - last < 20 * 3600_000) return null;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const company: typeof import('./company') = require('./company');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const home: typeof import('./homeSummary') = require('./homeSummary');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const inbox: typeof import('./inbox') = require('./inbox');
  await company.loadCompanyConfig().catch(() => {});
  if (!company.companyConfigured()) return null;
  const recv = await within(home.companyReceivables({ fresh: true }), 10_000, null);
  if (!recv || recv.kind !== 'ok') return null; // 다음 실행에 다시
  await AsyncStorage.setItem(LAST_RUN, String(now)).catch(() => {});

  const [messages, dunned, followups] = await Promise.all([
    within(inbox.getMessages(now - 45 * DAY, 1500), 5000, [] as import('./inbox').InboxMessage[]),
    readJson<Record<string, number>>(DUNNED, {}),
    readJson<Followup[]>('dorothy.followups', []),
  ]);
  // 거래처 연결에서 확정한 방이 있으면 그 방으로(이름 짐작보다 먼저). 키는 customerLinkStore.LINKS_KEY와 같다.
  const links = parseLinks(await readJson<unknown>('dorothy.customerLinks', []));
  // 규칙집에 '○○ 독촉하지 마 / ○○ 미수는 내가 직접' 같은 규칙이 있으면 그 거래처는 건너뛴다.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ruleBlocking, rulesFrom }: typeof import('./rules') = require('./rules');
  const mems = await readJson<unknown>('dorothy.memories', []);
  const rules = rulesFrom(Array.isArray(mems) ? (mems as import('./types').Memory[]) : []);
  const allowed = recv.data.customers.filter((c) => !ruleBlocking(rules, [c.name, c.nameEn], /독촉|미수|입금|재촉/));
  const picks = pickDunning({ customers: allowed, messages, dunned, settings, now, links });
  if (!picks.length) return 0;

  const stamp = now.toString(36);
  const owed: Followup[] = [];
  const drafts: ChatDraft[] = picks.map((p, i) => {
    const open = (Array.isArray(followups) ? followups : []).some((f) => f && !f.done && f.direction === 'awaiting' && sameName(f.who, p.room) && /미수|입금/.test(f.what));
    if (!open) {
      owed.push({
        id: `dun-${p.customer.customerId}-${stamp}`,
        who: p.room.slice(0, 60),
        what: `미수 입금 받기 (${p.amounts})`.slice(0, 60),
        done: false,
        createdAt: new Date(now).toISOString(),
        source: '미수',
        direction: 'awaiting',
        via: { kind: 'kakao', to: p.room },
      });
    }
    dunned[String(p.customer.customerId)] = now;
    return { id: `d-${stamp}-dun${i}`, kind: 'kakao', room: p.room, text: dunningText(p), app: p.app, who: p.room, cat: 'dunning' };
  });
  if (owed.length) await pushIncoming('followups', owed);
  const lines = picks.map((p) => `- ${p.customer.name} · ${p.amounts} · 가장 오래된 건 ${p.customer.oldestDays}일`);
  const turnId = `dun-${stamp}`;
  await pushIncomingChat({
    id: turnId,
    role: 'assistant',
    text: `💰 오래된 미수 ${picks.length}곳에 입금 요청 초안을 써 뒀어요(금액은 회사 서버 그대로).\n${lines.join('\n')}\n\n확인하고 보낼 것만 [보내기]를 눌러 주세요. 결재함에도 있어요.`,
    createdAt: new Date(now).toISOString(),
    drafts,
  });
  await AsyncStorage.setItem(DUNNED, JSON.stringify(dunned)).catch(() => {});
  await bumpAutoWork('dunning', picks.length, AsyncStorage, now);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const notifications: typeof import('./notifications') = require('./notifications');
    await notifications.notifyNow('todo', {
      title: `💰 미수 독촉 초안 ${picks.length}건`,
      body: `${picks.map((p) => p.customer.name).join(' · ')} — 확인하고 보낼 것만 보내세요`,
      url: '/approvals',
      ai: false,
    });
  } catch (e) {
    logError('dunning.notify', e);
  }
  return picks.length;
}
