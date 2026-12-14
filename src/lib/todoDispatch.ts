/**
 * 할 일 나눠 주기 — 순수 계산. 열린 할 일·회신 대기를 비서 팀원에게 나누는 계획을 만든다.
 *
 * 1) 고르기: 열린 것만, 급한 것(기한 이른 것) 먼저, 기한 없으면 오래된 것 먼저. 최근에 이미 맡긴 것은 뺀다.
 *    한 번에 MAX_ITEMS개, 팀은 team_dispatch와 같은 한도(MAX_TEAM_TASKS). 나머지는 '다음에'.
 * 2) 팀 정하기(첫 번째): 비서 팀 화면이 쓰는 낱말 분류(teamProgress.teamsOfItem)와 업무 판의 부서 분류
 *    (teamsText — 사장님이 set_team으로 정한 것이 먼저)를 같이 본다. 부서가 다르면 그 팀에 주지 않는다
 *    (개인 일을 업무 팀에, 부업 일을 개인 팀에 주지 않음). 못 정한 건 도로시(모델)가 정하고, 그것도 같은 규칙으로 막는다.
 * 3) 알아볼 게 없는 심부름(‘엄마 생일 선물 사기’)은 '사장님이 직접'으로 둔다(팀에 안 보냄).
 * 4) 사장님이 카드에서 빼거나 팀을 바꾼다 → [진행]을 눌러야 팀이 돈다(실행은 assistant.runTeamTasks).
 *
 * React Native 없이 돈다 → tests/todoDispatch.test.ts.
 */
import { DIVISIONS, MAX_TASK_CHARS, MAX_TEAM_TASKS, TEAM, type DivisionId, type TeamMember, type TeamMemberId } from './team';
import { KIND_LABEL, teamsOfItem } from './teamProgress';
import { emptyTeamMap, itemTeam, roomTeam, type Team, type TeamMap } from './teamsText';

/** 한 번에 나눠 줄 항목 수(사장님 직접 포함). */
export const MAX_ITEMS = 8;
/** 이만큼 안에 이미 맡긴 항목은 다시 고르지 않는다. */
export const RECENT_MS = 3 * 86_400_000;

export type TodoKind = 'task' | 'owe' | 'awaiting';
export type TodoItem = {
  id: string;
  kind: TodoKind;
  /** 화면·팀원에게 보일 한 줄(회신 대기는 '누구: 무엇'). */
  text: string;
  notes?: string;
  dueAt?: string;
  createdAt?: string;
  /** 연락 경로 한 줄(회신 대기에 있으면). */
  via?: string;
  /** 업무 판 부서(사장님이 정한 것 → 낱말 추측). 모르면 null. */
  division: DivisionId | null;
};

export type Assignee = TeamMemberId | 'owner';
export type PlanRow = {
  item: TodoItem;
  /** 맡을 팀원, 'owner' = 사장님이 직접, null = 아직 못 정함(카드에서 고름). */
  to: Assignee | null;
  /** 누가 정했나: 낱말 규칙 / 도로시 / 사장님. */
  by: 'rule' | 'dorothy' | 'owner';
  /** 카드의 체크(끄면 이번엔 안 함). */
  on: boolean;
};
export type TodoPlan = {
  rows: PlanRow[];
  /** 이번에 못 넣고 다음으로 미룬 수. */
  left: number;
  /** 최근에 이미 맡겨서 뺀 수. */
  recent: number;
};

type TaskLike = { id: string; title: string; notes?: string; dueAt?: string; createdAt?: string; done?: boolean };
type FollowupLike = {
  id: string;
  who: string;
  what: string;
  direction?: 'owe' | 'awaiting';
  dueAt?: string;
  createdAt?: string;
  done?: boolean;
  via?: { kind: 'kakao' | 'sms' | 'gmail'; to: string; app?: string };
};

const memberById = (id: TeamMemberId): TeamMember => TEAM.find((m) => m.id === id)!;

/** 업무 판 팀(한국·마닐라·세부·개인·부업) → 부서. */
export function divisionOfBoard(team: Team | null): DivisionId | null {
  if (!team) return null;
  return DIVISIONS.find((d) => d.board.includes(team))?.id ?? null;
}

function viaLine(v: FollowupLike['via']): string | undefined {
  if (!v?.to) return undefined;
  if (v.kind === 'gmail') return `메일 ${v.to}`;
  if (v.kind === 'sms') return `문자 ${v.to}`;
  return `${v.app || '메신저'} 방 「${v.to}」`;
}

/** 열린 할 일·회신 대기 → 항목(부서까지 붙여서). map = 사장님이 set_team으로 정한 것. */
export function collectTodos(state: { tasks: readonly TaskLike[]; followups: readonly FollowupLike[] }, map: TeamMap = emptyTeamMap()): TodoItem[] {
  const out: TodoItem[] = [];
  for (const t of state.tasks) {
    if (t.done || !String(t.title ?? '').trim()) continue;
    out.push({
      id: t.id,
      kind: 'task',
      text: t.title.trim(),
      ...(t.notes?.trim() ? { notes: t.notes.trim() } : {}),
      ...(t.dueAt ? { dueAt: t.dueAt } : {}),
      ...(t.createdAt ? { createdAt: t.createdAt } : {}),
      division: divisionOfBoard(itemTeam(map, t.id, t.title, t.notes).team),
    });
  }
  for (const f of state.followups) {
    if (f.done || !String(f.what ?? '').trim()) continue;
    const via = viaLine(f.via);
    out.push({
      id: f.id,
      kind: f.direction === 'awaiting' ? 'awaiting' : 'owe',
      text: `${f.who}: ${f.what}`.trim(),
      ...(f.dueAt ? { dueAt: f.dueAt } : {}),
      ...(f.createdAt ? { createdAt: f.createdAt } : {}),
      ...(via ? { via } : {}),
      division: divisionOfBoard(map.items[f.id] ?? roomTeam(map, f.who, f.who, f.what).team),
    });
  }
  return out;
}

const time = (iso: string | undefined, fallback: number) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : fallback;
};

/** 급한 것 먼저: 기한 있는 것(이른 순) → 기한 없는 것(오래된 순). 같으면 id 순. */
export function rankTodos(items: readonly TodoItem[]): TodoItem[] {
  return [...items].sort((a, z) => {
    const da = time(a.dueAt, Infinity);
    const dz = time(z.dueAt, Infinity);
    if (da !== dz) return da - dz;
    const ca = time(a.createdAt, Infinity);
    const cz = time(z.createdAt, Infinity);
    if (ca !== cz) return ca - cz;
    return a.id < z.id ? -1 : a.id > z.id ? 1 : 0;
  });
}

/** 심부름 말(끝에 오는 동사). */
const ERRAND = /(사기|사\s*오기|사러\s*가기|장\s*보기|구매하기|다녀오기|들르기|가기|운동(하기)?|청소(하기)?|빨래(하기)?|이발|산책|약\s*먹기|챙기기|갖다\s*주기|가져가기)\s*[.!~]*$/;
/** 알아보거나 누군가에게 말해야 하는 일이면 심부름이 아니다. */
const NEEDS_WORK = /알아보|조사|비교|확인|찾아|검색|견적|가격|추천|어디|뭐|얼마|정리|답장|회신|문의|요청|보내|연락|초안|메일|카톡|예약|신청|준비/;

/** 알아볼 게 없는 사장님 심부름인가(할 일만 — 회신 대기는 늘 상대가 있어서 아님). */
export function isOwnerOnly(item: TodoItem): boolean {
  if (item.kind !== 'task') return false;
  const t = item.text.trim();
  return ERRAND.test(t) && !NEEDS_WORK.test(`${t} ${item.notes ?? ''}`);
}

/** 이 항목을 맡을 수 있는 팀원(부서를 알면 그 부서 팀만). */
export function allowedMembers(item: TodoItem): TeamMember[] {
  return item.division ? TEAM.filter((m) => m.division === item.division) : [...TEAM];
}

/** 부서 규칙: 사장님 직접은 늘 되고, 팀원은 항목 부서와 같을 때만(부서를 모르면 아무 팀). */
export function canAssign(item: TodoItem, to: Assignee): boolean {
  if (to === 'owner') return true;
  const m = TEAM.find((x) => x.id === to);
  if (!m) return false;
  return !item.division || m.division === item.division;
}

/** 첫 번째 팀 정하기: 사장님 직접 → 부서가 맞는 첫 낱말 팀 → (개인 부서면) 생활팀 → 못 정함(null). */
export function autoAssign(item: TodoItem): Assignee | null {
  if (isOwnerOnly(item)) return 'owner';
  const hit = teamsOfItem(item.text, item.notes).find((id) => canAssign(item, id));
  if (hit) return hit;
  if (item.division === 'personal') return 'life';
  return null;
}

/**
 * 계획 만들기. recent = 항목 id → 마지막으로 맡긴 시각(ms). 최근(RECENT_MS 안)에 맡긴 건 뺀다.
 * 급한 순으로 MAX_ITEMS개까지 넣되, 팀이 maxTeams개를 넘게 되는 항목은 다음으로 미룬다.
 */
export function buildPlan(
  items: readonly TodoItem[],
  opts: { now: number; recent?: Record<string, number>; max?: number; maxTeams?: number } = { now: Date.now() },
): TodoPlan {
  const max = opts.max ?? MAX_ITEMS;
  const maxTeams = opts.maxTeams ?? MAX_TEAM_TASKS;
  const recentMap = opts.recent ?? {};
  const fresh = items.filter((it) => !(opts.now - (recentMap[it.id] ?? -Infinity) < RECENT_MS));
  const rows: PlanRow[] = [];
  const teams = new Set<TeamMemberId>();
  let left = 0;
  for (const item of rankTodos(fresh)) {
    if (rows.length >= max) {
      left++;
      continue;
    }
    const to = autoAssign(item);
    if (to && to !== 'owner' && !teams.has(to)) {
      if (teams.size >= maxTeams) {
        left++;
        continue;
      }
      teams.add(to);
    }
    rows.push({ item, to, by: 'rule', on: to !== null });
  }
  return { rows, left, recent: items.length - fresh.length };
}

/** 아직 팀을 못 정한 항목(도로시가 정할 것). */
export function unassigned(plan: TodoPlan): TodoItem[] {
  return plan.rows.filter((r) => r.to === null).map((r) => r.item);
}

/** '물류운영팀'·'logistics'·'owner'·'사장님' → 맡을 사람. 모르면 null. */
export function parseAssignee(v: unknown): Assignee | null {
  const t = String(v ?? '').trim().replace(/\s+/g, '');
  if (!t) return null;
  if (/^(owner|사장님?|사장님이직접|직접)$/i.test(t)) return 'owner';
  const m = TEAM.find((x) => x.id === t.toLowerCase() || x.name === t || x.name.replace(/팀$/, '') === t.replace(/팀$/, ''));
  return m?.id ?? null;
}

/**
 * 도로시가 정한 팀 넣기(못 정한 항목만 — 규칙이 이미 정한 건 그대로). 부서 규칙에 어긋나거나 모르는 팀이면 넣지 않고 rejected에 이유를 적는다.
 */
export function applyAssign(plan: TodoPlan, assigns: readonly { id?: unknown; member?: unknown }[]): { plan: TodoPlan; rejected: string[] } {
  const rejected: string[] = [];
  const pick = new Map<string, Assignee>();
  for (const a of assigns ?? []) {
    const id = String(a?.id ?? '');
    const row = plan.rows.find((r) => r.item.id === id);
    if (!row) continue;
    if (row.to !== null) continue;
    const to = parseAssignee(a?.member);
    if (!to) {
      rejected.push(`${row.item.text}: 모르는 팀(${String(a?.member ?? '')})`);
      continue;
    }
    if (!canAssign(row.item, to)) {
      rejected.push(`${row.item.text}: ${memberById(to as TeamMemberId).name}은 다른 부서라 못 맡아요`);
      continue;
    }
    pick.set(id, to);
  }
  return {
    plan: { ...plan, rows: plan.rows.map((r) => (pick.has(r.item.id) ? { ...r, to: pick.get(r.item.id)!, by: 'dorothy', on: true } : r)) },
    rejected,
  };
}

/** 사장님이 카드에서 체크를 켜고 끔. 팀이 없는 항목은 켤 수 없다. */
export function toggleRow(plan: TodoPlan, id: string): TodoPlan {
  return { ...plan, rows: plan.rows.map((r) => (r.item.id === id && (r.on || r.to !== null) ? { ...r, on: !r.on } : r)) };
}

/** 사장님이 카드에서 팀을 바꿈(부서 규칙에 어긋나면 그대로). 바꾸면 체크도 켠다. */
export function setRowTeam(plan: TodoPlan, id: string, to: Assignee): TodoPlan {
  return {
    ...plan,
    rows: plan.rows.map((r) => (r.item.id === id && canAssign(r.item, to) ? { ...r, to, by: 'owner', on: true } : r)),
  };
}

/** 이번에 돌 팀원(체크된 것, 팀 순서대로). */
export function planTeams(plan: TodoPlan): TeamMemberId[] {
  const set = new Set(plan.rows.filter((r) => r.on && r.to && r.to !== 'owner').map((r) => r.to as TeamMemberId));
  return TEAM.filter((m) => set.has(m.id)).map((m) => m.id);
}

/** [진행]을 막는 이유(없으면 null). */
export function planProblem(plan: TodoPlan, maxTeams = MAX_TEAM_TASKS): string | null {
  const n = planTeams(plan).length;
  if (!n) return '팀에 보낼 항목이 없어요.';
  if (n > maxTeams) return `한 번에 ${maxTeams}팀까지예요. 지금 ${n}팀 — 체크를 조금 빼 주세요.`;
  return null;
}

const shortDue = (iso?: string) => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

/** 항목 한 줄(카드·팀원에게 주는 일 공용). */
export function itemLine(item: TodoItem, max = 160): string {
  const due = shortDue(item.dueAt);
  const base = `[${KIND_LABEL[item.kind]}] ${item.text}${due ? ` (기한 ${due})` : ''}`;
  const extra = [item.notes ? `메모: ${item.notes}` : '', item.via ? `연락: ${item.via}` : ''].filter(Boolean).join(' · ');
  const line = extra ? `${base} — ${extra}` : base;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const REPORT_FORM = [
  '항목마다 이 모양으로 짧게:',
  '**번호) 결론 한 줄**',
  '- 알아본 것: 도구로 확인한 것만, 출처와 함께(모르면 "확인 못 함")',
  '- 다음 할 일: 사장님이 할 것 한두 줄',
  '- 초안: 메시지·메일이 필요할 때만 — 받는 곳(확인된 방 이름·메일 주소만, 모르면 "확인 필요")과 보낼 글. 보내지 않아요(팀장이 사장님 확인 카드로 올려요).',
].join('\n');

/** 팀원마다 맡길 일(체크된 항목만). task는 MAX_TASK_CHARS 안. */
export function planTasks(plan: TodoPlan): { member: TeamMember; task: string; items: TodoItem[] }[] {
  return planTeams(plan).map((id) => {
    const items = plan.rows.filter((r) => r.on && r.to === id).map((r) => r.item);
    const head = '[할 일 나눠 주기] 사장님의 열린 할 일·회신 대기 중 이 팀 몫이에요. 항목마다 알아보고 보고하세요.';
    const lines = items.map((it, i) => `${i + 1}) ${itemLine(it)}`);
    let task = [head, ...lines, '', REPORT_FORM].join('\n');
    if (task.length > MAX_TASK_CHARS) {
      const room = MAX_TASK_CHARS - head.length - REPORT_FORM.length - 4;
      task = [head, lines.join('\n').slice(0, Math.max(0, room)), '', REPORT_FORM].join('\n');
    }
    return { member: memberById(id), task, items };
  });
}

const whoLabel = (to: Assignee | null) => {
  if (to === 'owner') return '🙋 사장님이 직접';
  if (!to) return '❔ 팀 고르기';
  const m = memberById(to);
  return `${m.emoji} ${m.name}`;
};

/** 계획 글(도구 결과·카드 요약). */
export function planText(plan: TodoPlan): string {
  const lines = plan.rows.map((r) => `${r.on ? '☑' : '☐'} ${itemLine(r.item, 90)} → ${whoLabel(r.to)}${r.by === 'dorothy' ? ' (도로시)' : ''}`);
  const tail = [
    plan.left ? `다음에: ${plan.left}개(이번엔 ${MAX_ITEMS}개·${MAX_TEAM_TASKS}팀까지)` : '',
    plan.recent ? `최근 ${Math.round(RECENT_MS / 86_400_000)}일 안에 맡긴 ${plan.recent}개는 뺐어요` : '',
  ].filter(Boolean);
  return [...lines, ...tail].join('\n');
}

/** 보고서에 보낼 글 초안이 있나(있으면 팀장이 확인 카드로 올린다). */
export function hasDraft(text: string): boolean {
  return /초안\**\s*[:：]\s*\**\s*(?!\(?(없|필요\s*없|해당\s*없)|[-—]\s*$)\S/m.test(String(text ?? ''));
}

export type DispatchResult = { member: TeamMember; ok: boolean; text: string; ms: number };

/** 결과 글(대화에 팀별로). */
export function resultsText(plan: TodoPlan, results: readonly DispatchResult[]): string {
  const owner = plan.rows.filter((r) => r.on && r.to === 'owner').map((r) => r.item.text);
  const failed = results.filter((r) => !r.ok).length;
  const parts = [
    `📋 할 일 나눠 주기 — 팀 ${results.length}곳 보고${failed ? ` (${failed}곳 실패)` : ''}`,
    ...results.map((r) => {
      const items = plan.rows.filter((x) => x.on && x.to === r.member.id).map((x, i) => `${i + 1}) ${x.item.text}`);
      return [`### ${r.member.emoji} ${r.member.name} · ${Math.max(1, Math.round(r.ms / 1000))}초`, `맡긴 일: ${items.join(' / ')}`, r.ok ? r.text.trim() || '(빈 보고서)' : `실패: ${r.text}`].join('\n');
    }),
    owner.length ? `🙋 사장님이 직접: ${owner.join(' · ')}` : '',
    plan.left ? `⏭️ 남은 ${plan.left}개는 다음에 [할 일 나눠 주기]를 다시 누르면 이어서 해요.` : '',
    '팀원은 읽고 알아보기만 했어요. 보낸 것·바꾼 것은 없어요.',
  ];
  return parts.filter(Boolean).join('\n\n');
}

/** 이번에 처리한 항목(체크된 것) → recent 기록에 더하기. 오래된 기록은 버린다. */
export function markSent(recent: Record<string, number>, plan: TodoPlan, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(recent ?? {})) if (Number.isFinite(t) && now - t < RECENT_MS) out[k] = t;
  for (const r of plan.rows) if (r.on && r.to) out[r.item.id] = now;
  return out;
}

/** 대화의 확인 카드(TodoDispatchCard). text = 계획 글. [진행]을 눌러야 팀이 돈다. */
export type TodoDispatchAction = { id: string; kind: 'todoDispatch'; text: string; plan: TodoPlan };
