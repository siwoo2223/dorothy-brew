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
import type { Followup, Task } from './types';

const MAP_KEY = 'dorothy.teams.map';
const PAGE_AT_KEY = 'dorothy.teams.pageAt';
/** 드라이브 판을 다시 쓰는 간격. */
const PAGE_EVERY_MS = 3 * 3600_000;
export const TEAM_PAGE_DIR = 'wiki/팀';
export const TEAM_PAGE_NAME = '팀 현황.md';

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
  await AsyncStorage.setItem(PAGE_AT_KEY, String(now.getTime())).catch(() => {});
}
