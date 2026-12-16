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
  /** 코드가 만드는 파일(Routine.file). 시험에서 바꿔 끼운다. */
  buildFile?: (kind: NonNullable<Routine['file']>, now: number) => Promise<{ doc: ReportDocInput; text: string }>;
};

/** 회사 서버에서 새로 읽어 파일을 만든다. 못 읽으면 던진다(옛 파일은 그대로 남는다). */
async function buildRoutineFile(_kind: NonNullable<Routine['file']>, now: number): Promise<{ doc: ReportDocInput; text: string }> {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const company: typeof import('./company') = require('./company');
  const pd: typeof import('./purchaseDaily') = require('./purchaseDaily');
  /* eslint-enable @typescript-eslint/no-require-imports */
  if (!company.companyConfigured()) await company.loadCompanyConfig().catch(() => false);
  const { lots } = pd.parseLots(await company.companyCall('dorothy_purchase_list.php', { params: {}, timeoutMs: 60000 }));
  const iso = new Date(now + 8 * 3600_000).toISOString(); // 마닐라
  const built = pd.buildPurchaseDaily(lots, iso.slice(0, 10), `${iso.slice(0, 10)} ${iso.slice(11, 16)}(마닐라)`);
  return { doc: built.doc, text: built.text };
}

let inFlight = false;
const sameManilaDay = (a: number, b: number) => Math.floor((a + 8 * 3600_000) / 86_400_000) === Math.floor((b + 8 * 3600_000) / 86_400_000);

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

    const retry: string[] = [];
    const results = await Promise.all(
      picks.map(async (r) => {
        const member = teamMember(r.team);
        if (!member) return null;
        if (r.file) {
          const t0 = Date.now();
          const base = { member, task: r.task, tools: ['회사 장부 매입 읽기'] };
          try {
            const f = await (deps.buildFile ?? buildRoutineFile)(r.file, now);
            return { r, member, doc: f.doc, res: { ...base, ok: true, text: f.text, ms: Date.now() - t0 } };
          } catch (e) {
            // AI 사용료가 들지 않으니 다음에 앱을 열 때 다시 해 본다. 실패 글은 하루 한 번만(열 때마다 쌓이지 않게).
            logError('teamRoutine.file', e);
            retry.push(r.id);
            if (!opts.only && sameManilaDay(last[`${r.id}:fail`] ?? 0, now)) return null;
            last[`${r.id}:fail`] = now;
            return { r, member, res: { ...base, ok: false, text: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 } };
          }
        }
        const res = await deps.run(member, routineTask(r, now));
        return { r, member, res };
      }),
    );
    if (retry.length) {
      for (const id of retry) delete last[id];
      await AsyncStorage.setItem(LAST_KEY, JSON.stringify(last)).catch(() => {});
    }
    for (const x of results) {
      if (!x) continue;
      saveTeamRun(toEntry([x.res], new Date().toISOString())).catch(() => {});
      // 전체 보고서는 그 팀 대화방에, 도로시 대화에는 결론 한 줄 + 방 링크(놓치지 않게 — rooms.teamReportPosts).
      // 보고서는 파일로 본다(사장님 기준): 보관함에 PDF(+표가 있으면 엑셀)로 저장하고 방·도로시 대화 둘 다에 링크.
      const doc = x.res.ok && deps.saveDoc ? ('doc' in x && x.doc) || reportDoc(x.member, x.r.label, x.res.text, new Date(now).toISOString()) : null;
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
