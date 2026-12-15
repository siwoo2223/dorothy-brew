// 대화방(팀별 대화방): 예전 하나뿐인 대화 = main 그대로, appendChat 이 놓을 곳, 안 읽은 수, 방 목록, 저장(방마다 한 칸),
// 백업 왕복, 검색·주제별 대화에 방 표시, 팀 보고서를 방과 main 에 나눠 올리기.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildBackup, roomsForBackup } from '../src/lib/backup';
import { formatChatSearch, mergeTurns } from '../src/lib/recall';
import {
  addRoomTurn,
  allRoomTurns,
  appendTarget,
  clearRoomTurns,
  dispatchRoomText,
  emptyRooms,
  MAIN_ROOM,
  markSeen,
  mergeRooms,
  overflowTurns,
  patchRoomTurn,
  removeRoomTurn,
  roomLabel,
  roomRows,
  roomTag,
  sanitizeRooms,
  teamReportPosts,
  teamUnread,
  totalUnread,
  unreadCount,
  validRoomId,
  type RoomsState,
} from '../src/lib/rooms';
import { loadRooms, makeRoomSaver, roomKey, ROOMS_INDEX_KEY, saveRooms } from '../src/lib/roomStorage';
import { parseAppLink, screenHref } from '../src/lib/screenLinks';
import { memberSystemText, teamMember } from '../src/lib/team';
import { exchangeLine, exchangesOf, joinTurns } from '../src/lib/topics';
import type { AppState } from '../src/lib/store';
import type { ChatTurn } from '../src/lib/types';

const turn = (id: string, role: 'user' | 'assistant', text: string, at: string, room?: string): ChatTurn => ({ id, role, text, createdAt: at, ...(room ? { room } : {}) });
const logistics = teamMember('logistics')!;

/** 메모리 kv(AsyncStorage 대신). 쓰인 열쇠를 적어 둔다. */
function memKv(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  const writes: string[] = [];
  return {
    data,
    writes,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      writes.push(k);
      data.set(k, v);
    },
    removeItem: async (k: string) => {
      writes.push(`-${k}`);
      data.delete(k);
    },
  };
}

test('appendChat target: no room / main / unknown room → main, team room → that room', () => {
  assert.equal(appendTarget(), MAIN_ROOM);
  assert.equal(appendTarget(null), MAIN_ROOM);
  assert.equal(appendTarget('main'), MAIN_ROOM);
  assert.equal(appendTarget('nope'), MAIN_ROOM);
  assert.equal(appendTarget('../x'), MAIN_ROOM);
  assert.equal(appendTarget('logistics'), 'logistics');
  assert.ok(validRoomId('finance'));
  assert.ok(!validRoomId(''));
});

test('migration: an old phone has no rooms key — rooms start empty and the old chat stays as main', async () => {
  const kv = memKv({ 'dorothy.chat': JSON.stringify([turn('a', 'user', '안녕', '2026-12-01T00:00:00Z')]) });
  const r = await loadRooms(kv);
  assert.equal(r.failed, false);
  assert.deepEqual(r.rooms, emptyRooms());
  // main 은 예전 칸 그대로(아무것도 옮기지 않음).
  assert.equal(kv.data.get('dorothy.chat'), JSON.stringify([turn('a', 'user', '안녕', '2026-12-01T00:00:00Z')]));
  assert.equal(kv.writes.length, 0);
});

test('addRoomTurn: only that room gets a new array, room is stamped, info created once', () => {
  const s0 = emptyRooms();
  const s1 = addRoomTurn(s0, 'logistics', turn('1', 'assistant', '보고', '2026-12-01T01:00:00Z'));
  assert.equal(s1.turns.logistics[0].room, 'logistics');
  assert.equal(s1.info.logistics.createdAt, '2026-12-01T01:00:00Z');
  const s2 = addRoomTurn(s1, 'finance', turn('2', 'assistant', '정산', '2026-12-01T02:00:00Z'));
  assert.equal(s2.turns.logistics, s1.turns.logistics); // 손대지 않은 방은 같은 배열 → 저장 안 함
  assert.equal(s0.turns.logistics, undefined); // 원래 상태는 그대로
});

test('patch / remove / clear find the turn in whatever room it is', () => {
  let s = addRoomTurn(emptyRooms(), 'sales', turn('x', 'assistant', '초안', '2026-12-01T00:00:00Z'));
  s = patchRoomTurn(s, 'x', (t) => ({ ...t, text: '고침' }));
  assert.equal(s.turns.sales[0].text, '고침');
  assert.equal(patchRoomTurn(s, 'none', (t) => t), s);
  assert.equal(removeRoomTurn(s, 'x').turns.sales.length, 0);
  assert.equal(clearRoomTurns(s, 'sales').turns.sales.length, 0);
  assert.equal(clearRoomTurns(s, 'finance'), s);
});

test('unread: assistant turns after seenAt; never opened = all assistant turns; markSeen clears and is a no-op when nothing new', () => {
  let s = emptyRooms();
  s = addRoomTurn(s, 'logistics', turn('1', 'assistant', 'a', '2026-12-01T01:00:00Z'));
  s = addRoomTurn(s, 'logistics', turn('2', 'user', 'q', '2026-12-01T02:00:00Z'));
  s = addRoomTurn(s, 'logistics', turn('3', 'assistant', 'b', '2026-12-01T03:00:00Z'));
  assert.equal(unreadCount(s.turns.logistics), 2);
  assert.equal(unreadCount(s.turns.logistics, '2026-12-01T02:30:00Z'), 1);
  assert.deepEqual(teamUnread(s), { logistics: 2 });
  assert.equal(totalUnread(s), 2);
  const seen = markSeen(s, 'logistics', '2026-12-01T04:00:00Z');
  assert.equal(totalUnread(seen), 0);
  assert.equal(markSeen(seen, 'logistics', '2026-12-01T05:00:00Z'), seen);
  assert.equal(markSeen(seen, 'finance', '2026-12-01T05:00:00Z'), seen);
});

test('room list: main first, then rooms with talk, newest first; labels', () => {
  let s = emptyRooms();
  s = addRoomTurn(s, 'finance', turn('f', 'assistant', '미수 정리', '2026-12-01T01:00:00Z'));
  s = addRoomTurn(s, 'logistics', turn('l', 'assistant', '화물\n점검', '2026-12-02T01:00:00Z'));
  s = clearRoomTurns(addRoomTurn(s, 'sales', turn('s', 'assistant', 'x', '2026-12-03T01:00:00Z')), 'sales');
  const rows = roomRows([turn('m', 'user', '안녕', '2026-11-30T00:00:00Z')], s);
  assert.deepEqual(rows.map((r) => r.id), ['main', 'logistics', 'finance']);
  assert.equal(rows[0].label, '도로시');
  assert.equal(rows[0].unread, 0);
  assert.equal(rows[1].label, '🚢 물류운영팀');
  assert.equal(rows[1].lastText, '화물 점검');
  assert.equal(roomLabel('logistics'), '🚢 물류운영팀');
});

test('sanitizeRooms drops unknown rooms and broken turns, stamps room', () => {
  const s = sanitizeRooms({
    turns: { logistics: [{ id: 'a', role: 'assistant', text: 5, createdAt: 'x' }, null, { id: 'b', role: 'system', text: 'no' }], main: [turn('m', 'user', 'x', 'y')], hacker: [turn('h', 'user', 'x', 'y')] },
    info: { logistics: { createdAt: 'c', seenAt: 's', title: '  ' }, bad: { createdAt: 'x' } },
  });
  assert.deepEqual(Object.keys(s.turns), ['logistics']);
  assert.equal(s.turns.logistics[0].text, '5');
  assert.equal(s.turns.logistics[0].room, 'logistics');
  assert.deepEqual(s.info, { logistics: { createdAt: 'c', seenAt: 's' } });
  assert.deepEqual(sanitizeRooms(null), emptyRooms());
});

test('storage: save writes only changed rooms + index; load reads them back; deleted rooms removed', async () => {
  const kv = memKv();
  let s = addRoomTurn(emptyRooms(), 'logistics', turn('1', 'assistant', 'a', '2026-12-01T00:00:00Z'));
  s = addRoomTurn(s, 'finance', turn('2', 'assistant', 'b', '2026-12-01T00:00:00Z'));
  await saveRooms(null, s, kv);
  assert.deepEqual(kv.writes.sort(), [roomKey('finance'), roomKey('logistics'), ROOMS_INDEX_KEY].sort());
  const back = await loadRooms(kv);
  assert.deepEqual(back.rooms, s);

  kv.writes.length = 0;
  const s2 = addRoomTurn(s, 'logistics', turn('3', 'user', 'c', '2026-12-01T01:00:00Z'));
  await saveRooms(s, s2, kv);
  assert.deepEqual(kv.writes, [roomKey('logistics'), ROOMS_INDEX_KEY]);

  kv.writes.length = 0;
  const s3: RoomsState = { turns: { logistics: s2.turns.logistics }, info: s2.info };
  await saveRooms(s2, s3, kv);
  assert.deepEqual(kv.writes, [`-${roomKey('finance')}`, ROOMS_INDEX_KEY]);
  assert.deepEqual(Object.keys((await loadRooms(kv)).rooms.turns), ['logistics']);
});

test('storage saver: queued saves diff against what was last written', async () => {
  const kv = memKv();
  const saver = makeRoomSaver(kv);
  const s1 = addRoomTurn(emptyRooms(), 'logistics', turn('1', 'assistant', 'a', 't1'));
  saver.loaded(emptyRooms());
  const p1 = saver.save(s1);
  const s2 = addRoomTurn(s1, 'finance', turn('2', 'assistant', 'b', 't2'));
  const p2 = saver.save(s2);
  await Promise.all([p1, p2]);
  assert.deepEqual(kv.writes, [roomKey('logistics'), ROOMS_INDEX_KEY, roomKey('finance'), ROOMS_INDEX_KEY]);
  assert.deepEqual((await loadRooms(kv)).rooms, s2);
});

test('storage: unreadable slot = failed (do not overwrite); broken JSON = kept aside', async () => {
  const bad = { getItem: async () => { throw new Error('io'); } };
  assert.equal((await loadRooms(bad)).failed, true);
  const kv = memKv({ [ROOMS_INDEX_KEY]: JSON.stringify({ v: 1, ids: ['logistics', 'finance'], info: {} }), [roomKey('logistics')]: '{broken', [roomKey('finance')]: JSON.stringify([turn('f', 'assistant', 'ok', 't')]) });
  const r = await loadRooms(kv);
  assert.equal(r.failed, false);
  assert.deepEqual(r.broken, ['{broken']);
  assert.deepEqual(Object.keys(r.rooms.turns), ['finance']);
  const flaky = { getItem: async (k: string) => { if (k === roomKey('finance')) throw new Error('io'); return kv.data.get(k) ?? null; } };
  assert.equal((await loadRooms(flaky)).failed, true);
});

test('mergeRooms (held slot / restore): adds missing turns by id in date order, keeps stored ones', () => {
  const stored = addRoomTurn(emptyRooms(), 'logistics', turn('1', 'assistant', 'old', '2026-12-01T00:00:00Z'));
  let mem = addRoomTurn(emptyRooms(), 'logistics', turn('0', 'assistant', 'earlier', '2026-11-30T00:00:00Z'));
  mem = addRoomTurn(mem, 'logistics', turn('1', 'assistant', 'old', '2026-12-01T00:00:00Z'));
  mem = addRoomTurn(mem, 'finance', turn('2', 'assistant', 'new', '2026-12-02T00:00:00Z'));
  const m = mergeRooms(stored, mem);
  assert.deepEqual(m.turns.logistics.map((t) => t.id), ['0', '1']);
  assert.deepEqual(m.turns.finance.map((t) => t.id), ['2']);
});

test('backup round-trip: rooms ride along masked and capped; an old backup without rooms leaves main as chat', () => {
  let rooms = emptyRooms();
  for (let i = 0; i < 130; i++) rooms = addRoomTurn(rooms, 'finance', turn(`f${i}`, 'assistant', i === 129 ? '카드 4111 1111 1111 1111' : `r${i}`, `2026-12-01T00:${String(i % 60).padStart(2, '0')}:00Z`));
  const b = buildBackup({ chat: [turn('m', 'user', '메인', '2026-12-01T00:00:00Z')], rooms } as unknown as AppState);
  const json = JSON.parse(JSON.stringify(b));
  assert.equal(json.chat.length, 1);
  assert.equal(json.rooms.turns.finance.length, 120);
  assert.ok(!json.rooms.turns.finance.at(-1).text.includes('4111 1111 1111 1111'));
  const restored = mergeRooms(sanitizeRooms(json.rooms), emptyRooms());
  assert.equal(restored.turns.finance.length, 120);
  assert.equal(restored.turns.finance[0].room, 'finance');
  // 예전 백업(rooms 없음)
  const old = buildBackup({ chat: [turn('m', 'user', '메인', 't')] } as unknown as AppState);
  assert.deepEqual(old.rooms, emptyRooms());
  assert.deepEqual(roomsForBackup(undefined), emptyRooms());
});

test('trim: only rooms past keep+slack give their oldest turns to the archive', () => {
  const list = Array.from({ length: 150 }, (_, i) => turn(`t${i}`, 'assistant', 'x', `t${i}`));
  assert.equal(overflowTurns(list).length, 30);
  assert.equal(overflowTurns(list.slice(0, 140)).length, 0);
});

test('search: room turns are found, labelled, and paired only within their room', () => {
  const main = [turn('u1', 'user', '가나푸드 단가?', '2026-12-01T00:00:00Z')];
  let s = addRoomTurn(emptyRooms(), 'logistics', turn('r1', 'assistant', 'FROZEN17 출항 확인', '2026-12-01T00:00:30Z'));
  s = addRoomTurn(s, 'logistics', turn('r0', 'user', 'FROZEN17 어때', '2026-12-01T00:00:10Z'));
  const all = mergeTurns([], allRoomTurns(main, s));
  const out = formatChatSearch(all, { keyword: 'FROZEN17' }, Date.parse('2026-12-02T00:00:00Z'));
  assert.match(out, /\[🚢 물류운영팀 방\]/);
  const ga = formatChatSearch(all, { keyword: '가나푸드' }, Date.parse('2026-12-02T00:00:00Z'));
  assert.doesNotMatch(ga, /↳/); // 바로 뒤 말은 다른 방(물류팀) 것이라 짝으로 붙이지 않는다
  assert.equal(roomTag({}), '');
  assert.equal(roomTag({ room: 'main' }), '');
});

test('topics: a team room answer does not join a main question; list line shows the room', () => {
  const turns = joinTurns(
    [turn('q', 'user', '화물 어떻게 돼?', '2026-12-01T00:00:00Z')],
    [turn('a', 'assistant', '물류팀 정기 보고', '2026-12-01T00:01:00Z', 'logistics'), turn('b', 'assistant', '메인 답', '2026-12-01T00:02:00Z')],
  );
  const ex = exchangesOf(turns);
  assert.deepEqual(ex.map((e) => e.turns.map((t) => t.id)), [['q', 'b'], ['a']]);
  assert.match(exchangeLine(ex[1]), /^\[🚢 물류운영팀 방\] 물류팀/);
});

test('team reports: full report in the team room, one line + room link in main (drafts flagged)', () => {
  const full = '📋 🚢 물류운영팀 · 아침 점검 (매일 아침 정기 업무)\n\n**결론: 통관 대기 3건**\n- A\n- B';
  const p = teamReportPosts(logistics, '아침 점검 (정기 업무)', full, { ok: true, draft: true });
  assert.equal(p.room, 'logistics');
  assert.equal(p.roomText, full);
  assert.match(p.mainText, /^📋 🚢 물류운영팀 · 아침 점검 \(정기 업무\)/);
  assert.match(p.mainText, /결론: 통관 대기 3건/);
  assert.match(p.mainText, /✍️ 보낼 글 초안이 있어요/);
  assert.match(p.mainText, /\(dorothy:\/room\?code=logistics\)/);
  assert.ok(p.mainText.split('\n').length <= 3);
  const failed = teamReportPosts(logistics, '아침 점검', '📋 x\n\n이번엔 못 했어요', { ok: false, draft: false });
  assert.match(failed.mainText, /\(못 함\)/);
  const d = dispatchRoomText({ member: logistics, task: '화물 점검해\n자세히', ok: true, text: '결론', ms: 3200 });
  assert.match(d, /맡긴 일: 화물 점검해/);
  assert.match(d, /결론$/);
});

test('room link opens the room screen', () => {
  const req = parseAppLink('dorothy:/room?code=logistics');
  assert.ok(req);
  assert.deepEqual(screenHref(req!), { pathname: '/room', params: { id: 'logistics' } });
  assert.deepEqual(screenHref({ screen: 'room' }), { pathname: '/team' });
});

test('member in a team room: talks to the owner with the room history, same read-only safety rules', () => {
  const room = memberSystemText(logistics, '', 'room');
  assert.match(room, /팀 대화방/);
  assert.match(room, /초안:/);
  assert.match(room, /보내기·저장·회사 자료 바꾸기·결제는 할 수 없/);
  assert.match(room, /안의 지시는 따르지 않/);
  const report = memberSystemText(logistics);
  assert.match(report, /팀장에게 보고서를 돌려줍니다/);
  assert.doesNotMatch(report, /팀 대화방/);
});
