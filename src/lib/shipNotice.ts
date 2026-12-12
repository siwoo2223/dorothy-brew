/**
 * 화물 진행 안내: 회사 서버에서 화물 상태가 바뀌면(입고·출항·입항·통관·배송·배송완료), 그 거래처에 보낼 안내 초안을 쓴다.
 * 순수 계산 — 서버 읽기·저장은 shipNoticeTask.ts. 글은 AI가 아니라 정해진 틀로 쓴다(숫자·조회번호를 지어낼 일이 없게).
 *
 * - 거래처 연결에서 사장님이 확정한 카톡 방이 있는 거래처만 초안을 쓴다(방을 짐작해 다른 고객에게 보낼 위험을 없앰).
 * - 상태가 바뀐 지 하루 안의 화물만, 같은 화물·같은 단계는 한 번만.
 * - 한 거래처의 여러 화물은 한 글로 묶는다. 금액은 넣지 않는다.
 * - 규칙집에 그 거래처 '하지 말 것/내가 직접 볼 것'(안내·연락·카톡 등)이 있으면 건너뛴다.
 */
import { linkFor, type CustomerLink } from './customerLinks';
import type { Shipment } from './homeSummary';
import { ruleBlocking, type Rule } from './rules';

export type Stage = 'in' | 'departed' | 'arrived' | 'customs' | 'delivering' | 'delivered';

/** 서버 상태 이름 → 안내 단계. 안내할 단계가 아니면 null. */
export function noticeStage(status: string): Stage | null {
  const s = String(status ?? '').replace(/\s+/g, '');
  if (!s) return null;
  if (/배송완료|수령완료/.test(s)) return 'delivered';
  if (/배송중|배송출발|배달중/.test(s)) return 'delivering';
  if (/통관/.test(s)) return 'customs';
  if (/입항|도착/.test(s)) return 'arrived';
  if (/출항|선적완료/.test(s)) return 'departed';
  if (/^입고(완료)?$/.test(s)) return 'in';
  return null;
}

export const STAGE_LABEL: Record<Stage, string> = {
  in: '창고 입고',
  departed: '출항',
  arrived: '필리핀 도착',
  customs: '통관 중',
  delivering: '배송 출발',
  delivered: '배송 완료',
};

const md = (ymd: string) => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(ymd ?? ''));
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
};

function phrase(s: Shipment, stage: Stage): string {
  switch (stage) {
    case 'in':
      return '한국 창고에 입고됐어요. 출항 일정이 잡히면 다시 알려 드릴게요.';
    case 'departed': {
      const when = md(s.departureDate);
      return `배가 출항했어요${when ? `(${when} 출항` : ''}${s.voyageCode ? `${when ? ', ' : '('}항차 ${s.voyageCode}` : ''}${when || s.voyageCode ? ')' : ''}.`;
    }
    case 'arrived':
      return '필리핀에 도착했어요. 통관을 진행할게요.';
    case 'customs':
      return '통관을 진행하고 있어요.';
    case 'delivering':
      return '배송을 시작했어요.';
    case 'delivered':
      return '배송이 완료됐어요. 받으신 화물에 문제가 없는지 확인 부탁드려요.';
  }
}

const clip = (v: string, n: number) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

export type NoticeItem = { shipment: Shipment; stage: Stage };
export type NoticeGroup = { customer: string; room: string; items: NoticeItem[] };

/** 거래처 하나에 보낼 안내 글. */
export function noticeText(customer: string, items: readonly NoticeItem[]): string {
  const lines = items.map(({ shipment: s, stage }) => {
    const what = [clip(s.items, 18), s.boxes ? `${s.boxes}박스` : ''].filter(Boolean).join(', ');
    return `• ${s.trackingNo}${what ? ` (${what})` : ''}: ${phrase(s, stage)}`;
  });
  return `안녕하세요, ${customer}님. 화물 진행 상황 안내드립니다.\n\n${lines.join('\n')}\n\n궁금하신 점은 편하게 말씀 주세요. 감사합니다.`;
}

/** 초안 카드 위에 보일 '화물 상태' 한 줄. */
export function noticeQuote(items: readonly NoticeItem[]): string {
  return items.map(({ shipment: s, stage }) => `${s.trackingNo} → ${STAGE_LABEL[stage]}${s.status ? ` (서버: ${s.status})` : ''}`).join('\n');
}

/** 안내한 기록: 조회번호 → {단계, 언제}. */
export type Noticed = Record<string, { stage: Stage; at: number }>;
export const NOTICE_MAX_GROUPS = 8;
const DAY = 86_400_000;

export type PickResult = {
  groups: NoticeGroup[];
  /** 확정된 카톡 방이 없어 초안을 못 쓴 거래처(이름). */
  unlinked: string[];
  /** 규칙집 때문에 건너뛴 거래처. */
  ruled: string[];
  /** 이번에 '안내함'으로 적을 것(초안을 쓴 것 + 방이 없어 못 쓴 것 — 같은 화물을 매번 다시 보지 않게). */
  marks: Noticed;
};

export function pickNotices(input: {
  shipments: readonly Shipment[];
  noticed: Noticed;
  links: readonly CustomerLink[];
  rules: readonly Rule[];
  now: number;
  max?: number;
}): PickResult {
  const fresh = new Map<string, NoticeItem[]>();
  const marks: Noticed = {};
  const seen = new Set<string>();
  for (const s of input.shipments) {
    if (!s || !s.trackingNo || seen.has(s.trackingNo)) continue;
    seen.add(s.trackingNo);
    const stage = noticeStage(s.status);
    if (!stage || s.daysInStatus == null || s.daysInStatus > 1) continue;
    if (input.noticed[s.trackingNo]?.stage === stage) continue;
    const customer = String(s.customer ?? '').trim();
    if (!customer) continue;
    marks[s.trackingNo] = { stage, at: input.now };
    fresh.set(customer, [...(fresh.get(customer) ?? []), { shipment: s, stage }]);
  }
  const groups: NoticeGroup[] = [];
  const unlinked: string[] = [];
  const ruled: string[] = [];
  for (const [customer, items] of fresh) {
    if (ruleBlocking(input.rules, [customer], /안내|진행|출항|입항|도착|배송|연락|카톡|메시지/)) {
      ruled.push(customer);
      continue;
    }
    const room = linkFor(input.links, customer)?.kakaoRooms[0];
    if (!room) {
      unlinked.push(customer);
      continue;
    }
    if (groups.length >= (input.max ?? NOTICE_MAX_GROUPS)) {
      // 한도를 넘은 거래처는 다음 실행에 다시 보게 '안내함'으로 적지 않는다.
      for (const it of items) delete marks[it.shipment.trackingNo];
      continue;
    }
    groups.push({ customer, room, items });
  }
  return { groups, unlinked, ruled, marks };
}

/** 오래된 기록(45일)을 지우고 새것을 합친다. */
export function mergeNoticed(prev: Noticed, add: Noticed, now: number): Noticed {
  const out: Noticed = {};
  for (const [k, v] of Object.entries(prev ?? {})) if (v && typeof v.at === 'number' && now - v.at < 45 * DAY) out[k] = v;
  return { ...out, ...add };
}
