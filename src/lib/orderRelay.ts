/**
 * 정기 주문 전달: 정해진 요일에 한 카톡 방(예: 킹스푸드)에 올라오는 주문 글을 읽어, 품목·수량만 정리해 다른 방
 * (예: 서울우유 김포대리점)으로 보낸다. 순수 계산 — 메시지 읽기·AI·보내기·저장은 orderRelayTask.ts.
 *
 * - 주문이 표 사진(거래처별 칸 + TOTAL)으로 오면 사진을 읽어 품목별 TOTAL만 보낸다. 칸 합이 TOTAL과 다르면 '확인 필요'.
 * - 글로 오면 AI는 품목·수량만 뽑는다. 뽑은 수량 숫자가 원문에 그대로 없으면 '확인 필요'로 표시하고 절대 바로 보내지 않는다.
 * - 주문 글이 다 올라왔는지 보려고, 그 방의 마지막 메시지가 20분 지난 뒤에 정리한다(추가·수정 글까지 반영).
 * - 한 주에 한 번만(마닐라 기준 그 요일).
 */
import { roomKey } from './roomMatch';

export type OrderRelay = {
  id: string;
  on: boolean;
  /** 주문 글이 올라오는 방(이름 일부여도 됨). */
  from: string;
  /** 정리해 보낼 방. */
  to: string;
  /** 0=일 … 6=토(마닐라). */
  weekday: number;
  /** 무슨 주문인지(글 머리·AI 안내에 씀). */
  label: string;
  /** confirm = 결재함 초안(사장님이 보내기), auto = 원문과 수량이 다 맞으면 바로 보냄(사무실 PC 카톡 → 휴대폰 답장). */
  mode: 'confirm' | 'auto';
};

/** 사장님이 부탁한 것: 월요일 킹스푸드 우유 주문표 → 서울우유-김포대리점, 자동으로(칸 합·TOTAL이 다 맞을 때만 — 아니면 결재함). */
export const PRESET_RELAY: OrderRelay = { id: 'kings-milk', on: true, from: '킹스푸드', to: '서울우유-김포대리점', weekday: 1, label: '우유 주문', mode: 'auto' };
export const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
export const SETTLE_MS = 20 * 60_000;
const OFF = 8 * 3600_000;

export function parseRelays(raw: unknown): OrderRelay[] {
  if (!Array.isArray(raw)) return [PRESET_RELAY];
  const one = (v: unknown, n = 60) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  return raw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => ({
      id: one(x.id, 40) || `r${Math.random().toString(36).slice(2, 8)}`,
      on: x.on !== false,
      from: one(x.from),
      to: one(x.to),
      weekday: Number.isInteger(x.weekday) && (x.weekday as number) >= 0 && (x.weekday as number) <= 6 ? (x.weekday as number) : 1,
      label: one(x.label, 30) || '주문',
      mode: x.mode === 'auto' ? ('auto' as const) : ('confirm' as const),
    }))
    .filter((r) => r.from.length >= 2 && r.to.length >= 2);
}

const manila = (now: number) => new Date(now + OFF);
/** 마닐라 날짜 YYYY-MM-DD(그 주에 한 번 했는지 적는 열쇠). */
export const manilaYmd = (now: number) => manila(now).toISOString().slice(0, 10);
/** 그 요일 마닐라 0시(이때부터 올라온 글만 본다 — 전날 밤 6시간도 함께). */
export const dayStart = (now: number) => Date.parse(`${manilaYmd(now)}T00:00:00+08:00`) - 6 * 3600_000;

/** 오늘이 그 요일의 업무 시간(마닐라 8~20시)인지. */
export function isDue(r: OrderRelay, now: number): boolean {
  const d = manila(now);
  const h = d.getUTCHours();
  return r.on && d.getUTCDay() === r.weekday && h >= 8 && h < 20;
}

export type Msg = { time: number; conversation: string; sender: string; text: string };

/** 그 방 메시지만(방 이름 일부 일치, 공백·기호 무시). 정리해 보낼 방의 글은 뺀다. */
export function roomMessages<T extends Msg>(msgs: readonly T[], r: Pick<OrderRelay, 'from' | 'to'>): T[] {
  const f = roomKey(r.from);
  const t = roomKey(r.to);
  return msgs
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .filter((m) => {
      const c = roomKey(m.conversation);
      return c.includes(f) && !(t && c.includes(t));
    })
    .sort((a, b) => a.time - b.time);
}

/** 마지막 메시지가 SETTLE_MS 지났는지(주문 글이 다 올라왔는지). */
export const settled = (msgs: readonly Msg[], now: number) => msgs.length > 0 && now - msgs[msgs.length - 1].time >= SETTLE_MS;

export type OrderItem = { name: string; qty: number; unit: string };

/** AI 답(JSON) → 품목. 이름·수량이 없거나 이상한 것은 버린다. */
export function parseOrder(raw: string): OrderItem[] {
  const m = /\{[\s\S]*\}|\[[\s\S]*\]/.exec(raw ?? '');
  if (!m) return [];
  try {
    const v = JSON.parse(m[0]) as unknown;
    const arr = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { items?: unknown }).items) ? (v as { items: unknown[] }).items : [];
    const one = (x: unknown, n: number) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    return arr
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x) => ({ name: one(x.name, 40), qty: Number(x.qty), unit: one(x.unit, 8) || '개' }))
      .filter((x) => x.name && Number.isFinite(x.qty) && x.qty > 0 && x.qty <= 100000);
  } catch {
    return [];
  }
}

/** 원문에 그 수량 숫자가 그대로 있는지(AI가 숫자를 지어내지 않았는지). 없는 품목을 돌려준다. */
export function unverified(items: readonly OrderItem[], source: string): OrderItem[] {
  const nums = new Set((String(source ?? '').replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))));
  return items.filter((it) => !nums.has(String(it.qty)));
}

/** 받는 방에 보낼 글(수량만). */
export function orderText(r: Pick<OrderRelay, 'from' | 'label'>, items: readonly OrderItem[], now: number): string {
  const d = manila(now);
  const head = `안녕하세요. ${r.from} ${r.label} 전달드립니다 (${d.getUTCMonth() + 1}/${d.getUTCDate()} ${WEEKDAY[d.getUTCDay()]}).`;
  const lines = items.map((it) => `- ${it.name} ${it.qty}${it.unit}`);
  return `${head}\n\n${lines.join('\n')}\n\n확인 부탁드립니다. 감사합니다.`;
}

export const orderSystem = (r: Pick<OrderRelay, 'from' | 'label'>) => `너는 주문 정리 비서다. "${r.from}" 카톡 방 메시지에서 이번 ${r.label}의 품목과 수량만 뽑아 JSON으로 낸다.
- 출력: {"items":[{"name":"품목 이름 원문 그대로(용량 포함)","qty":숫자,"unit":"개|박스|팩|병 등 원문 단위, 없으면 개"}]}
- 나중 메시지가 앞 주문을 고치거나 더하면(예: "우유 5개 추가요", "저지방은 빼 주세요") 최종 수량으로 반영한다.
- 가격·금액·인사·잡담은 넣지 않는다. 수량은 원문의 숫자 그대로 쓰고 지어내지 않는다. 주문이 없으면 {"items":[]}.
- JSON만 출력.`;

// ───────────── 표 사진(선주문 내역) ─────────────
export type TableRow = { name: string; cells: number[]; total: number | null };
export type OrderTable = { title: string; rows: TableRow[] };

export const tableSystem = (r: Pick<OrderRelay, 'from' | 'label'>) => `너는 주문표 읽기 비서다. "${r.from}"에서 온 ${r.label} 표 사진을 읽어 JSON으로 낸다.
- 표: 맨 왼쪽 칸이 품목(목록), 가운데 칸들이 거래처별 수량, 맨 오른쪽이 TOTAL(합계).
- 출력: {"title":"표 위 제목 그대로(예: 12월17일 선주문 내역), 없으면 빈칸","rows":[{"name":"품목 이름 그대로","cells":[가운데 거래처 칸의 숫자들, 빈칸은 넣지 않음],"total":TOTAL 칸 숫자(없으면 null)}]}
- 숫자는 보이는 그대로. 흐리거나 안 보이면 지어내지 말고 그 칸은 빼고, 그 품목은 total을 null로.
- 주문표가 아닌 사진이면 {"title":"","rows":[]}. JSON만 출력.`;

/** AI 답 → 표. 이름 없는 줄은 버린다. */
export function parseTable(raw: string): OrderTable {
  const m = /\{[\s\S]*\}/.exec(raw ?? '');
  if (!m) return { title: '', rows: [] };
  try {
    const v = JSON.parse(m[0]) as { title?: unknown; rows?: unknown };
    const one = (x: unknown, n: number) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const num = (x: unknown) => (x === null || x === undefined || x === '' ? null : Number(String(x).replace(/,/g, '')));
    const rows = (Array.isArray(v.rows) ? v.rows : [])
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x) => {
        const total = num(x.total);
        return {
          name: one(x.name, 40),
          cells: (Array.isArray(x.cells) ? x.cells : []).map(num).filter((n): n is number => n != null && Number.isFinite(n) && n > 0),
          total: total != null && Number.isFinite(total) && total >= 0 ? total : null,
        };
      })
      .filter((x) => x.name && (x.total != null || x.cells.length));
    return { title: one(v.title, 40), rows };
  } catch {
    return { title: '', rows: [] };
  }
}

/** 칸 합과 TOTAL이 다르거나 TOTAL을 못 읽은 줄(사장님 확인 필요). */
export function tableProblems(rows: readonly TableRow[]): string[] {
  return rows.flatMap((r) => {
    const sum = r.cells.reduce((a, b) => a + b, 0);
    if (r.total == null) return [`${r.name}: TOTAL을 못 읽음(칸 합 ${sum})`];
    if (r.cells.length && sum !== r.total) return [`${r.name}: 칸 합 ${sum} ≠ TOTAL ${r.total}`];
    return [];
  });
}

/** 받는 방에 보낼 글: 품목별 총수량만. TOTAL을 못 읽은 줄은 칸 합으로(확인 필요에 이미 걸림). */
export function totalsText(r: Pick<OrderRelay, 'from' | 'label'>, t: OrderTable, now: number): string {
  const d = new Date(now + OFF);
  const head = t.title ? `안녕하세요. ${t.title} 총수량 전달드립니다.` : `안녕하세요. ${r.from} ${r.label} 총수량 전달드립니다 (${d.getUTCMonth() + 1}/${d.getUTCDate()} ${WEEKDAY[d.getUTCDay()]}).`;
  const lines = t.rows.map((x) => `- ${x.name} ${x.total ?? x.cells.reduce((a, b) => a + b, 0)}`);
  return `${head}\n\n${lines.join('\n')}\n\n확인 부탁드립니다. 감사합니다.`;
}

/** 카톡 PC 가 받은 파일 이름 KakaoTalk_YYYYMMDD_HHMMSSmmm = 보낸 시각(사무실 PC 시계, 한국 시간). 아니면 null. */
export function kakaoNameTime(name: string): number | null {
  const m = /KakaoTalk_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/.exec(name);
  if (!m) return null;
  const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`);
  return Number.isFinite(t) ? t : null;
}

/** 못 찾았다고 알릴 때: 한국 11시 = 마닐라 10시(사무실 PC 도우미가 사진을 보는 시간 08~11시가 끝남). */
export const LATE_HOUR_MANILA = 10;
export const isLate = (now: number) => new Date(now + OFF).getUTCHours() >= LATE_HOUR_MANILA;
