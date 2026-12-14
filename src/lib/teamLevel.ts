/**
 * 비서 팀 레벨(순수 계산): 팀마다 얼마나 일했는지 경험치로 세어 레벨로. 따로 모으는 건 팀별 보고서 누적 수(teamLog.ts)뿐이고
 * 나머지는 이미 있는 기록에서 센다. 레벨 곡선은 앱 전체 레벨(xp.ts)과 같다(처음엔 금방, 갈수록 조금씩 더).
 * - 보고서(팀원이 맡은 일을 끝내고 돌려준 것) +20. 실패한 가동은 0.
 * - 끝낸 할 일 +10, 처리한 회신·받을 것 +15 — 낱말로 팀을 나눈 추정(teamProgress.ts의 teamOfItem과 같은 규칙).
 * - 자동 업무가 한 일 1건 +5(예약 전달·안내 초안·주인 찾기·독촉 초안·입금 확인·주문 전달·신원미상 점검, teamLog.ts bumpAutoWork).
 * 레벨은 99까지(만렙). 이름은 새싹 → … → 전설 → 만렙.
 * 화면: app/team.tsx(타일·팀장), app/team-member.tsx(자세히). React Native 없이 돈다 → tests/teamLevel.test.ts.
 */
import { TEAM, type TeamMemberId } from './team';
import { dayKey, type AutoTally, type ReportTally, type TeamRunEntry } from './teamLog';
import { AUTO_JOBS, teamOfItem } from './teamProgress';
import { levelFor, needFor, XP, type XpInfo } from './xp';

export const TEAM_XP = { report: 20, task: XP.task, followup: XP.followup, auto: 5 } as const;
export const MAX_LEVEL = 99;

/** 경험치 → 레벨(99에서 멈춤 — 만렙이면 막대가 꽉 참). */
export function teamLevelFor(xp: number): { level: number; into: number; need: number; max: boolean } {
  const l = levelFor(xp);
  if (l.level < MAX_LEVEL) return { ...l, max: false };
  const need = needFor(MAX_LEVEL);
  return { level: MAX_LEVEL, into: need, need, max: true };
}

export type TeamLevelInput = {
  /** 팀별 성공한 보고서 누적 수. */
  reports: ReportTally;
  /** 자동 업무가 한 일 수(종류별, 오늘 것 따로). 없으면 0으로 친다. */
  autos?: AutoTally;
  /** 최근 가동 기록 — 오늘 얻은 양을 세는 데만 쓴다. */
  runs: readonly TeamRunEntry[];
  tasks: readonly { title: string; notes?: string; done: boolean; createdAt: string; updatedAt?: string }[];
  followups: readonly { who: string; what: string; done: boolean; createdAt: string; updatedAt?: string }[];
  now: number;
};

export type TeamLevel = XpInfo & {
  /** 끝낸 보고서 수. */
  reports: number;
  /** 끝낸 할 일 수(이 팀 일로 나뉜 것). */
  tasks: number;
  /** 처리한 회신·받을 것 수. */
  followups: number;
  /** 자동 업무가 한 일 수(모든 자동 업무 합). */
  autos: number;
  /** 자동 업무 종류별(이 팀 것만, 한 건도 없으면 0). */
  autoJobs: { id: string; name: string; n: number }[];
  /** 레벨 99(만렙). */
  max: boolean;
};

/** 레벨 이름. from = 이 레벨부터. */
export const RANKS = [
  { from: 1, name: '새싹', icon: '🌱' },
  { from: 3, name: '일꾼', icon: '🔨' },
  { from: 5, name: '숙련', icon: '⭐' },
  { from: 10, name: '에이스', icon: '🏅' },
  { from: 20, name: '베테랑', icon: '🎖️' },
  { from: 30, name: '달인', icon: '💎' },
  { from: 45, name: '장인', icon: '🔥' },
  { from: 60, name: '고수', icon: '🐉' },
  { from: 75, name: '영웅', icon: '🦸' },
  { from: 90, name: '전설', icon: '👑' },
  { from: 99, name: '만렙', icon: '🌈' },
] as const;

export type Rank = (typeof RANKS)[number];

export function rankOf(level: number): Rank {
  let out: Rank = RANKS[0];
  for (const r of RANKS) if (level >= r.from) out = r;
  return out;
}

/** 다음 이름(만렙이면 null). */
export function nextRank(level: number): Rank | null {
  return RANKS.find((r) => r.from > level) ?? null;
}

const isToday = (iso: string | undefined, today: string) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && dayKey(t) === today;
};

const empty = (): TeamLevel => ({ xp: 0, today: 0, reports: 0, tasks: 0, followups: 0, autos: 0, autoJobs: [], ...teamLevelFor(0) });

export function teamLevels(input: TeamLevelInput): Record<TeamMemberId, TeamLevel> {
  const today = dayKey(input.now);
  const acc = Object.fromEntries(TEAM.map((m) => [m.id, empty()])) as Record<TeamMemberId, TeamLevel>;

  for (const m of TEAM) {
    const n = Math.max(0, Math.floor(input.reports[m.id] ?? 0));
    acc[m.id].reports = n;
    acc[m.id].xp += n * TEAM_XP.report;
  }
  for (const r of input.runs)
    if (isToday(r?.at, today)) for (const x of r.members ?? []) if (x?.ok && x.id in acc) acc[x.id as TeamMemberId].today += TEAM_XP.report;

  for (const t of input.tasks) {
    const id = t?.done ? teamOfItem(t.title, t.notes) : null;
    if (!id) continue;
    acc[id].tasks++;
    acc[id].xp += TEAM_XP.task;
    if (isToday(t.updatedAt ?? t.createdAt, today)) acc[id].today += TEAM_XP.task;
  }
  for (const f of input.followups) {
    const id = f?.done ? teamOfItem(f.what, f.who) : null;
    if (!id) continue;
    acc[id].followups++;
    acc[id].xp += TEAM_XP.followup;
    if (isToday(f.updatedAt ?? f.createdAt, today)) acc[id].today += TEAM_XP.followup;
  }

  const autoTotal = input.autos?.total ?? {};
  const autoToday = input.autos?.day === today ? input.autos.today : {};
  for (const j of AUTO_JOBS) {
    const n = Math.max(0, Math.floor(autoTotal[j.id] ?? 0));
    const lv = acc[j.team];
    lv.autoJobs.push({ id: j.id, name: j.name, n });
    lv.autos += n;
    lv.xp += n * TEAM_XP.auto;
    lv.today += Math.max(0, Math.floor(autoToday[j.id] ?? 0)) * TEAM_XP.auto;
  }

  for (const m of TEAM) Object.assign(acc[m.id], teamLevelFor(acc[m.id].xp));
  return acc;
}

/** 팀장 도로시 = 팀 전체 합계(모든 팀의 경험치를 더한 레벨). */
export function teamTotal(levels: Partial<Record<TeamMemberId, TeamLevel>>): TeamLevel {
  const out = empty();
  for (const l of Object.values(levels)) {
    if (!l) continue;
    out.xp += l.xp;
    out.today += l.today;
    out.reports += l.reports;
    out.tasks += l.tasks;
    out.followups += l.followups;
    out.autos += l.autos;
  }
  return { ...out, ...teamLevelFor(out.xp) };
}

/** 경험치가 가장 많은 팀(동점이면 목록 앞 팀). 아무도 없으면 null. */
export function topTeam(levels: Partial<Record<TeamMemberId, TeamLevel>>): TeamMemberId | null {
  let best: TeamMemberId | null = null;
  for (const m of TEAM) {
    const xp = levels[m.id]?.xp ?? 0;
    if (xp > 0 && (!best || xp > (levels[best]?.xp ?? 0))) best = m.id;
  }
  return best;
}

/** 한 줄: "Lv.3 일꾼 · 보고서 5 · 끝낸 일 2 · 회신 1 · 자동 4". */
export function levelLine(l: TeamLevel): string {
  const r = rankOf(l.level);
  return [`Lv.${l.level} ${r.name}`, `보고서 ${l.reports}`, `끝낸 일 ${l.tasks}`, `회신 ${l.followups}`, ...(l.autos ? [`자동 ${l.autos}`] : [])].join(' · ');
}
