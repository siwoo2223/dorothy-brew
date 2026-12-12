/**
 * 미수 자동 독촉: 오래된 미수가 있는 거래처마다 정중한 입금 요청 초안을 결재함에 올린다(순수 계산 — 실행은 dunningTask.ts).
 *
 * - 고르기: 가장 오래된 미수가 minDays(기본 30일) 이상, 최근 cooldown(7일) 안에 독촉 초안을 안 만든 곳,
 *   그리고 보낼 카톡 방이 있는 곳만 — 거래처 연결에서 확정한 방이 먼저, 없으면 이 폰 카톡에서 이름이 비슷한 방. 오래된 순 최대 3곳.
 * - 문구: AI 없이 틀로 쓴다 — 금액·일수는 회사 서버 숫자 그대로(지어내지 않게). 상대가 한국어를 쓰면 한국어, 아니면 영어.
 * - 보내기는 늘 사장님이 대화의 확인 카드에서(초안만 만든다).
 */
import { linkedRooms, type CustomerLink } from './customerLinks';
import { money, type CustomerReceivable } from './homeSummary';
import { roomKey } from './roomMatch';
import { sameName } from './waiting';

export type DunningSettings = { on: boolean; minDays: number };
export const DUNNING_DAY_OPTIONS = [15, 30, 60] as const;
export const DEFAULT_DUNNING: DunningSettings = { on: false, minDays: 30 };
export const DUNNING_COOLDOWN_MS = 7 * 86_400_000;
export const DUNNING_MAX = 3;

export type RoomMsg = { app: string; conversation: string; sender: string; text: string; time: number };
export type DunningPick = { customer: CustomerReceivable; room: string; app: string; korean: boolean; amounts: string };

/** 통화별 남은 금액 '₱12,345.00 · ₩1,200,000' (통화끼리 더하지 않는다). 남은 게 없으면 ''. */
export function amountsOf(c: CustomerReceivable): string {
  return c.byCurrency
    .filter((x) => x.aging.total > 0)
    .map((x) => money({ currency: x.currency, amount: x.aging.total }))
    .join(' · ');
}

const KAKAO = '카카오톡';
const hangul = (s: string) => /[가-힣]/.test(s);

/** 독촉할 거래처 고르기. dunned: customerId → 마지막으로 초안 만든 시각. */
export function pickDunning(input: {
  customers: readonly CustomerReceivable[];
  messages: readonly RoomMsg[];
  dunned: Readonly<Record<string, number>>;
  settings: DunningSettings;
  now: number;
  /** 거래처 연결(확정한 방). 있으면 짐작보다 먼저. */
  links?: readonly CustomerLink[];
}): DunningPick[] {
  const { settings, now } = input;
  if (!settings.on) return [];
  // 카톡 방 이름 → 그 방 상대(사장님 아닌 사람)가 쓴 말. 최근 것이 뒤.
  const rooms = new Map<string, RoomMsg[]>();
  for (const m of [...input.messages].sort((a, b) => a.time - b.time)) {
    const room = String(m.conversation || m.sender || '').trim();
    if (m.app !== KAKAO || !room) continue;
    rooms.set(room, [...(rooms.get(room) ?? []), m]);
  }
  const out: DunningPick[] = [];
  const due = [...input.customers]
    .filter((c) => c.oldestDays >= settings.minDays && amountsOf(c))
    .filter((c) => !(now - (input.dunned[String(c.customerId)] ?? 0) < DUNNING_COOLDOWN_MS))
    .sort((a, b) => b.oldestDays - a.oldestDays);
  for (const c of due) {
    if (out.length >= DUNNING_MAX) break;
    const names = [c.name, c.nameEn].map((s) => String(s ?? '').trim()).filter((s) => s.length >= 2);
    // 단체방(여러 사람)보다 1:1 방, 그다음 최근에 말한 방.
    const hits = [...rooms.entries()]
      .filter(([room]) => names.some((n) => sameName(room, n)))
      .map(([room, msgs]) => ({ room, msgs, people: new Set(msgs.map((m) => m.sender)).size, last: msgs[msgs.length - 1].time }))
      .sort((a, b) => a.people - b.people || b.last - a.last);
    // 확정한 방이 있으면 그 방(메시지가 이 폰에 없어도) — 말투는 그 방 메시지가 있으면 그것으로, 없으면 거래처 이름으로.
    const fixed = linkedRooms(input.links ?? [], { name: c.name, nameEn: c.nameEn, customerId: c.customerId })[0];
    if (fixed) {
      const msgs = [...rooms.entries()].find(([room]) => roomKey(room) === roomKey(fixed))?.[1] ?? [];
      const korean = msgs.length ? msgs.slice(-6).some((m) => hangul(m.text)) : hangul(c.name);
      out.push({ customer: c, room: fixed, app: KAKAO, korean, amounts: amountsOf(c) });
      continue;
    }
    const hit = hits[0];
    if (!hit) continue;
    const korean = hit.msgs.slice(-6).some((m) => hangul(m.text));
    out.push({ customer: c, room: hit.room, app: KAKAO, korean, amounts: amountsOf(c) });
  }
  return out;
}

/** 독촉 문구(정중하게, 한 번). 금액·일수는 서버 숫자 그대로. */
export function dunningText(p: DunningPick): string {
  const days = p.customer.oldestDays;
  if (p.korean) {
    return `안녕하세요. 미결제 금액 확인 부탁드립니다. 현재 남은 금액은 ${p.amounts}이고, 가장 오래된 건이 ${days}일 지났습니다. 확인하시고 입금 예정일 알려주시면 감사하겠습니다.`;
  }
  const who = String(p.customer.nameEn || '').trim();
  return `Hi${who ? ` ${who}` : ''}, a friendly reminder on your outstanding balance of ${p.amounts} (oldest item ${days} days). Could you let us know when we can expect the payment? Thank you.`;
}

/** 저장된 설정 읽기(깨졌으면 기본값). */
export function parseDunningSettings(v: unknown): DunningSettings {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const minDays = Number(o.minDays);
  return {
    on: typeof o.on === 'boolean' ? o.on : DEFAULT_DUNNING.on,
    minDays: (DUNNING_DAY_OPTIONS as readonly number[]).includes(minDays) ? minDays : DEFAULT_DUNNING.minDays,
  };
}
