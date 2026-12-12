/**
 * 거래처 연결: 거래처(회사 서버 이름) ↔ 카톡 방·메일·전화를 사장님이 한 번 확정해 두는 표(순수 계산 — 저장은 customerLinkStore.ts).
 * 확정해 두면 미수 독촉·거래처 한 장·도로시 답장이 이름 짐작 없이 그 방을 쓴다. 확정 전에는 비슷한 방을 '후보'로만 보여 준다.
 */
import { matchRoom, roomKey } from './roomMatch';
import { sameName } from './waiting';

export type CustomerLink = {
  /** 회사 서버의 거래처 이름(한글). 같은 거래처를 다시 찾는 열쇠. */
  customer: string;
  customerId?: number;
  nameEn?: string;
  kakaoRooms: string[];
  emails: string[];
  phones: string[];
  /** 담당자 이름 등 한 줄 메모. */
  note?: string;
  updatedAt: string;
};

export type CustomerRef = { name: string; nameEn?: string; customerId?: number };

const uniq = (xs: readonly string[]) => [...new Set(xs.map((x) => String(x ?? '').trim()).filter(Boolean))];

/** 저장된 값 읽기(깨진 항목은 버림). */
export function parseLinks(v: unknown): CustomerLink[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { customer?: unknown }).customer === 'string')
    .map((x) => ({
      customer: String(x.customer).trim(),
      ...(Number.isFinite(Number(x.customerId)) && x.customerId != null ? { customerId: Number(x.customerId) } : {}),
      ...(typeof x.nameEn === 'string' && x.nameEn.trim() ? { nameEn: x.nameEn.trim() } : {}),
      kakaoRooms: uniq(Array.isArray(x.kakaoRooms) ? (x.kakaoRooms as string[]) : []),
      emails: uniq((Array.isArray(x.emails) ? (x.emails as string[]) : []).map((e) => String(e ?? '').toLowerCase())),
      phones: uniq(Array.isArray(x.phones) ? (x.phones as string[]) : []),
      ...(typeof x.note === 'string' && x.note.trim() ? { note: x.note.trim().slice(0, 120) } : {}),
      updatedAt: typeof x.updatedAt === 'string' ? x.updatedAt : '',
    }))
    .filter((x) => x.customer);
}

/**
 * 이름(거래처·사람·방 이름 무엇이든)으로 연결 찾기. 순서: customerId → 거래처 이름(한/영) → 연결된 방 이름.
 * 못 찾으면 null.
 */
export function linkFor(links: readonly CustomerLink[], q: string | CustomerRef): CustomerLink | null {
  const ref: CustomerRef = typeof q === 'string' ? { name: q } : q;
  if (ref.customerId != null) {
    const byId = links.find((l) => l.customerId === ref.customerId);
    if (byId) return byId;
  }
  const names = [ref.name, ref.nameEn].map((s) => String(s ?? '').trim()).filter((s) => s.length >= 2);
  if (!names.length) return null;
  const k = names.map(roomKey);
  return (
    links.find((l) => k.includes(roomKey(l.customer)) || (l.nameEn && k.includes(roomKey(l.nameEn)))) ??
    links.find((l) => names.some((n) => sameName(l.customer, n) || (l.nameEn ? sameName(l.nameEn, n) : false))) ??
    links.find((l) => l.kakaoRooms.some((r) => k.includes(roomKey(r)))) ??
    null
  );
}

/** 연결 하나를 넣거나 고친다(같은 거래처면 합침, 빈 연결은 지움). */
export function upsertLink(links: readonly CustomerLink[], next: Omit<CustomerLink, 'updatedAt'>, now = new Date().toISOString()): CustomerLink[] {
  const clean: CustomerLink = parseLinks([{ ...next, updatedAt: now }])[0];
  const rest = links.filter((l) => roomKey(l.customer) !== roomKey(next.customer) && !(next.customerId != null && l.customerId === next.customerId));
  if (!clean || (!clean.kakaoRooms.length && !clean.emails.length && !clean.phones.length && !clean.note)) return rest;
  return [...rest, clean].sort((a, b) => a.customer.localeCompare(b.customer, 'ko'));
}

/** 아직 연결 안 된 방 중 이 거래처와 비슷한 방 후보(가까운 순, 최대 max). 이미 다른 거래처에 연결된 방은 뺀다. */
export function suggestRooms(c: CustomerRef, rooms: readonly string[], links: readonly CustomerLink[], max = 3): string[] {
  const taken = new Set(links.flatMap((l) => l.kakaoRooms.map(roomKey)));
  const free = uniq(rooms).filter((r) => !taken.has(roomKey(r)));
  const out: string[] = [];
  for (const n of [c.name, c.nameEn].map((s) => String(s ?? '').trim()).filter((s) => s.length >= 2)) {
    const m = matchRoom(free, n, max);
    for (const r of [...(m.exact ? [m.exact] : []), ...free.filter((r) => sameName(r, n)), ...m.candidates]) if (!out.includes(r)) out.push(r);
  }
  return out.slice(0, max);
}

/** 거래처의 카톡 방: 확정된 방이 있으면 그것만(첫 번째가 대표), 없으면 빈 배열(짐작은 부르는 쪽이). */
export function linkedRooms(links: readonly CustomerLink[], c: CustomerRef): string[] {
  return linkFor(links, c)?.kakaoRooms ?? [];
}

/** 도로시 도구 결과용 한 덩어리 글. */
export function linkText(l: CustomerLink | null, name: string): string {
  if (!l) return `"${name}"은(는) 아직 연결된 연락처가 없어요(거래처 연결 화면에서 확정 전 — 방 이름을 짐작하지 말고 사장님께 확인).`;
  return [
    `거래처: ${l.customer}${l.nameEn ? ` (${l.nameEn})` : ''}`,
    `카톡 방: ${l.kakaoRooms.join(', ') || '없음'}`,
    `메일: ${l.emails.join(', ') || '없음'}`,
    `전화: ${l.phones.join(', ') || '없음'}`,
    l.note ? `메모: ${l.note}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
