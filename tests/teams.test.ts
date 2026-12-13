// 2026-12-13 업무 분업: 한국 / 마닐라 / 세부 / 개인 / 부업.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assignTeam, buildTeamBoard, emptyTeamMap, guessTeam, parseTeam, parseTeamMap, teamBoardText, UNSORTED } from '../src/lib/teamsText';

describe('parseTeam / guessTeam', () => {
  it('reads team names and aliases', () => {
    assert.equal(parseTeam('세부팀'), '세부');
    assert.equal(parseTeam(' Manila '), '마닐라');
    assert.equal(parseTeam('부업'), '부업');
    assert.equal(parseTeam('영업'), null);
  });
  it('guesses from room names, region before company', () => {
    assert.equal(guessTeam('KF CEBU'), '세부');
    assert.equal(guessTeam('MANILA OFFICE'), '마닐라');
    assert.equal(guessTeam('부산 창고 김실장'), '한국');
    assert.equal(guessTeam('엄마'), '개인');
    assert.equal(guessTeam('미소치킨'), null);
  });
});

describe('buildTeamBoard', () => {
  const room = (name: string, last = 1) => ({ key: `카카오톡 · ${name}`, name, count: 3, last, lastText: '안녕', senders: 2 });
  it('fixed assignments win over guesses; unknown goes to 미분류', () => {
    let map = emptyTeamMap();
    map = assignTeam(map, { room: '미소치킨' }, '부업');
    map = assignTeam(map, { id: 't1' }, '한국');
    const board = buildTeamBoard({
      rooms: [room('KF CEBU', 2), room('미소치킨', 3), room('알수없는방', 1)],
      tasks: [{ id: 't1', title: '서류 정리' }, { id: 't2', title: '마닐라 사무실 월세' }],
      followups: [{ id: 'f1', who: 'MANILA OFFICE', what: '견적 회신' }],
      map,
    });
    assert.deepEqual(board['세부'].rooms.map((r) => r.name), ['KF CEBU']);
    assert.equal(board['세부'].guessed, 1);
    assert.deepEqual(board['부업'].rooms.map((r) => r.name), ['미소치킨']);
    assert.equal(board['부업'].guessed, 0);
    assert.deepEqual(board[UNSORTED].rooms.map((r) => r.name), ['알수없는방']);
    assert.deepEqual(board['한국'].tasks.map((t) => t.id), ['t1']);
    assert.deepEqual(board['마닐라'].tasks.map((t) => t.id), ['t2']);
    assert.deepEqual(board['마닐라'].followups.map((f) => f.id), ['f1']);
    const text = teamBoardText(board, { hours: 48 });
    assert.match(text, /## 세부팀 \(추측으로 넣은 것 1개\)/);
    assert.match(text, /## 개인팀\n- 최근 움직임 없음/);
    assert.match(text, /## 미분류/);
    assert.match(teamBoardText(board, { only: '부업', hours: 48 }), /^## 부업팀/);
  });
});

describe('team map storage', () => {
  it('round-trips and drops unknown teams', () => {
    const map = assignTeam(emptyTeamMap(), { room: 'KF Cebu' }, '세부');
    assert.deepEqual(parseTeamMap(JSON.stringify(map)).rooms, { 'kf cebu': '세부' });
    assert.deepEqual(parseTeamMap('{"rooms":{"a":"영업"},"items":{"b":"개인"}}'), { rooms: {}, items: { b: '개인' } });
    assert.deepEqual(parseTeamMap('broken'), emptyTeamMap());
    assert.deepEqual(assignTeam(map, { room: 'kf cebu' }, null).rooms, {});
  });
});
