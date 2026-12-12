/**
 * 거래처 한 장: 한 거래처(사람)에 대해 이 폰과 회사 서버에 흩어진 것을 한 화면 분량으로 고른다. 순수 함수만
 * (불러오기는 app/customer.tsx). 이름 맞추기는 회신 대기와 같은 규칙(공백 무시, 한쪽이 다른 쪽을 포함, 두 글자 이상).
 * ₱·₩는 절대 더하지 않고 통화별로 따로 둔다.
 */
import { contactFromRecordingName } from './callTodoParse';
import type { CustomerReceivable, Shipment } from './homeSummary';
import type { Followup, SavedDoc, Task } from './types';
import { roomKey } from './roomMatch';
import { sameName } from './waiting';

export type CardCall = { name: string; summary: string; at: string };
export type CardMessage = { time: number; conversation: string; sender: string; text: string };
export type CardEvent = { title: string; start: string; location?: string };

export type CustomerCard = {
  name: string;
  /** 회사 장부의 거래처(미수가 있을 때만 서버 목록에 나온다). */
  customer: { id: number; name: string; nameEn: string } | null;
  /** 통화별 미수: '₱120,000'. 오래된 날짜(일). */
  owed: { text: string; currency: string; amount: number }[];
  oldestDays: number | null;
  owe: Followup[];
  awaiting: Followup[];
  tasks: Task[];
  /** 진행 중(배송완료 아님) 화물 먼저, 최근 출항 순. 배송완료는 미입금만. */
  shipments: Shipment[];
  docs: SavedDoc[];
  lastCall: { day: string; line: string } | null;
  messages: CardMessage[];
  events: CardEvent[];
  /** 아무것도 없으면 true(화면이 '기록이 없어요'를 보여 준다). */
  empty: boolean;
};

const money = (cur: string, n: number) => `${cur === 'KRW' ? '₩' : '₱'}${Math.round(n).toLocaleString('en-US')}`;
const arr = <T,>(v: readonly T[] | undefined | null): T[] => (Array.isArray(v) ? v.filter((x) => x != null) : []);
const OFF = 8 * 3600_000;

/** 통화 녹음 파일 이름('통화 녹음 김대표_241203_101500.m4a')의 상대가 이 사람인지. */
const callMatches = (fileName: string, who: string) => sameName(contactFromRecordingName(fileName), who);

/** 요약 첫 줄('요약:' 같은 머리줄은 건너뛴다). */
function firstLine(summary: string): string {
  return (
    String(summary ?? '')
      .split('\n')
      .map((l) => l.replace(/^[\s#*\-•\d.]+/, '').trim())
      .find((l) => l.length >= 4 && !/^(요약|통화\s*요약|summary)[:：]?$/i.test(l)) ?? ''
  );
}

export function customerCard(input: {
  name: string;
  followups?: readonly Followup[];
  tasks?: readonly Task[];
  documents?: readonly SavedDoc[];
  receivables?: readonly CustomerReceivable[];
  shipments?: readonly Shipment[];
  calls?: readonly CardCall[];
  messages?: readonly CardMessage[];
  events?: readonly CardEvent[];
  /** 거래처 연결에서 확정한 카톡 방 이름들 — 이름이 달라도 그 방이면 이 거래처로 본다(정확히 같은 방만). */
  aliases?: readonly string[];
  now: number;
}): CustomerCard {
  const name = String(input.name ?? '').trim();
  const alias = new Set(arr(input.aliases).map(roomKey).filter(Boolean));
  const is = (s: string | undefined) => !!s && (sameName(s, name) || alias.has(roomKey(s)));

  const open = arr(input.followups).filter((f) => !f.done && (is(f.who) || is(f.via?.to)));
  const owe = open.filter((f) => f.direction !== 'awaiting');
  const awaiting = open.filter((f) => f.direction === 'awaiting');
  // 할 일은 제목에 이름이 '들어 있는' 것만(제목이 이름뿐이면 무엇을 할지 모르니 그래도 보여 준다).
  const tasks = arr(input.tasks).filter((t) => !t.done && is(t.title));

  const cust = arr(input.receivables).find((c) => is(c.name) || (!!c.nameEn && c.nameEn.replace(/\s+/g, '').length >= 4 && is(c.nameEn))) ?? null;
  const owed = cust
    ? cust.byCurrency.filter((b) => b && b.aging && b.aging.total > 0.005).map((b) => ({ text: money(b.currency, b.aging.total), currency: b.currency, amount: b.aging.total }))
    : [];

  const ships = arr(input.shipments).filter((s) => is(s.customer) || (!!cust && (sameName(s.customer, cust.name) || (!!cust.nameEn && sameName(s.customer, cust.nameEn)))));
  const active = ships.filter((s) => s.status !== '배송완료');
  const unpaidDone = ships.filter((s) => s.status === '배송완료' && s.unpaid);
  const byDate = (a: Shipment, b: Shipment) => String(b.departureDate).localeCompare(String(a.departureDate));
  const shipments = [...active.sort(byDate), ...unpaidDone.sort(byDate)].slice(0, 6);

  const docs = arr(input.documents)
    .filter((d) => is(d.customer) || is(d.title))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 3);

  const call = arr(input.calls)
    .filter((c) => callMatches(c.name, name))
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))[0];
  const callAt = call ? Date.parse(call.at) : NaN;
  const lastCall =
    call && firstLine(call.summary)
      ? { day: Number.isFinite(callAt) ? new Date(callAt + OFF).toISOString().slice(5, 10).replace('-', '/') : '', line: firstLine(call.summary) }
      : null;

  const messages = arr(input.messages)
    .filter((m) => is(m.conversation) || is(m.sender))
    .sort((a, b) => b.time - a.time)
    .slice(0, 3);

  const events = arr(input.events)
    .filter((e) => Date.parse(e.start) >= input.now - 3600_000 && (is(e.title) || is(e.location)))
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 2);

  const empty = !owed.length && !owe.length && !awaiting.length && !tasks.length && !shipments.length && !docs.length && !lastCall && !messages.length && !events.length;
  return {
    name,
    customer: cust ? { id: cust.customerId, name: cust.name, nameEn: cust.nameEn } : null,
    owed,
    oldestDays: cust && owed.length ? cust.oldestDays : null,
    owe,
    awaiting,
    tasks,
    shipments,
    docs,
    lastCall,
    messages,
    events,
    empty,
  };
}

/** 도로시에게 이 거래처 정리를 부탁할 말(입력칸에만 넣는다). */
export const customerAsk = (name: string) => `${name} 거래처 지금 상황 정리해 줘. 화물·미수·회신할 것·받을 것까지 보고 다음에 할 일도.`;
