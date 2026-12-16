/**
 * 팀 정기 업무(순수 계산): 팀 업무 지침서의 '언제' 칸(매일 아침·매주 월·월말…)을 도로시가 때맞춰 팀원에게 시킨다.
 * 시간은 모두 마닐라 기준. 팀마다 사장님이 켠 것만 돈다(기본은 모두 꺼짐 — 한 번 돌 때마다 AI 사용료가 든다).
 * 실행은 teamRoutineTask.ts(앱이 앞에 있을 때), 화면은 app/team.tsx. React Native 없이 돈다 → tests/teamRoutine.test.ts.
 */
import type { TeamMemberId } from './team';

export type RoutineWhen =
  | { kind: 'daily'; hour: number; /** 도는 요일(0=일). 없으면 매일. */ days?: readonly number[] }
  | { kind: 'weekly'; weekday: number; hour: number }
  | { kind: 'monthEnd'; hour: number };

export type Routine = {
  id: string;
  team: TeamMemberId;
  label: string;
  when: RoutineWhen;
  task: string;
  /** 있으면 AI 팀원을 부르지 않고 코드가 파일을 만든다(사용료 없음, 숫자를 옮겨 적지 않음). */
  file?: 'purchaseList';
};

const MON_SAT = [1, 2, 3, 4, 5, 6] as const;

/** 지침서(Leo-Brain wiki/팀/…)의 '언제' 칸 그대로. 지침을 고치면 여기도 같이 고친다. */
export const ROUTINES: readonly Routine[] = [
  {
    id: 'logistics-morning',
    team: 'logistics',
    label: '아침 화물 점검',
    when: { kind: 'daily', hour: 8, days: MON_SAT },
    task: '매일 아침 점검: 오늘·내일 마감, 통관 대기, 7일 넘게 멈춘 화물, 도착했는데 배송 안 된 화물, 이번 주 도착 예정(ETA), 화주 미상 입고, 보관료 시작 화물(도착 후 1주), 미수 있는 배송 예정 건(돈 안 받았는데 나갈 화물). 화주 미상은 unidentified_match로 본다. 7일 넘게 멈춘 화물은 전체 건수만 쓰지 말고 company_aggregate(shipments, status와 voyage_id로 묶기)로 항차별로 나눠, 이미 배송이 끝났는데 상태만 안 바뀐 것으로 보이는 옛 항차와 진짜 막힌 최근 항차를 따로 적는다(추정이면 추정이라고).',
  },
  {
    id: 'finance-weekly',
    team: 'finance',
    label: '주간 미수 정리',
    when: { kind: 'weekly', weekday: 1, hour: 9 },
    task: '매주 월 미수 정리: 미수금 목록(오래된 순, ₱·₩ 따로), 배송 완료 후 7일 지난 미수와 거래처별 재촉 문구 초안. 배송 완료일은 company_rows(shipments)의 status가 배송완료인 화물의 status_changed_at으로 본다(company_receivables의 경과일은 창고 도착일 기준이라 다름).',
  },
  {
    id: 'finance-monthend',
    team: 'finance',
    label: '월말 결산 준비',
    when: { kind: 'monthEnd', hour: 15 },
    task: '월말 결산 준비: 미지급 정리, 항차 미지정 지출, 결산 전에 사장님이 확인할 것.',
  },
  {
    id: 'sales-prospects',
    team: 'sales',
    label: '새 잠재 고객 5곳',
    when: { kind: 'weekly', weekday: 2, hour: 10 },
    task: '매주 화: 새 잠재 고객 5곳(회사·업종·왜 맞는지·연락 경로)과 곳마다 첫 연락 초안(보내지 않음).',
  },
  {
    id: 'sales-churn',
    team: 'sales',
    label: '이탈 위험·답 없는 제안',
    when: { kind: 'weekly', weekday: 5, hour: 10 },
    task: '매주 금: 이탈 위험 고객의 변화(최근 물량·연락이 줄어든 곳), 답이 없는 제안·견적.',
  },
  {
    id: 'kingsfood-evening',
    team: 'kingsfood',
    label: '저녁 주문 정리',
    when: { kind: 'daily', hour: 18, days: MON_SAT },
    task: '매일 저녁: 오늘 들어온 주문, 품절로 못 받은 주문, 배송 문제. 주문은 read_messages로 카톡을, 품절 여부는 kings_stock(query)으로 확인한다.',
  },
  {
    id: 'kingsfood-weekly',
    team: 'kingsfood',
    label: '품절·유통기한 임박',
    when: { kind: 'weekly', weekday: 1, hour: 10 },
    task: '매주 kings_stock으로: 유통기한 임박 품목, 목록에서 빠진(품절로 보이는) 품목, 한 박스 이하로 남은 품목, 단가가 크게 바뀐 품목. 재고 파일 날짜를 첫머리에 적고 3일 넘은 자료면 임과장에게 최신 파일을 부탁할 초안을 붙인다.',
  },
  {
    id: 'purchasing-weekly',
    team: 'purchasing',
    label: '재구매 점검',
    when: { kind: 'weekly', weekday: 1, hour: 9 },
    task: '매주 월 재구매 점검(purchase_insight로): 14일 안에 다시 살 때가 된 품목(다음 구매 예상일·근거), 품목마다 실을 항차 추천(마감·도착일), 지난번보다 단가가 10% 넘게 바뀐 품목(₩·₱ 따로). 매입 등록·발주·송금은 하지 않음.',
  },
  {
    id: 'purchasing-daily',
    team: 'purchasing',
    label: '구매 목록·주기 파일',
    when: { kind: 'daily', hour: 8 },
    task: '매일 아침: 회사 장부의 매입을 새로 읽어 구매 목록(구매일·수량·항차·구매가·물류비·판매가)과 구매 주기를 엑셀로 만들어 이 방에 올린다.',
    file: 'purchaseList',
  },
  {
    id: 'life-morning',
    team: 'life',
    label: '아침 일정·할 일',
    when: { kind: 'daily', hour: 7 },
    task: '매일 아침: 오늘 일정, 오늘 할 일, 이번 주 마감(개인 일만).',
  },
  {
    id: 'invest-night',
    team: 'invest',
    label: '밤 BTC 요약',
    when: { kind: 'daily', hour: 21 },
    task: '매일 밤: BTC 요약(coin_price로 확인한 값과 시각만: 추세·삼중 스토캐스틱·거래량), 다음 날 볼 구간. 매매 권유는 하지 않음.',
  },
  {
    id: 'content-weekly',
    team: 'content',
    label: '이번 주 블로그 주제',
    when: { kind: 'weekly', weekday: 1, hour: 10 },
    task: '매주 월: 이번 주 블로그 주제 3개(검색 이유·키워드), 지난주 글 중 반응 좋은 것.',
  },
];

export const routinesOf = (team: TeamMemberId) => ROUTINES.filter((r) => r.team === team);
export const routineById = (id: string) => ROUTINES.find((r) => r.id === id) ?? null;

/** 앱을 한 번 열 때 돌리는 최대 개수(나머지는 다음에). */
export const MAX_PER_RUN = 2;
const OFF = 8 * 3600_000;
const DAY = 86_400_000;
const WD = ['일', '월', '화', '수', '목', '금', '토'];

/** '매일 8시', '월~토 18시', '매주 월 9시', '월말 15시'. */
export function whenLabel(w: RoutineWhen): string {
  if (w.kind === 'weekly') return `매주 ${WD[w.weekday]} ${w.hour}시`;
  if (w.kind === 'monthEnd') return `월말 ${w.hour}시`;
  const d = w.days ?? [];
  if (!d.length || d.length === 7) return `매일 ${w.hour}시`;
  if (d.length === 6 && !d.includes(0)) return `월~토 ${w.hour}시`;
  return `${d.map((x) => WD[x]).join('·')} ${w.hour}시`;
}

/** 오늘(마닐라) 이 업무를 할 시각(ms). 오늘 할 날이 아니면 null. */
export function slotToday(w: RoutineWhen, now: number): number | null {
  const m = new Date(now + OFF); // 마닐라 시각을 UTC 칸으로 읽는다
  const dayStart = Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), m.getUTCDate()) - OFF;
  const wd = m.getUTCDay();
  if (w.kind === 'daily' && w.days?.length && !w.days.includes(wd)) return null;
  if (w.kind === 'weekly' && w.weekday !== wd) return null;
  if (w.kind === 'monthEnd') {
    const tomorrow = new Date(now + OFF + DAY);
    if (tomorrow.getUTCMonth() === m.getUTCMonth()) return null; // 오늘이 그 달 마지막 날이 아님
  }
  return dayStart + w.hour * 3600_000;
}

/**
 * 지금 돌릴 업무: 켜져 있고, 오늘 할 시각이 지났고, 그 시각 뒤로 아직 안 돌았던 것. 오늘이 지나면 건너뛴다
 * (어제 아침 점검을 오늘 밤에 돌리지 않는다). 이른 시각 것부터 max개.
 */
export function dueRoutines(now: number, on: Record<string, boolean>, last: Record<string, number>, max = MAX_PER_RUN): Routine[] {
  return ROUTINES.map((r) => ({ r, slot: on[r.id] ? slotToday(r.when, now) : null }))
    .filter((x): x is { r: Routine; slot: number } => x.slot != null && now >= x.slot && (last[x.r.id] ?? 0) < x.slot)
    .sort((a, z) => a.slot - z.slot)
    .slice(0, max)
    .map((x) => x.r);
}

/** 저장된 켜짐 표(모르는 id·참이 아닌 값은 버림). */
export function parseRoutineOn(v: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (x === true && routineById(k)) out[k] = true;
  return out;
}

/** 팀원에게 주는 일(지침의 보고 형식대로, 할 것 없으면 한 줄). */
export function routineTask(r: Routine, now: number): string {
  const d = new Date(now + OFF);
  const day = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}(${WD[d.getUTCDay()]})`;
  return [
    `[정기 업무 · ${r.label} · ${whenLabel(r.when)}] 오늘은 ${day}, 마닐라 기준.`,
    r.task,
    '팀 지침의 보고 형식대로 쓰고, 급한 것·새로 바뀐 것을 먼저 둡니다. 확인할 게 없으면 "특이사항 없음" 한 줄로 끝냅니다.',
  ].join('\n');
}

const REPORT_MAX = 3500;
/** 대화에 올릴 글. */
export function routineTurnText(r: Routine, emoji: string, teamName: string, ok: boolean, report: string): string {
  const body = String(report ?? '').trim();
  const cut = body.length > REPORT_MAX ? `${body.slice(0, REPORT_MAX)}\n…(길어서 여기까지 — 전체는 비서 팀 화면에)` : body;
  return [
    `📋 ${emoji} ${teamName} · ${r.label} (${whenLabel(r.when)} 정기 업무)`,
    '',
    ok ? cut || '(빈 보고서)' : `이번엔 못 했어요: ${cut}. ${r.file ? '앱을 다시 열면 또 해 봐요' : '다음 정기 시간에 다시 해요'}.`,
    '',
    '[비서 팀 보기](dorothy:/team)',
  ].join('\n');
}
