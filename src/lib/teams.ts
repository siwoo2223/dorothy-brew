/**
 * 업무 분업(팀): 저장(이 폰) + 팀별 판 만들기 + Leo-Brain 'wiki/팀/팀 현황.md'에 하루 몇 번 적기.
 * 판은 사장님 기기와 사장님 드라이브에만 둔다 — 아무에게도 보내지 않는다.
 * 순수 계산은 teamsText.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as brain from './brain';
import * as inbox from './inbox';
import { safeSlice } from './jsonSafe';
import { maskText } from './secretMask';
import { roomGroupKey } from './srcLink';
import {
  assignTeam,
  buildTeamBoard,
  parseTeamMap,
  teamBoardText,
  type Team,
  type TeamFollowup,
  type TeamMap,
  type TeamRoom,
  type TeamTask,
} from './teamsText';
import { readAutoTally, readReportTally, readTeamLog } from './teamLog';
import { teamLevels, type TeamLevel } from './teamLevel';
import { buildProgress, progressText, type AutoStates, type TeamProgress } from './teamProgress';
import type { TeamMemberId } from './team';
import type { Followup, Task } from './types';

const MAP_KEY = 'dorothy.teams.map';
const PAGE_AT_KEY = 'dorothy.teams.pageAt';
/** 드라이브 판을 다시 쓰는 간격. */
const PAGE_EVERY_MS = 3 * 3600_000;
export const TEAM_PAGE_DIR = 'wiki/팀';
export const TEAM_PAGE_NAME = '팀 현황.md';
export const PROGRESS_PAGE_NAME = '팀별 진행.md';

export async function readTeamMap(): Promise<TeamMap> {
  return parseTeamMap(await AsyncStorage.getItem(MAP_KEY).catch(() => null));
}

export async function setTeam(target: { room?: string; id?: string }, team: Team | null): Promise<TeamMap> {
  const next = assignTeam(await readTeamMap(), target, team);
  await AsyncStorage.setItem(MAP_KEY, JSON.stringify(next));
  return next;
}

/** 최근 메시지를 방별로 묶는다(가린 글로, 마지막 글은 80자). */
async function recentRooms(hours: number): Promise<TeamRoom[]> {
  const msgs = await inbox.collectMessages({ sinceMs: Date.now() - hours * 3600_000, limit: 2000 }).catch(() => []);
  const by = new Map<string, TeamRoom & { who: Set<string> }>();
  for (const m of msgs) {
    const key = roomGroupKey(m);
    const name = m.conversation || m.sender || key;
    const cur = by.get(key) ?? { key, name, count: 0, last: 0, lastText: '', senders: 0, who: new Set<string>() };
    cur.count++;
    if (m.sender) cur.who.add(m.sender);
    if (m.time >= cur.last) {
      cur.last = m.time;
      cur.lastText = safeSlice(`${m.sender ? `${m.sender}: ` : ''}${maskText(String(m.text ?? ''), { otp: true })}`.replace(/\s+/g, ' ').trim(), 80);
    }
    by.set(key, cur);
  }
  return [...by.values()].map(({ who, ...r }) => ({ ...r, senders: who.size }));
}

/** 팀별 판 글. only = 한 팀만. */
export async function teamOverview(state: { tasks: Task[]; followups: Followup[] }, opts: { only?: Team | null; hours?: number } = {}): Promise<string> {
  const hours = Math.min(Math.max(opts.hours ?? 48, 1), 336);
  const [map, rooms] = await Promise.all([readTeamMap(), recentRooms(hours)]);
  const tasks: TeamTask[] = state.tasks.filter((t) => !t.done).map((t) => ({ id: t.id, title: t.title, dueAt: t.dueAt, notes: t.notes }));
  const followups: TeamFollowup[] = state.followups
    .filter((f) => !f.done)
    .map((f) => ({ id: f.id, who: f.who, what: f.what, direction: f.direction, dueAt: (f as { dueAt?: string }).dueAt }));
  const board = buildTeamBoard({ rooms, tasks, followups, map });
  return teamBoardText(board, { only: opts.only ?? null, hours });
}

/** Leo-Brain wiki/팀/팀 현황.md 를 3시간에 한 번 새로 쓴다(폰에서만, Leo-Brain이 연결돼 있을 때). */
export async function teamPageIfDue(state: { tasks: Task[]; followups: Followup[] }, now = new Date()): Promise<void> {
  const last = Number(await AsyncStorage.getItem(PAGE_AT_KEY).catch(() => null)) || 0;
  if (now.getTime() - last < PAGE_EVERY_MS) return;
  if (!(await brain.brainAvailable())) return;
  const body = await teamOverview(state, { hours: 72 });
  const stamp = now.toLocaleString('ko-KR', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });
  const text = [
    '# 팀 현황 (도로시 자동)',
    '',
    `> ${stamp} 마닐라 시간 기준 · 최근 72시간 카톡방 + 열린 할 일·회신 대기. 도로시가 3시간마다 새로 써요(손으로 고친 내용은 덮어써져요).`,
    '> 팀: 한국 / 마닐라 / 세부 / 개인 / 부업. 틀린 분류는 도로시에게 "○○방은 세부팀이야"라고 말하면 고쳐져요.',
    '',
    body,
    '',
  ].join('\n');
  await brain.writeWikiPage(TEAM_PAGE_DIR, TEAM_PAGE_NAME, text);
  const progress = progressText(await teamProgressNow(state, now.getTime()));
  await brain.writeWikiPage(
    TEAM_PAGE_DIR,
    PROGRESS_PAGE_NAME,
    [
      '# 비서 팀 팀별 진행 (도로시 자동)',
      '',
      `> ${stamp} 마닐라 시간 기준 · 팀마다 자동 업무(켜짐/꺼짐) · 맡은 일(열린 할 일·답할 것·받을 것을 낱말로 나눔) · 최근 가동. 3시간마다 새로 써요.`,
      '> 🟢 일하는 중 = 하루 안에 가동했거나 자동 업무가 켜짐 · 🟡 맡은 일은 있는데 아직 안 움직임 · ⚪ 대기',
      '',
      progress,
      '',
    ].join('\n'),
  );
  await AsyncStorage.setItem(PAGE_AT_KEY, String(now.getTime())).catch(() => {});
}

/** 자동 업무가 켜져 있는지(각 기능의 저장 칸을 그대로 읽는다 — 키는 각 기능 파일과 같다). */
export async function readAutoStates(): Promise<AutoStates> {
  const get = (k: string) => AsyncStorage.getItem(k).catch(() => null);
  const [booking, ship, owner, deposit, dunning, relays, songjang] = await Promise.all([
    get('dorothy.bookingRelay.on'),
    get('dorothy.shipNotice.on'),
    get('dorothy.ownerHunt.on'),
    get('dorothy.depositMatch.on'),
    get('dorothy.dunning'),
    get('dorothy.orderRelays'),
    get('dorothy.songjang.on'),
  ]);
  const json = (raw: string | null): unknown => {
    try {
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { parseRelays }: typeof import('./orderRelay') = require('./orderRelay');
  const relayList = parseRelays(json(relays));
  return {
    bookingRelay: booking !== 'false', // 기본 켜짐(bookingRelaySettings와 같음)
    shipNotice: ship === 'true',
    unidentified: true, // 신원미상 매칭 페이지는 늘 돈다(Leo-Brain 연결 시 3시간마다)
    ownerHunt: owner !== 'false', // 기본 켜짐(ownerHuntSettings와 같음)
    songjang: songjang !== 'false', // 기본 켜짐(songjangSettings와 같음)
    depositMatch: deposit === 'true',
    dunning: (json(dunning) as { on?: unknown } | null)?.on === true,
    orderRelay: relayList.some((r) => r.on),
  };
}

/** 지금의 팀별 진행(화면·페이지 공용). */
export async function teamProgressNow(state: { tasks: Task[]; followups: Followup[] }, now = Date.now()): Promise<TeamProgress[]> {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { ROUTINES, whenLabel }: typeof import('./teamRoutine') = require('./teamRoutine');
  const { readRoutineOn }: typeof import('./teamRoutineTask') = require('./teamRoutineTask');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const [runs, autos, on] = await Promise.all([readTeamLog(), readAutoStates(), readRoutineOn()]);
  const routines = ROUTINES.map((r) => ({ team: r.team, id: r.id, name: `정기: ${r.label}(${whenLabel(r.when)})`, on: !!on[r.id] }));
  return buildProgress({ tasks: state.tasks, followups: state.followups, runs, autos, routines, now });
}

/** 지금의 팀별 레벨(보고서 누적 수 + 끝낸 할 일·회신 + 자동 업무가 한 일). */
export async function teamLevelsNow(state: { tasks: Task[]; followups: Followup[] }, now = Date.now()): Promise<Record<TeamMemberId, TeamLevel>> {
  const [reports, runs, autos] = await Promise.all([readReportTally(), readTeamLog(), readAutoTally()]);
  return teamLevels({ reports, autos, runs, tasks: state.tasks, followups: state.followups, now });
}
