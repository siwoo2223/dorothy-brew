// 약속 잡기 대행의 캘린더 읽기 쪽: 구글 캘린더에서 앞으로 일주일 일정을 받아 빈 시간(freeSlots)을 고른다.
// 초안 쓰기(followupDraft·waitingTask)와 free_slots 도구가 같이 쓴다. 연결 안 됨·실패·느림이면 null — 그때는
// 빈 시간 없이 평소처럼 초안을 쓴다(지어낸 시간을 제안하지 않게).
import * as google from './google';
import { asksForTime, freeSlots, slotsText, type Slot, type SlotOptions } from './freeSlots';

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

/** 캘린더 기준 빈 시간. 캘린더를 못 읽으면(일부 계정 실패 포함) null. */
export async function calendarFreeSlots(now: number, opts: SlotOptions = {}): Promise<Slot[] | null> {
  if (!(await google.connectedEmails().catch(() => [] as string[])).length) return null;
  const days = opts.days ?? 7;
  const got = await within(google.listEventsDetailed(new Date(now), new Date(now + (days + 1) * 86_400_000), 100), 8000, null);
  if (!got || got.failed.length) return null;
  return freeSlots(got.events, now, opts);
}

/** 상대 최근 말 중 일정 문의가 있으면 초안 프롬프트에 넣을 빈 시간 글, 아니면 ''. */
export async function slotsForDraft(texts: readonly string[], now: number): Promise<string> {
  if (!texts.some((t) => asksForTime(t))) return '';
  const slots = await calendarFreeSlots(now).catch(() => null);
  return slots?.length ? slotsText(slots) : '';
}
