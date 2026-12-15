/**
 * 어긋난 숫자 찾기 (2026-12-16).
 *
 * 요청 - 영상(카톡 지옥) 보고 "가능해? 그러면 진행해줘": 같은 화물을 두고 방마다 숫자가 다르게 오가는 사고
 * (고객방엔 15박스·금요일, 한국지사엔 12박스·월요일)를 손해 나기 전에 잡는다.
 *
 * 순수 계산만: 메시지들 → 화물 키(FROZEN17·DRY35·차수 17 …)별로 박스·CBM·kg·날짜를 뽑고,
 * 같은 키·같은 항목인데 서로 다른 방에서 다른 값이 나오면 '어긋남'으로 올린다.
 * 같은 방에서 값이 바뀐 것은 '변경'(정정일 수 있음)으로 따로 둔다.
 * 판단(진짜 사고인지, 회사 서버 값은 무엇인지)은 도로시·물류운영팀이 회사 자료와 맞춰 본다.
 * 테스트: tests/mismatch.test.ts
 */

export type ChatMsg = { time: number; app: string; room: string; sender?: string; text: string };

export type Field = 'box' | 'cbm' | 'kg' | 'date';

export type Mention = {
  key: string;
  field: Field;
  value: string;
  room: string;
  app: string;
  time: number;
  text: string;
};

export const FIELD_LABEL: Record<Field, string> = { box: '박스', cbm: 'CBM', kg: 'kg', date: '날짜' };

const TYPE_ALIASES: [RegExp, string][] = [
  [/^(frozen|froz|frz|냉동)$/i, 'FROZEN'],
  [/^(dry|드라이|상온)$/i, 'DRY'],
  [/^(chill|chilled|냉장)$/i, 'CHILL'],
  [/^(air|항공)$/i, 'AIR'],
];

function typeName(word: string): string | null {
  for (const [re, name] of TYPE_ALIASES) if (re.test(word)) return name;
  return null;
}

/** 글 속 화물 키: 'FROZEN 17'·'FROZEN-17'·'냉동 17차'·'드라이35차' → FROZEN17·DRY35. 종류 없이 '17차'만 있으면 '17차'. */
export function shipmentKeys(text: string): string[] {
  const keys = new Set<string>();
  const t = String(text ?? '');
  const typed = /(frozen|froz|frz|dry|chill(?:ed)?|air|냉동|드라이|상온|냉장|항공)\s*[-#]?\s*(\d{1,3})\s*(?:차|항차)?(?!\d)/gi;
  let m: RegExpExecArray | null;
  const covered: [number, number][] = [];
  while ((m = typed.exec(t))) {
    const name = typeName(m[1]);
    if (name) {
      keys.add(`${name}${Number(m[2])}`);
      covered.push([m.index, m.index + m[0].length]);
    }
  }
  const bare = /(?<![\d.])(\d{1,3})\s*(?:차수|항차|차)(?![가-힣])/g;
  while ((m = bare.exec(t))) {
    const at = m.index;
    if (covered.some(([a, b]) => at >= a && at < b)) continue;
    keys.add(`${Number(m[1])}차`);
  }
  return [...keys];
}

function num(s: string): number {
  return Number(String(s).replace(/,/g, ''));
}

/** 글 속 숫자 사실: 박스·CBM·kg·날짜(12/19·12월 19일 → MM-DD; 3.2 같은 소수와 헷갈려 점(.)은 날짜로 안 봄). 같은 항목이 여러 번 나오면 모두. */
export function facts(text: string): { field: Field; value: string }[] {
  const t = String(text ?? '');
  const out: { field: Field; value: string }[] = [];
  let m: RegExpExecArray | null;
  const box = /(\d{1,4})\s*(?:박스|box(?:es)?|ctns?|cartons?|카톤)(?![a-z])/gi;
  while ((m = box.exec(t))) out.push({ field: 'box', value: String(num(m[1])) });
  const cbm = /(\d{1,3}(?:\.\d{1,3})?)\s*(?:cbm|씨비엠|㎥|m3)(?![a-z])/gi;
  while ((m = cbm.exec(t))) out.push({ field: 'cbm', value: String(Number(num(m[1]).toFixed(3))) });
  const kg = /(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.\d+)?\s*(?:kg|kgs|키로|킬로)(?![a-z])/gi;
  while ((m = kg.exec(t))) out.push({ field: 'kg', value: String(num(m[1])) });
  const date = /(?<![\d/.])(1[0-2]|0?[1-9])\s*(?:\/|월\s*)(3[01]|[12]\d|0?[1-9])(?:\s*일)?(?![\d/.])/g;
  while ((m = date.exec(t))) out.push({ field: 'date', value: `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` });
  return out;
}

/** 메시지들 → 키가 있는 글의 숫자 사실(키 × 사실). 한 글에 키가 둘 이상이면 어느 키 숫자인지 몰라서 뺀다. */
export function mentions(msgs: ChatMsg[]): Mention[] {
  const out: Mention[] = [];
  for (const msg of msgs) {
    const keys = shipmentKeys(msg.text);
    if (keys.length !== 1) continue;
    for (const f of facts(msg.text)) {
      out.push({ key: keys[0], field: f.field, value: f.value, room: msg.room, app: msg.app, time: msg.time, text: msg.text });
    }
  }
  return out;
}

export type Conflict = {
  key: string;
  field: Field;
  /** 'rooms' = 서로 다른 방에서 다른 값(사고 가능성 큼), 'changed' = 같은 방 안에서 값이 바뀜(정정일 수 있음). */
  kind: 'rooms' | 'changed';
  values: { value: string; room: string; app: string; time: number; text: string }[];
};

/** 같은 키·같은 항목에서 값이 갈리는 것. 방 사이 어긋남이 먼저, 최근 것이 먼저. */
export function findConflicts(ms: Mention[]): Conflict[] {
  const groups = new Map<string, Mention[]>();
  for (const m of ms) {
    const k = `${m.key}|${m.field}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  const out: Conflict[] = [];
  for (const list of groups.values()) {
    const distinct = new Set(list.map((m) => m.value));
    if (distinct.size < 2) continue;
    // 방마다 가장 최근 값만 남긴다(같은 방 안의 옛 값은 정정됐을 수 있음).
    const latestByRoom = new Map<string, Mention>();
    for (const m of [...list].sort((a, b) => a.time - b.time)) latestByRoom.set(`${m.app}|${m.room}`, m);
    const roomValues = new Set([...latestByRoom.values()].map((m) => m.value));
    const kind: Conflict['kind'] = roomValues.size >= 2 ? 'rooms' : 'changed';
    const shown = kind === 'rooms' ? [...latestByRoom.values()] : [...list].sort((a, b) => a.time - b.time);
    out.push({
      key: list[0].key,
      field: list[0].field,
      kind,
      values: shown.map((m) => ({ value: m.value, room: m.room, app: m.app, time: m.time, text: m.text })),
    });
  }
  const latest = (c: Conflict) => Math.max(...c.values.map((v) => v.time));
  return out.sort((a, b) => (a.kind === b.kind ? latest(b) - latest(a) : a.kind === 'rooms' ? -1 : 1));
}

function when(ms: number): string {
  const d = new Date(ms + 8 * 3_600_000); // 마닐라
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function fmtValue(field: Field, v: string): string {
  if (field === 'date') {
    const [mm, dd] = v.split('-');
    return `${Number(mm)}/${Number(dd)}`;
  }
  return `${v}${field === 'box' ? '박스' : field === 'cbm' ? ' CBM' : 'kg'}`;
}

/** 도구 결과 글. 숫자 원문 한 줄씩 근거로 붙인다(길면 자름). */
export function formatConflicts(cs: Conflict[], scanned: number, max = 20): string {
  if (!cs.length) return `최근 메시지 ${scanned}개에서 같은 화물(차수)인데 방마다 다른 숫자는 찾지 못했어요. (화물 번호·차수가 적힌 글만 비교해요)`;
  const lines: string[] = [`최근 메시지 ${scanned}개에서 어긋난 숫자 ${cs.length}건:`];
  for (const c of cs.slice(0, max)) {
    const head = c.kind === 'rooms' ? '⚠️ 방마다 다름' : '✏️ 같은 방에서 바뀜';
    lines.push(`\n${head} · ${c.key} ${FIELD_LABEL[c.field]}`);
    for (const v of c.values.slice(0, 6)) {
      lines.push(`- ${fmtValue(c.field, v.value)} — ${v.room}(${v.app}) ${when(v.time)}: "${v.text.replace(/\s+/g, ' ').slice(0, 90)}"`);
    }
  }
  if (cs.length > max) lines.push(`\n…외 ${cs.length - max}건`);
  lines.push('\n다음: 회사 서버(company_lookup·company_shipments)에 입력된 값과 맞춰 보고, 어느 쪽이 맞는지 확인할 사람(방)을 적을 것. 글자 인식(PC) 글은 숫자가 틀릴 수 있음.');
  return lines.join('\n');
}
