/**
 * 약속 잡기 대행: 상대가 "언제 시간 되세요?"라고 물었는지 알아채고(asksForTime), 캘린더에서 제안할 빈 시간을 고른다(freeSlots).
 * 순수 함수만 — 캘린더 읽기는 부르는 쪽(초안 쓰기·도구)이 한다. 시간은 마닐라(+8, 서머타임 없음) 기준.
 *
 * 고르는 규칙(사장님이 실제로 잡을 만한 시간):
 * - 월~토 9~18시, 점심 12~13시는 빼고, 지금부터 최소 2시간 뒤.
 * - 기존 일정과 겹치지 않고 앞뒤 30분 여유. 하루 종일 일정(생일·휴일 알림 등)은 막지 않는다.
 * - 하루에 하나씩, 서로 다른 날로 최대 3개 — 상대가 고르기 쉽게. 하루 안에서는 10시·14시·16시를 먼저.
 */
export type BusyEvent = { start: string; end?: string; allDay?: boolean };
export type Slot = { start: number; end: number; label: string };

const OFF = 8 * 3600_000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n: number) => String(n).padStart(2, '0');

export type SlotOptions = { days?: number; durationMin?: number; max?: number; leadMs?: number; bufferMin?: number };

/** 상대 말이 만날·통화할 시간을 묻는지(한국어·영어·타갈로그). */
export function asksForTime(text: string): boolean {
  const s = String(text ?? '');
  return (
    /언제\s*(시간|괜찮|가능|되|뵐|만나|통화|미팅|오시|방문)|시간\s*(되|괜찮|있으|나시|내주|내실|가능)|(미팅|회의|통화|방문|만남|약속)\s*(가능|일정|잡|언제|시간)|뵐\s*수|찾아\s*뵙|일정\s*(맞춰|조율|잡아)/.test(s) ||
    /\b(when\s+(are|r)\s+(you|u)\s+(free|available)|what\s+time\s+(works|is\s+good|suits)|are\s+you\s+(free|available)\b|available\s+(for|to)\s+(a\s+)?(call|meet|meeting|visit)|schedule\s+(a\s+)?(call|meeting|visit)|set\s+(up\s+)?a\s+(call|meeting)|meet\s+(up\s+)?(this|next|tomorrow))/i.test(s) ||
    /\b(kailan\s+(ka|po\s+kayo)\s+(free|available|pwede)|pwede\s+(ba\s+)?(tayo\s+)?(magkita|mag-?meet|mag-?usap))/i.test(s)
  );
}

/** '12/11(목) 10:00~11:00' */
export function slotLabel(start: number, end: number): string {
  const a = new Date(start + OFF);
  const b = new Date(end + OFF);
  return `${pad(a.getUTCMonth() + 1)}/${pad(a.getUTCDate())}(${WEEK[a.getUTCDay()]}) ${pad(a.getUTCHours())}:${pad(a.getUTCMinutes())}~${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}`;
}

const PREFERRED = [10, 14, 16, 9, 11, 15, 13, 17];
const DAY_START = 9;
const DAY_END = 18;
const LUNCH = [12, 13];

/** 앞으로 opts.days(기본 7)일 안에서 제안할 빈 시간. 못 찾으면 빈 배열. */
export function freeSlots(events: readonly BusyEvent[], now: number, opts: SlotOptions = {}): Slot[] {
  const days = opts.days ?? 7;
  const dur = (opts.durationMin ?? 60) * 60_000;
  const max = opts.max ?? 3;
  const lead = opts.leadMs ?? 2 * HOUR;
  const buf = (opts.bufferMin ?? 30) * 60_000;
  const busy = events
    .filter((e) => e && !e.allDay)
    .map((e) => {
      const s = Date.parse(e.start);
      const en = e.end ? Date.parse(e.end) : NaN;
      return [s, Number.isFinite(en) && en > s ? en : s + HOUR] as const;
    })
    .filter(([s]) => Number.isFinite(s));
  const clash = (s: number, e: number) => busy.some(([bs, be]) => s < be + buf && e > bs - buf);

  // 마닐라 '오늘 0시'(UTC ms).
  const today0 = Math.floor((now + OFF) / DAY) * DAY - OFF;
  const out: Slot[] = [];
  for (let d = 0; d <= days && out.length < max; d++) {
    const day0 = today0 + d * DAY;
    if (new Date(day0 + OFF).getUTCDay() === 0) continue; // 일요일
    for (const h of PREFERRED) {
      const s = day0 + h * HOUR;
      const e = s + dur;
      if (h < DAY_START || e > day0 + DAY_END * HOUR) continue;
      if (s < day0 + LUNCH[1] * HOUR && e > day0 + LUNCH[0] * HOUR) continue;
      if (s < now + lead || clash(s, e)) continue;
      out.push({ start: s, end: e, label: slotLabel(s, e) });
      break; // 하루에 하나
    }
  }
  return out;
}

/** 초안 프롬프트·도구 결과에 넣을 글. */
export function slotsText(slots: readonly Slot[]): string {
  return slots.length ? slots.map((s, i) => `${i + 1}. ${s.label}`).join('\n') : '(앞으로 일주일 안에 비는 시간이 없어요)';
}
