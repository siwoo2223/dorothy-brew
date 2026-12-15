// 도로시 대화 여러 개([새 대화]): 만들기·제목(첫 말 자동, 고치기)·지우기(main·팀 방은 못 지움)·목록·저장·안 읽은 수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addRoomTurn,
  appendTarget,
  autoTitle,
  createTalk,
  deleteTalk,
  emptyRooms,
  isTalkRoom,
  MAIN_ROOM,
  newTalkId,
  renameTalk,
  roomLabel,
  scopeState,
  roomRows,
  sanitizeRooms,
  totalUnread,
  validRoomId,
  withAutoTitle,
} from '../src/lib/rooms';
import { loadRooms, saveRooms } from '../src/lib/roomStorage';
import type { AppState } from '../src/lib/store';
import type { ChatTurn } from '../src/lib/types';

const turn = (id: string, role: 'user' | 'assistant', text: string, at: string): ChatTurn => ({ id, role, text, createdAt: at });

test('talk ids: new ids are valid rooms; main and team rooms are not talks', () => {
  const id = newTalkId(Date.parse('2026-12-15T00:00:00Z'), 'ab12cd');
  assert.ok(isTalkRoom(id));
  assert.ok(validRoomId(id));
  assert.equal(appendTarget(id), id);
  assert.ok(!isTalkRoom(MAIN_ROOM));
  assert.ok(!isTalkRoom('logistics'));
  assert.ok(!isTalkRoom('t-'));
  assert.ok(!isTalkRoom('t-../../x'));
});

test('create: an empty conversation shows in the list right away, under main', () => {
  const s = createTalk(emptyRooms(), 't-abc-1', '2026-12-15T01:00:00Z');
  assert.deepEqual(s.turns['t-abc-1'], []);
  assert.equal(createTalk(s, 't-abc-1', 'later'), s); // 두 번 만들지 않음
  assert.equal(createTalk(s, 'logistics', 'x'), s);
  const rows = roomRows([turn('m', 'user', 'hi', '2026-12-14T00:00:00Z')], s);
  assert.deepEqual(rows.map((r) => r.id), [MAIN_ROOM, 't-abc-1']);
  assert.equal(rows[1].label, '새 대화');
  assert.equal(rows[1].lastAt, '2026-12-15T01:00:00Z');
});

test('title: auto from the first owner message (attachment tags dropped, cut), owner title wins, blank = auto again', () => {
  assert.equal(autoTitle('📷 📎×2 가나푸드 견적 다시 뽑아줘\n자세히'), '가나푸드 견적 다시 뽑아줘');
  assert.equal(autoTitle('가'.repeat(50)).length, 30);
  let s = createTalk(emptyRooms(), 't-abc-1', 't0');
  s = withAutoTitle(s, 't-abc-1', { role: 'assistant', text: '안녕하세요' });
  assert.equal(s.info['t-abc-1'].title, undefined);
  s = withAutoTitle(s, 't-abc-1', { role: 'user', text: '코인 시세 정리' });
  assert.equal(roomLabel('t-abc-1', s.info['t-abc-1']), '코인 시세 정리');
  assert.equal(withAutoTitle(s, 't-abc-1', { role: 'user', text: '다른 말' }), s); // 첫 말만
  s = renameTalk(s, 't-abc-1', '  비트겟   정리 ');
  assert.equal(s.info['t-abc-1'].title, '비트겟 정리');
  assert.equal(s.info['t-abc-1'].titleSet, true);
  s = renameTalk(s, 't-abc-1', '   ');
  assert.equal(s.info['t-abc-1'].title, undefined);
  assert.equal(renameTalk(s, 'logistics', 'x'), s);
});

test('delete: only user conversations; main and team rooms stay', () => {
  let s = createTalk(emptyRooms(), 't-abc-1', 't0');
  s = addRoomTurn(s, 't-abc-1', turn('1', 'user', 'x', 't1'));
  s = addRoomTurn(s, 'logistics', turn('2', 'assistant', 'y', 't2'));
  const d = deleteTalk(s, 't-abc-1');
  assert.equal(d.turns['t-abc-1'], undefined);
  assert.equal(d.info['t-abc-1'], undefined);
  assert.equal(deleteTalk(s, 'logistics'), s);
  assert.equal(deleteTalk(s, MAIN_ROOM), s);
  assert.equal(deleteTalk(d, 't-abc-1'), d);
});

test('context: a conversation sees only its own turns and no main summary', () => {
  let rooms = createTalk(emptyRooms(), 't-abc-1', 't0');
  rooms = addRoomTurn(rooms, 't-abc-1', turn('1', 'user', '새 대화 말', 't1'));
  const st = { chat: [turn('m', 'user', '메인 말', 't0')], chatSummary: '메인 요약', chatSummaryUpto: 1, rooms } as unknown as AppState;
  const scoped = scopeState(st, 't-abc-1');
  assert.deepEqual(scoped.chat.map((t) => t.text), ['새 대화 말']);
  assert.equal(scoped.chatSummary, '');
  assert.equal(scopeState(st, MAIN_ROOM), st);
  assert.deepEqual(scopeState(st, 't-none-1').chat, []);
});

test('unread counts include conversations; saving keeps an empty new conversation', async () => {
  let s = createTalk(emptyRooms(), 't-abc-1', '2026-12-15T00:00:00Z');
  s = addRoomTurn(s, 't-abc-1', turn('a', 'assistant', '답', '2026-12-15T00:01:00Z'));
  assert.equal(totalUnread(s), 1);
  const empty = createTalk(emptyRooms(), 't-new-1', 't0');
  const data = new Map<string, string>();
  const kv = { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v), removeItem: async (k: string) => void data.delete(k) };
  await saveRooms(null, empty, kv);
  const back = await loadRooms(kv);
  assert.deepEqual(back.rooms.turns['t-new-1'], []);
  assert.equal(back.rooms.info['t-new-1'].createdAt, 't0');
  assert.deepEqual(sanitizeRooms(JSON.parse(JSON.stringify(back.rooms))), back.rooms);
});
