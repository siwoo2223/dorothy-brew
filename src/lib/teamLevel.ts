/**
 * 비서 팀 레벨(순수 계산): 팀마다 얼마나 일했는지 경험치로 세어 레벨로. 따로 모으는 건 팀별 보고서 누적 수(teamLog.ts)뿐이고
 * 나머지는 이미 있는 기록에서 센다. 레벨 곡선은 앱 전체 레벨(xp.ts)과 같다(처음엔 금방, 갈수록 조금씩 더).
 * - 보고서(팀원이 맡은 일을 끝내고 돌려준 것) +20. 실패한 가동은 0.
 * - 끝낸 할 일 +10, 처리한 회신·받을 것 +15 — 낱말로 팀을 나눈 추정(teamProgress.ts의 teamOfItem과 같은 규칙).
 * 화면: app/team.tsx(타일·팀장), app/team-member.tsx(자세히). React Native 없이 돈다 → tests/teamLevel.test.ts.
 */
import { TEAM, type TeamMemberId } from './team';
import type { ReportTally, TeamRunEntry } from './teamLog';
import { teamOfItem } from './teamProgress';
import { levelFor, XP, type XpInfo } from './xp';

export const TEAM_XP = { report: 20, task: XP.task, followup: XP.followup } as const;

export type TeamLevelInput = {
  /** 팀별 성공한 보고서 누적 수. */
  reports: ReportTally;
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
};

/** 레벨 이름. from = 이 레벨부터. */
export const RANKS = [
  { from: 1, name: '새싹', icon: '🌱' },
  { from: 3, name: '일꾼', icon: '🔨' },
  { from: 5, name: '숙련', icon: '⭐' },
  { from: 8, name: '에이스', icon: '🏅' },
  { from: 12, name: '전설', icon: '👑' },
] as const;

export type Rank = (typeof RANKS)[number];

export function rankOf(level: number): Rank {
  let out: Rank = RANKS[0];
  for (const r of RANKS) if (level >= r.from) out = r;
  return out;
}

const day = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
const isToday = (iso: string | undefined, today: string) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && day(t) === today;
};

const empty = (): TeamLevel => ({ xp: 0, today: 0, reports: 0, tasks: 0, followups: 0, ...levelFor(0) });

export function teamLevels(input: TeamLevelInput): Record<TeamMemberId, TeamLevel> {
  const today = day(input.now);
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

  for (const m of TEAM) Object.assign(acc[m.id], levelFor(acc[m.id].xp));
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
  }
  return { ...out, ...levelFor(out.xp) };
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

/** 한 줄: "Lv.3 일꾼 · 보고서 5 · 끝낸 일 2 · 회신 1". */
export function levelLine(l: TeamLevel): string {
  const r = rankOf(l.level);
  return [`Lv.${l.level} ${r.name}`, `보고서 ${l.reports}`, `끝낸 일 ${l.tasks}`, `회신 ${l.followups}`].join(' · ');
}
