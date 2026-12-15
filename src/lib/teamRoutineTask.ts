// 팀 정기 업무 실행: 앱이 앞에 올 때마다 '지금 돌 차례인' 정기 업무(사장님이 켠 것만)를 찾아 팀원을 가동하고,
// 보고서를 대화에 올리고 비서 팀 기록에 남긴다. 팀원은 읽기·조사·초안만(보내기·저장 없음 — runTeamMember).
// 고르는 규칙은 teamRoutine.ts(순수). 팀원 실행·대화 올리기는 deps로 받아 이 파일은 assistant.ts를 몰라도 된다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { logError } from './errorLog';
import { reportDoc, reportFileLink, type ReportDocInput } from './reportFile';
import { teamReportPosts } from './rooms';
import { hasDraft } from './todoDispatch';
import { teamMember, type MemberResult, type TeamMember } from './team';
import { saveTeamRun, toEntry } from './teamLog';
import { dueRoutines, parseRoutineOn, routineById, routineTask, routineTurnText, type Routine } from './teamRoutine';

const ON_KEY = 'dorothy.teamRoutines.on';
const LAST_KEY = 'dorothy.teamRoutines.last';

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function readRoutineOn(): Promise<Record<string, boolean>> {
  return parseRoutineOn(await readJson<unknown>(ON_KEY, {}));
}

export async function setRoutineOn(id: string, on: boolean): Promise<Record<string, boolean>> {
  const cur = await readRoutineOn();
  if (on && routineById(id)) cur[id] = true;
  else delete cur[id];
  await AsyncStorage.setItem(ON_KEY, JSON.stringify(cur));
  return cur;
}

export async function readRoutineLast(): Promise<Record<string, number>> {
  const v = await readJson<Record<string, unknown>>(LAST_KEY, {});
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(v && typeof v === 'object' ? v : {})) if (Number.isFinite(Number(t))) out[k] = Number(t);
  return out;
}

export type RoutineDeps = {
  /** 팀원 한 명 가동(assistant.runTeamMember). */
  run: (member: TeamMember, task: string) => Promise<MemberResult>;
  /** 대화에 도로시 글 하나. room 이 있으면 그 대화방(팀 id), 없으면 도로시 대화(main). */
  post: (text: string, room?: string) => Promise<void> | void;
  /** 보고서를 보관함에 저장(actions.addDocument)하고 문서 id를 돌려준다. 없으면 파일 없이 글만. */
  saveDoc?: (doc: ReportDocInput) => string;
};

let inFlight = false;

/**
 * 한 번 돌기. only = 그 업무 하나를 지금 바로(화면의 '지금 돌려 보기' — 켜짐·시각 상관없이).
 * 돌린 업무 수를 돌려준다(다른 실행이 돌고 있으면 0).
 */
export async function runTeamRoutines(deps: RoutineDeps, opts: { now?: number; only?: string } = {}): Promise<number> {
  if (inFlight) return 0;
  inFlight = true;
  try {
    const now = opts.now ?? Date.now();
    const [on, last] = await Promise.all([readRoutineOn(), readRoutineLast()]);
    const picks: Routine[] = opts.only ? [routineById(opts.only)].filter((r): r is Routine => r != null) : dueRoutines(now, on, last);
    if (!picks.length) return 0;
    // 돌리기 전에 먼저 '돌았음'을 적는다: 앱을 껐다 켜도 같은 업무를 두 번 돌리지 않게(실패도 다음 정기 시간까지 기다림).
    for (const r of picks) last[r.id] = now;
    await AsyncStorage.setItem(LAST_KEY, JSON.stringify(last)).catch(() => {});

    const results = await Promise.all(
      picks.map(async (r) => {
        const member = teamMember(r.team);
        if (!member) return null;
        const res = await deps.run(member, routineTask(r, now));
        return { r, member, res };
      }),
    );
    for (const x of results) {
      if (!x) continue;
      saveTeamRun(toEntry([x.res], new Date().toISOString())).catch(() => {});
      // 전체 보고서는 그 팀 대화방에, 도로시 대화에는 결론 한 줄 + 방 링크(놓치지 않게 — rooms.teamReportPosts).
      // 보고서는 파일로 본다(사장님 기준): 보관함에 PDF(+표가 있으면 엑셀)로 저장하고 방·도로시 대화 둘 다에 링크.
      const doc = x.res.ok && deps.saveDoc ? reportDoc(x.member, x.r.label, x.res.text, new Date(now).toISOString()) : null;
      const link = doc && deps.saveDoc ? reportFileLink(deps.saveDoc(doc), !!doc.headers) : '';
      const full = routineTurnText(x.r, x.member.emoji, x.member.name, x.res.ok, x.res.text);
      const p = teamReportPosts(x.member, `${x.r.label} (정기 업무)`, full, { ok: x.res.ok, draft: x.res.ok && hasDraft(x.res.text) });
      await deps.post(link ? `${p.roomText}\n${link}` : p.roomText, p.room);
      await deps.post(link ? `${p.mainText}\n${link}` : p.mainText);
    }
    const done = results.filter((x): x is NonNullable<typeof x> => x != null);
    if (done.length) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const notifications: typeof import('./notifications') = require('./notifications');
        await notifications.notifyNow('todo', {
          title: `📋 팀 정기 보고 ${done.length}건`,
          body: done.map((x) => `${x.member.emoji} ${x.member.name} · ${x.r.label}${x.res.ok ? '' : '(실패)'}`).join(' · '),
          url: done.length === 1 ? `/room?id=${done[0].member.id}` : '/',
          ai: false,
        });
      } catch (e) {
        logError('teamRoutine.notify', e);
      }
    }
    return done.length;
  } finally {
    inFlight = false;
  }
}
