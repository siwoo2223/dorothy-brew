/**
 * 팀별 진행(순수 계산): 비서 팀 11팀마다 ①자동으로 돌고 있는 일(켜짐/꺼짐) ②맡은 일(열린 할 일·답할 것·받을 것을 낱말로 나눔)
 * ③최근 가동(팀장이 나눠 준 일·보고서)을 한 장으로. 화면(app/team.tsx)과 Leo-Brain 'wiki/팀/팀별 진행.md'가 같이 쓴다.
 * React Native 없이 돈다 → tests/teamProgress.test.ts.
 */
import { DIVISIONS, TEAM, type TeamMemberId } from './team';
import type { TeamRunEntry } from './teamLog';

/** 자동 업무(백그라운드 기능) ↔ 맡는 팀. 켜짐 여부는 기기 설정에서 읽어 넘긴다(teams.ts). */
export const AUTO_JOBS = [
  { id: 'bookingRelay', team: 'logistics', name: '예약 자동 전달' },
  { id: 'shipNotice', team: 'logistics', name: '화물 진행 안내' },
  { id: 'unidentified', team: 'logistics', name: '신원미상 화물 매칭' },
  { id: 'ownerHunt', team: 'logistics', name: '"누구 화물?" 주인 찾기' },
  { id: 'songjang', team: 'logistics', name: '송장방 박스 정리' },
  { id: 'dunning', team: 'finance', name: '미수 독촉 초안' },
  { id: 'depositMatch', team: 'finance', name: '입금 확인 → 미수 정리' },
  { id: 'orderRelay', team: 'kingsfood', name: '정기 주문 전달(우유)' },
] as const satisfies readonly { id: string; team: TeamMemberId; name: string }[];
export type AutoJobId = (typeof AUTO_JOBS)[number]['id'];
export type AutoStates = Partial<Record<AutoJobId, boolean>>;

/**
 * 할 일·회신 대기를 팀에 나누는 낱말. 순서가 중요하다(위에서 먼저 걸리면 그 팀):
 * 블로그·쇼츠(콘텐츠) → 킹스푸드 → 돈(정산) → 구매 → 투자 → 화물(물류) → 부업 → 조사 → 영업 → 생활.
 * 구매는 돈 다음: '공급사 대금 송금'·'매입 부가세'는 정산팀, '매입 등록'·'재구매'·'명세표'는 구매팀. '킹스푸드 발주'는 킹스푸드팀.
 */
const RULES: [TeamMemberId, RegExp][] = [
  // 글쓰기 일은 주제 낱말(배송·통관 가이드)보다 먼저 본다: '블로그 작업(주제: 해상 배송 가이드)'는 콘텐츠팀.
  ['content', /블로그|포스팅|쇼츠|shorts/i],
  ['kingsfood', /킹스푸드|kings\s*food|kf21|우유\s*주문/i],
  ['finance', /미수|입금|정산|청구|인보이스|invoice|영수증|환전|납부|대금|송금|세금|부가세|영세율/i],
  ['purchasing', /매입|재구매|구매\s*(주기|단가|내역|기록|목록|팀|일정)|구매-|사입|(엠플러스|m\+)\s*(구매|매입|발주)|명세표|공급사|발주/i],
  ['invest', /코인|주식|xrp|btc|비트|pdax|매매|트레이딩|거래량|차트/i],
  ['logistics', /부킹|booking|항차|입고|출항|입항|통관|면장|배송|배차|트럭|truck|eta|컨테이너|\b\d{2}ft\b|frozen\d|dry\d|서류\s*마감|창고|픽업|수령|화물|선적|cbm|kg\b/i],
  ['content', /유튜브|콘텐츠/i],
  ['commerce', /쇼핑몰|쇼피|shopee|tcg|포켓몬|다이소|k-?뷰티/i],
  ['agency', /홈페이지|웹사이트|사이트\s*(제작|만들)|에어비앤비|airbnb|앱\s*만들|카피앱/i],
  ['research', /조사|규제|역검색|시장\s*조사|경쟁사|리스트\s*정리/i],
  ['sales', /영업|발굴|견적|문의|에버휩|냉동창고\s*중개|잠재\s*고객/i],
  ['life', /병원|가족|부모님|엄마|아빠|생일|기념일|여권|비자|보험|개인/i],
];

export function teamOfItem(...texts: (string | null | undefined)[]): TeamMemberId | null {
  return teamsOfItem(...texts)[0] ?? null;
}

/** 낱말이 걸리는 팀 전부(위 순서대로). 할 일 나눠 주기(todoDispatch.ts)가 부서가 맞는 첫 팀을 고를 때 쓴다. */
export function teamsOfItem(...texts: (string | null | undefined)[]): TeamMemberId[] {
  const t = texts.filter(Boolean).join(' ');
  if (!t.trim()) return [];
  return RULES.filter(([, re]) => re.test(t)).map(([id]) => id);
}

export type ProgressItem = { id: string; text: string; kind: 'task' | 'owe' | 'awaiting'; dueAt?: string };
export type ProgressInput = {
  tasks: { id: string; title: string; notes?: string; dueAt?: string; done?: boolean }[];
  followups: { id: string; who: string; what: string; direction?: 'owe' | 'awaiting'; dueAt?: string; done?: boolean }[];
  runs: TeamRunEntry[];
  autos: AutoStates;
  /** 팀 정기 업무(teamRoutine.ts) — 켜진 것은 자동 업무처럼 '일하는 중'으로 친다. */
  routines?: { team: TeamMemberId; id: string; name: string; on: boolean }[];
  now: number;
};
export type LastRun = { at: string; task: string; ok: boolean; report: string };
export type TeamProgress = {
  id: TeamMemberId;
  name: string;
  emoji: string;
  division: string;
  autos: { id: string; name: string; on: boolean }[];
  items: ProgressItem[];
  runs: number;
  last: LastRun | null;
  /** active = 최근 24시간 가동했거나 자동 업무가 켜져 있음, waiting = 맡은 일은 있는데 아무도 안 움직임, idle = 할 것 없음. */
  status: 'active' | 'waiting' | 'idle';
};

const DAY = 86_400_000;
/** 보고서 첫 줄(제목·빈 줄·표 줄은 건너뜀). */
export function firstLine(text: string): string {
  const line = String(text ?? '')
    .split('\n')
    .map((s) => s.replace(/^[#>*\-\s]+/, '').trim())
    .find((s) => s && !s.startsWith('|'));
  return (line ?? '').slice(0, 120);
}

export function buildProgress(input: ProgressInput): TeamProgress[] {
  const items = new Map<TeamMemberId, ProgressItem[]>();
  const add = (id: TeamMemberId | null, it: ProgressItem) => {
    if (!id) return;
    items.set(id, [...(items.get(id) ?? []), it]);
  };
  for (const t of input.tasks) if (!t.done) add(teamOfItem(t.title, t.notes), { id: t.id, text: t.title, kind: 'task', dueAt: t.dueAt });
  for (const f of input.followups)
    if (!f.done) add(teamOfItem(f.what, f.who), { id: f.id, text: `${f.who}: ${f.what}`, kind: f.direction === 'awaiting' ? 'awaiting' : 'owe', dueAt: f.dueAt });

  return TEAM.map((m) => {
    const mine = input.runs.flatMap((r) => r.members.filter((x) => x.id === m.id).map((x) => ({ at: r.at, x })));
    mine.sort((a, z) => Date.parse(z.at) - Date.parse(a.at));
    const top = mine[0];
    const last: LastRun | null = top ? { at: top.at, task: firstLine(top.x.task), ok: top.x.ok, report: firstLine(top.x.text) } : null;
    const autos = [
      ...AUTO_JOBS.filter((a) => a.team === m.id).map((a) => ({ id: a.id as string, name: a.name as string, on: !!input.autos[a.id] })),
      ...(input.routines ?? []).filter((r) => r.team === m.id).map((r) => ({ id: r.id, name: r.name, on: r.on })),
    ];
    const its = items.get(m.id) ?? [];
    const recent = !!top && input.now - Date.parse(top.at) < DAY;
    const status: TeamProgress['status'] = recent || autos.some((a) => a.on) ? 'active' : its.length ? 'waiting' : 'idle';
    return {
      id: m.id,
      name: m.name,
      emoji: m.emoji,
      division: DIVISIONS.find((d) => d.id === m.division)?.name ?? '',
      autos,
      items: its,
      runs: mine.length,
      last,
      status,
    };
  });
}

export const STATUS_LABEL: Record<TeamProgress['status'], string> = { active: '🟢 일하는 중', waiting: '🟡 맡은 일 있음 · 아직 안 움직임', idle: '⚪ 대기' };
const KIND_LABEL: Record<ProgressItem['kind'], string> = { task: '할 일', owe: '답할 것', awaiting: '받을 것' };

function when(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t)
    ? ''
    : new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Manila', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** 한 팀 요약 한 줄(화면 접힌 상태·대화용). */
export function progressLine(p: TeamProgress): string {
  const on = p.autos.filter((a) => a.on).length;
  const bits = [
    p.autos.length ? `자동 ${on}/${p.autos.length} 켜짐` : '',
    `맡은 일 ${p.items.length}`,
    p.last ? `마지막 가동 ${when(p.last.at)}${p.last.ok ? '' : '(실패)'}` : '가동 기록 없음',
  ].filter(Boolean);
  return bits.join(' · ');
}

/** Leo-Brain 페이지 본문(부서별, 팀마다 맡은 일 5개까지). */
export function progressText(list: TeamProgress[], maxItems = 5): string {
  const out: string[] = [];
  for (const d of DIVISIONS) {
    out.push(`## ${d.emoji} ${d.name}`);
    for (const p of list.filter((x) => x.division === d.name)) {
      out.push(`### ${p.emoji} ${p.name} — ${STATUS_LABEL[p.status]}`);
      out.push(`- ${progressLine(p)}`);
      if (p.autos.length) out.push(`- 자동 업무: ${p.autos.map((a) => `${a.name}(${a.on ? '켜짐' : '꺼짐'})`).join(', ')}`);
      if (p.last) out.push(`- 최근 가동: ${p.last.task}${p.last.report ? ` → ${p.last.report}` : ''}`);
      for (const it of p.items.slice(0, maxItems)) out.push(`- [${KIND_LABEL[it.kind]}] ${it.text}`);
      if (p.items.length > maxItems) out.push(`- …${p.items.length - maxItems}개 더`);
    }
    out.push('');
  }
  return out.join('\n').trim();
}

export { KIND_LABEL };
