/**
 * 답장 초안에 넣는 회사 자료(순수 계산). 상대가 '입고 마감·다음 배·출항'을 묻거나 '내 화물 언제 와요·어디쯤'을 물으면,
 * Haiku가 "확인하고 말씀드릴게요"만 쓰지 않고 회사 자료로 답하게 한다.
 *  - 일정: Leo-Brain 운송/냉동해운-마감-일정.md 첫 요약(마감 변경 공지가 여기에 정리됨) + 회사 서버 다음 항차(모드별 2개)
 *  - 화물: 그 방 거래처(거래처 연결, 없으면 'KF - 이름 (지역)'에서 이름 — 서버 결과가 그 한 거래처일 때만)의 안 끝난 화물
 * 다른 거래처 화물이 그 방 답장에 섞이지 않게, 화물 자료는 방 번호(R1…)별로 묶어 준다. 금액은 넣지 않는다.
 * React Native 없이 돈다 → tests/draftFacts.test.ts.
 */
import type { Shipment } from './homeSummary';
import type { KfVoyage } from './schedulePlan';
import { sameName } from './waiting';

export type AskKind = 'schedule' | 'cargo';

const SCHEDULE = /마감|입고\s*(일|날|시기|언제|가능)|언제\s*(까지|보내|넣|들어가|출항)|출항|다음\s*(배|차수|항차|선적)|스케줄|선적\s*일|cut\s*-?\s*off|deadline|next\s+(ship|vessel|container)|schedule/i;
const CARGO = /도착|언제\s*(와|오|받|도착|들어와|나와)|어디\s*(쯤|까지)|통관|배송|수령|받을\s*수|eta\b|위치|arriv|deliver|where\s+is|status\s+of/i;

/** 상대 글에서 묻는 것(일정·화물). 둘 다일 수도, 없을 수도. */
export function askKinds(texts: readonly string[]): AskKind[] {
  const t = texts.join('\n');
  const out: AskKind[] = [];
  if (SCHEDULE.test(t)) out.push('schedule');
  if (CARGO.test(t)) out.push('cargo');
  return out;
}

/** 'KF - 이슬기 (세부)', 'KF-대박(세부)' → '이슬기'·'대박'. 회사 방 이름 꼴이 아니면 ''. */
export function nameFromRoom(room: string): string {
  const m = /^\s*kf\s*-\s*([^()]+?)\s*(?:\(|$)/i.exec(String(room ?? ''));
  const n = (m?.[1] ?? '').trim();
  return n.length >= 2 ? n : '';
}

const MODE_KO: Record<string, string> = { FROZEN: '냉동', DRY: '드라이', AIR: '항공' };
const modeKo = (m: string) => MODE_KO[m.toUpperCase()] ?? m;

/** 오늘(YYYY-MM-DD) 이후 출항하는 항차, 모드별 가까운 순 perMode개. */
export function upcomingVoyagesText(voyages: readonly KfVoyage[], today: string, perMode = 2): string {
  const by = new Map<string, KfVoyage[]>();
  for (const v of voyages) {
    if (!v.departure || v.departure < today) continue;
    by.set(v.mode, [...(by.get(v.mode) ?? []), v]);
  }
  const lines: string[] = [];
  for (const [mode, list] of [...by.entries()].sort()) {
    for (const v of list.sort((a, z) => a.departure.localeCompare(z.departure)).slice(0, perMode)) {
      lines.push(`- ${v.code}(${modeKo(mode)}${v.route ? `·${v.route}` : ''}) 출항 ${v.departure}${v.arrival ? ` · 도착 예정 ${v.arrival}` : ''}`);
    }
  }
  return lines.join('\n');
}

const DEADLINE_MAX = 900;
/** 마감 일정 위키에서 맨 위 요약(> 줄)과 '기본 주기' 표만. 머리말(---)은 뺀다. */
export function deadlineSummary(md: string): string {
  const body = String(md ?? '').replace(/^﻿/, '').replace(/^---\n[\s\S]*?\n---\n?/, '');
  // 첫 인용 단락만(빈 줄에서 멈춤). '> [!warning] 확인 필요' 같은 내부 메모 칸은 빼고 그 뒤도 안 본다.
  const lines = body.split('\n');
  const start = lines.findIndex((l) => l.startsWith('>'));
  const quoteLines: string[] = [];
  for (let i = start; start >= 0 && i < lines.length && lines[i].startsWith('>'); i++) {
    const l = lines[i].replace(/^>\s?/, '').trim();
    if (/^\[!/.test(l)) break;
    if (l) quoteLines.push(l);
  }
  const quote = quoteLines.join(' ');
  const cycle = /##\s*기본 주기\n([\s\S]*?)(?:\n##\s|$)/.exec(body)?.[1] ?? '';
  const rows = cycle
    .split('\n')
    .filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l) && !/라인\s*\|\s*주기/.test(l))
    .map((l) =>
      l
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)
        .join(' · '),
    );
  const notes = cycle
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.trim());
  return [quote, ...rows.map((r) => `- ${r}`), ...notes]
    .filter(Boolean)
    .join('\n')
    .replace(/\*\*/g, '')
    .replace(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, '$1')
    // '(2026-12-12, 빨통 방)'처럼 출처로 붙은 다른 방 이름은 고객 답장에 새면 안 된다.
    .replace(/\s*\([^()]*방\)/g, '')
    .slice(0, DEADLINE_MAX);
}

/** 그 거래처 화물 중 안 끝난 것(배송완료 빼고) 최대 max개. 도착 예정은 항차 도착일에서. */
export function cargoLines(shipments: readonly Shipment[], voyages: readonly KfVoyage[], max = 5): string[] {
  const arr = new Map(voyages.map((v) => [v.code, v]));
  return shipments
    .filter((s) => s.status !== '배송완료')
    .slice(0, max)
    .map((s) => {
      const v = arr.get(s.voyageCode.toUpperCase());
      const dep = s.departureDate || v?.departure || '';
      return [
        `- ${s.trackingNo}`,
        s.voyageCode ? `항차 ${s.voyageCode}` : '',
        `상태 ${s.status}${s.daysInStatus != null ? `(${s.daysInStatus}일째)` : ''}`,
        dep ? `출항 ${dep.slice(0, 10)}` : '',
        v?.arrival ? `도착 예정 ${v.arrival}` : '',
        s.items ? `품목 ${s.items.slice(0, 30)}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
    });
}

/**
 * 이름으로 찾은 서버 결과가 '그 한 거래처'일 때만 그 거래처 이름을 돌려준다(다른 거래처 화물이 섞이면 안 쓴다).
 */
export function soleCustomer(shipments: readonly Shipment[], name: string): string {
  const names = [...new Set(shipments.map((s) => s.customer.trim()).filter(Boolean))];
  const hit = names.filter((n) => sameName(n, name));
  return hit.length === 1 && names.length === hit.length ? hit[0] : '';
}

export type RoomCargo = { rid: string; customer: string; lines: string[] };

/** 프롬프트에 넣을 <회사_자료> 묶음. 넣을 게 없으면 ''. */
export function factsBlock(input: { deadline?: string; voyages?: string; cargo?: RoomCargo[]; today: string }): string {
  const parts: string[] = [];
  if (input.deadline?.trim()) parts.push(`[마감 규칙·공지(위키 요약)]\n${input.deadline.trim()}`);
  if (input.voyages?.trim()) parts.push(`[다음 항차(회사 서버, 오늘 ${input.today} 기준)]\n${input.voyages.trim()}`);
  for (const c of input.cargo ?? []) {
    parts.push(`[${c.rid} 방 전용 — 거래처 ${c.customer}의 안 끝난 화물(회사 서버)]\n${c.lines.length ? c.lines.join('\n') : '- 안 끝난 화물 없음'}`);
  }
  return parts.length ? `<회사_자료>\n${parts.join('\n\n')}\n</회사_자료>` : '';
}
