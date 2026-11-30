// 배 일정 변경(scheduleChanges): 송장마다 한 줄인 서버 행을 항차·출입항·새 날짜로 묶기, 출처 이름, 출처 없는 서버,
// 본 줄 거르기, 아침 브리핑에 붙이기. 순수 함수(서버·저장소 안 씀).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withScheduleChanges, SCHED_CHANGE_HEADING } from '../src/lib/briefItems';
import * as s from '../src/lib/scheduleChanges';

const raw = (id: number, shipment: number, voyage: number, field: string, oldDate: string, newDate: string, applied = 0, at = '2026-11-30 10:00:00') => ({
  id,
  shipment_id: shipment,
  voyage_id: voyage,
  field,
  old_date: oldDate,
  new_date: newDate,
  applied,
  created_at: at,
});
const rows = [
  raw(1, 101, 7, 'dep', '2026-12-03', '2026-12-05'),
  raw(2, 102, 7, 'dep', '2026-12-03', '2026-12-05'),
  raw(3, 103, 7, 'dep', '2026-12-03', '2026-12-05', 1),
  raw(4, 104, 8, 'arr', '2026-12-10', '2026-12-12', 0, '2026-11-30 11:00:00'),
  raw(5, 105, 8, 'arr', '2026-12-10', '2026-12-11', 2), // folded by the server
  { id: 6, voyage_id: 9, field: 'eta', new_date: '2026-12-01' }, // unknown field
].map(s.toSchedRow).filter((r): r is s.SchedRow => !!r);

test('per-shipment rows are grouped by voyage, field and new date', () => {
  assert.equal(rows.length, 5);
  const g = s.groupChanges(rows, []);
  assert.equal(g.length, 2);
  assert.equal(g[0].key, '8|arr|2026-12-12'); // newest first
  const dep = g.find((x) => x.key === '7|dep|2026-12-05')!;
  assert.equal(dep.shipments, 3);
  assert.equal(dep.pending, 2);
  assert.equal(dep.handled, 1);
  assert.deepEqual(dep.oldDates, ['2026-12-03']);
});

test('source labels, including a server without *_src columns', () => {
  assert.equal(s.srcLabel('est'), '선사 추적·예정');
  assert.equal(s.srcLabel('ACT'), '선사 추적·실제');
  assert.equal(s.srcLabel('manual'), '수동 입력');
  assert.equal(s.srcLabel(null), '출처 모름');
  const g = s.groupChanges(rows, []).find((x) => x.field === 'dep')!;
  const v = s.toVoyage({ id: 7, voyage_code: 'DRY35', departure_date: '2026-12-05', arrival_date: '2026-12-12', departure_date_src: 'est', shipsgo_checked_at: '2026-11-30 10:05:00' })!;
  assert.equal(s.changeLine(g, v), 'DRY35 출항 12/3 → 12/5 (선사 추적·예정, 11/30 10:05 확인) · 화물 3건 · KF 안내 대기 2건 · 안내함(또는 뺌) 1건');
  const old = s.toVoyage({ id: 7, voyage_code: 'DRY35', departure_date: '2026-12-06', arrival_date: '2026-12-12' })!;
  assert.equal(old.depSrc, null);
  assert.equal(s.changeLine(g, old), 'DRY35 출항 12/3 → 12/5 (출처 모름) · 지금 항차 일정은 12/6 · 화물 3건 · KF 안내 대기 2건 · 안내함(또는 뺌) 1건');
  assert.match(s.changeLine(g, undefined), /^항차 #7 출항 12\/3 → 12\/5 \(항차 정보 못 읽음\)/);
});

test('seen rows are not alerted again; a new row in a seen group brings it back', () => {
  const seen = s.addSeen([], rows.map((r) => r.id));
  assert.equal(s.groupChanges(rows, seen).length, 0);
  const more = [...rows, s.toSchedRow(raw(9, 106, 7, 'dep', '2026-12-03', '2026-12-05'))!];
  const g = s.groupChanges(more, seen);
  assert.equal(g.length, 1);
  assert.equal(g[0].shipments, 4);
  assert.equal(s.addSeen(seen, ['1', '9']).length, seen.length + 1);
});

test('turn text says what it is based on and that nothing is sent', () => {
  const t = s.changeTurnText(['A', 'B'], 1);
  assert.match(t, /^🚢 배 일정이 바뀌었어요\n• A\n• B\n• 그 밖에 1건 더\n\n/);
  assert.match(t, /확인 못 했어요/);
  assert.match(t, /도로시가 보내지 않아요/);
  assert.deepEqual(s.parseRows('{"rows":[{"id":1}],"has_more":false}'), [{ id: 1 }]);
  assert.deepEqual(s.parseRows('not json'), []);
});

test('morning brief gets the last 24 hours of changes once', () => {
  const now = Date.parse('2026-11-30T09:00:00+08:00');
  const recent = [
    { at: new Date(now - 2 * 3600e3).toISOString(), line: 'DRY35 출항 12/3 → 12/5' },
    { at: new Date(now - 30 * 3600e3).toISOString(), line: 'old' },
  ];
  const lines = s.recentLines(recent, now);
  assert.deepEqual(lines, ['DRY35 출항 12/3 → 12/5']);
  const text = withScheduleChanges('**🔑 오늘 먼저 할 일**\n- 하나\n', lines);
  assert.ok(text.endsWith(`${SCHED_CHANGE_HEADING}\n- DRY35 출항 12/3 → 12/5\n`));
  assert.equal(withScheduleChanges(text, lines), text);
  assert.equal(withScheduleChanges('글', []), '글');
});
