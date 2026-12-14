/**
 * 대화방(여러 대화): 지금까지의 하나뿐인 대화는 그대로 '도로시 대화(main)'이고, 그 옆에 팀별 대화방(팀원 id —
 * 'logistics' 등)이 붙는다. 순수 계산만 — 저장은 roomStorage.ts, 상태는 store.tsx.
 *
 * - main 은 예전 저장 칸(dorothy.chat)을 그대로 쓴다: 옮길 것이 없어서 예전 대화·백업이 그대로 main 으로 읽힌다.
 * - 다른 방의 말은 rooms.turns[방 id] 에 두고, 말마다 room 을 적어 둔다(보관함·검색·주제별 대화에서 어느 방인지 보이게).
 * - appendChat 에 방을 안 주면(예전 호출 45곳) 늘 main. 모르는 방 id 를 주면 잃지 않게 main 으로.
 */
import { sanitizeChat } from './chatWindow';
import { TEAM, teamMember, type TeamMember } from './team';
import type { ChatTurn } from './types';

export const MAIN_ROOM = 'main';

/** 방 하나의 곁정보. seenAt = 사장님이 그 방을 마지막으로 본 시각(안 읽은 수 세기). */
export type RoomInfo = { createdAt: string; seenAt?: string; title?: string };

/** 저장소의 방 상태: 방 id → 말 목록, 방 id → 곁정보. main 은 여기 없다(AppState.chat). */
export type RoomsState = { turns: Record<string, ChatTurn[]>; info: Record<string, RoomInfo> };

export const emptyRooms = (): RoomsState => ({ turns: {}, info: {} });

/** 방에 남겨 둘 최근 말 수. 넘치면 오래된 말은 보관함 파일(chat-archive)로 옮긴다. */
export const ROOM_KEEP = 120;
export const ROOM_SLACK = 20;

const TEAM_IDS = new Set<string>(TEAM.map((m) => m.id));

/** 팀 대화방인가(방 id = 팀원 id). */
export const isTeamRoom = (id: unknown): boolean => typeof id === 'string' && TEAM_IDS.has(id);

/** 쓸 수 있는 방 id 인가(main 포함). */
export function validRoomId(id: unknown): id is string {
  return id === MAIN_ROOM || isTeamRoom(id);
}

/** 팀 대화방의 팀원(아니면 null). */
export function roomMember(id: unknown): TeamMember | null {
  return isTeamRoom(id) ? teamMember(id) : null;
}

/** 사람이 읽는 방 이름. */
export function roomLabel(id: string, info?: RoomInfo): string {
  if (id === MAIN_ROOM) return '도로시';
  const m = roomMember(id);
  if (m) return `${m.emoji} ${m.name}`;
  return info?.title?.trim() || '대화';
}

/** 대화 속 링크로 그 방을 연다(screenLinks: dorothy:/room?code=…). */
export const roomLink = (id: string): string => `dorothy:/room?code=${encodeURIComponent(id)}`;

/** 저장소에서 읽은 방 상태를 화면이 그릴 수 있는 모양으로: 모르는 방은 빼고, 말은 sanitizeChat, room 은 그 방으로. */
export function sanitizeRooms(raw: unknown): RoomsState {
  const out = emptyRooms();
  const r = raw && typeof raw === 'object' ? (raw as Partial<RoomsState>) : {};
  const turns = r.turns && typeof r.turns === 'object' ? r.turns : {};
  const info = r.info && typeof r.info === 'object' ? r.info : {};
  for (const [id, list] of Object.entries(turns)) {
    if (!validRoomId(id) || id === MAIN_ROOM) continue;
    out.turns[id] = sanitizeChat(list).map((t) => (t.room === id ? t : { ...t, room: id }));
  }
  for (const [id, v] of Object.entries(info)) {
    if (!validRoomId(id) || id === MAIN_ROOM || !v || typeof v !== 'object') continue;
    const x = v as RoomInfo;
    out.info[id] = {
      createdAt: typeof x.createdAt === 'string' ? x.createdAt : '',
      ...(typeof x.seenAt === 'string' && x.seenAt ? { seenAt: x.seenAt } : {}),
      ...(typeof x.title === 'string' && x.title.trim() ? { title: x.title.trim().slice(0, 40) } : {}),
    };
  }
  return out;
}

/** 방에 말 하나를 붙인 새 상태(그 방 목록만 새 배열 — 저장은 바뀐 방만). 처음 쓰는 방이면 곁정보도 만든다. */
export function addRoomTurn(s: RoomsState, room: string, turn: ChatTurn): RoomsState {
  const t = turn.room === room ? turn : { ...turn, room };
  const list = s.turns[room] ?? [];
  const info = s.info[room] ?? { createdAt: t.createdAt };
  return { turns: { ...s.turns, [room]: [...list, t] }, info: s.info[room] ? s.info : { ...s.info, [room]: info } };
}

/** 어느 방이든 그 id 의 말을 고친다(못 찾으면 그대로). 초안 카드 상태처럼 '어느 방인지 모르는' 고침에 쓴다. */
export function patchRoomTurn(s: RoomsState, turnId: string, fn: (t: ChatTurn) => ChatTurn): RoomsState {
  for (const [room, list] of Object.entries(s.turns)) {
    const i = list.findIndex((t) => t.id === turnId);
    if (i < 0) continue;
    const next = [...list];
    next[i] = fn(list[i]);
    return { ...s, turns: { ...s.turns, [room]: next } };
  }
  return s;
}

/** 어느 방이든 그 id 의 말을 뺀다. */
export function removeRoomTurn(s: RoomsState, turnId: string): RoomsState {
  for (const [room, list] of Object.entries(s.turns)) {
    if (!list.some((t) => t.id === turnId)) continue;
    return { ...s, turns: { ...s.turns, [room]: list.filter((t) => t.id !== turnId) } };
  }
  return s;
}

/** 방 하나를 비운다(곁정보는 남김 — 팀 방은 다시 쓰인다). */
export function clearRoomTurns(s: RoomsState, room: string): RoomsState {
  if (!s.turns[room]?.length) return s;
  return { ...s, turns: { ...s.turns, [room]: [] } };
}

/** 그 방을 지금 봤다고 적는다(새 말이 없으면 그대로 — 쓸데없이 저장하지 않게). */
export function markSeen(s: RoomsState, room: string, nowIso: string): RoomsState {
  const list = s.turns[room] ?? [];
  const last = list[list.length - 1]?.createdAt ?? '';
  const cur = s.info[room];
  if (!last || (cur?.seenAt && cur.seenAt >= last)) return s;
  return { ...s, info: { ...s.info, [room]: { ...(cur ?? { createdAt: list[0]?.createdAt ?? nowIso }), seenAt: nowIso } } };
}

/** 안 읽은 말 수: 마지막으로 본 뒤에 온 도로시(팀원) 말. 한 번도 안 열었으면 도로시 말 전부. */
export function unreadCount(turns: readonly ChatTurn[] | undefined, seenAt?: string): number {
  let n = 0;
  for (const t of turns ?? []) if (t.role === 'assistant' && (!seenAt || String(t.createdAt) > seenAt)) n++;
  return n;
}

export type RoomRow = { id: string; label: string; lastAt: string; lastText: string; unread: number; count: number };

const oneLine = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** 방 목록: main 이 맨 앞, 그다음 말이 있는 방을 최근 순으로. */
export function roomRows(main: readonly ChatTurn[], s: RoomsState): RoomRow[] {
  const row = (id: string, list: readonly ChatTurn[]): RoomRow => {
    const last = list[list.length - 1];
    return {
      id,
      label: roomLabel(id, s.info[id]),
      lastAt: last?.createdAt ?? '',
      lastText: oneLine(last?.text ?? '').slice(0, 80),
      unread: id === MAIN_ROOM ? 0 : unreadCount(list, s.info[id]?.seenAt),
      count: list.length,
    };
  };
  const others = Object.entries(s.turns)
    .filter(([id, list]) => id !== MAIN_ROOM && validRoomId(id) && list.length)
    .map(([id, list]) => row(id, list))
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return [row(MAIN_ROOM, main), ...others];
}

/** 팀 방들의 안 읽은 수(팀 화면 배지). */
export function teamUnread(s: RoomsState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of TEAM) {
    const n = unreadCount(s.turns[m.id], s.info[m.id]?.seenAt);
    if (n) out[m.id] = n;
  }
  return out;
}

/** 모든 방의 안 읽은 수 합(대화 머리줄 배지). */
export const totalUnread = (s: RoomsState): number => Object.values(teamUnread(s)).reduce((a, b) => a + b, 0);

/** 넘친 방의 오래된 말(보관함으로 옮길 것). 넘치지 않았으면 빈 목록. */
export function overflowTurns(list: readonly ChatTurn[], keep = ROOM_KEEP, slack = ROOM_SLACK): ChatTurn[] {
  return list.length > keep + slack ? list.slice(0, list.length - keep) : [];
}

/** main + 모든 방의 말을 한 줄로(날짜순). 검색·주제별 대화용. */
export function allRoomTurns(main: readonly ChatTurn[], s: RoomsState | undefined): ChatTurn[] {
  const rooms = Object.values(s?.turns ?? {}).flat();
  if (!rooms.length) return [...main];
  return [...main, ...rooms].sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
}

/** 검색 결과·목록 앞에 붙일 방 표시('[🚢 물류운영팀 방] '). main 이면 ''. */
export function roomTag(t: Pick<ChatTurn, 'room'>): string {
  return t.room && t.room !== MAIN_ROOM ? `[${roomLabel(t.room)} 방] ` : '';
}

const firstLine = (text: string) =>
  String(text ?? '')
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').replace(/\*\*/g, '').trim())
    .find(Boolean) ?? '';

/**
 * 팀 보고서를 어디에 올릴지: 전체 보고서는 그 팀 대화방에, 도로시 대화(main)에는 결론 한 줄 + 방 링크.
 * (사장님이 놓치지 않게 main 에도 늘 한 줄은 남는다. 초안이 있으면 그것도 한 줄에 적는다.)
 */
export function teamReportPosts(member: TeamMember, title: string, full: string, opts: { ok: boolean; draft: boolean }): { room: string; roomText: string; mainText: string } {
  const head = firstLine(full.replace(/^📋[^\n]*\n/, '')).slice(0, 90);
  const mainText = [
    `📋 ${member.emoji} ${member.name} · ${title}${opts.ok ? '' : ' (못 함)'}`,
    head ? `> ${head}` : '',
    `${opts.draft ? '✍️ 보낼 글 초안이 있어요. ' : ''}[${member.name} 대화방에서 전체 보기](${roomLink(member.id)})`,
  ]
    .filter(Boolean)
    .join('\n');
  return { room: member.id, roomText: full, mainText };
}

/**
 * 저장돼 있던 방 상태(stored)에, 못 읽던 사이 메모리에서 새로 생긴 말을 합친다(id 기준, 날짜순). 곁정보는 저장된 것 위에 메모리 것.
 */
export function mergeRooms(stored: RoomsState, memory: RoomsState): RoomsState {
  const out: RoomsState = { turns: { ...stored.turns }, info: { ...stored.info, ...memory.info } };
  for (const [room, list] of Object.entries(memory.turns)) {
    const have = new Set((out.turns[room] ?? []).map((t) => t.id));
    const add = list.filter((t) => !have.has(t.id));
    if (add.length) out.turns[room] = [...(out.turns[room] ?? []), ...add].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }
  return out;
}

export const isRoomsState = (v: unknown): v is RoomsState =>
  !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as RoomsState).turns === 'object' && typeof (v as RoomsState).info === 'object';

/** team_dispatch·할 일 나눠 주기로 돈 팀원 보고서를 그 팀 대화방에 남길 글. */
export function dispatchRoomText(r: { member: TeamMember; task: string; ok: boolean; text: string; ms: number }): string {
  const task = oneLine(r.task.split('\n')[0] ?? '').slice(0, 120);
  return [
    `📋 ${r.member.emoji} ${r.member.name} · 팀장이 맡긴 일 (${Math.max(1, Math.round(r.ms / 1000))}초)`,
    task ? `맡긴 일: ${task}` : '',
    '',
    r.ok ? r.text.trim() || '(빈 보고서)' : `이번엔 못 했어요: ${r.text}`,
  ]
    .filter((x, i) => x || i === 2)
    .join('\n');
}

/** appendChat 이 말을 놓을 곳: 방을 안 줬거나 main 이거나 모르는 방이면 main(말을 잃지 않게), 아니면 그 방. */
export function appendTarget(room?: string | null): string {
  return room && room !== MAIN_ROOM && validRoomId(room) ? room : MAIN_ROOM;
}
