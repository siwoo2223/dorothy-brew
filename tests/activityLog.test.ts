// '도로시가 한 일' 기록의 순수 부분(activityLog).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { filterOf, groupByManilaDay, kindForTool, parseActivity, pushEntry, type ActivityEntry } from '../src/lib/activityLog';

const e = (id: string, at: string, kind: ActivityEntry['kind'] = 'sent'): ActivityEntry => ({ id, kind, what: id, at });

test('pushEntry keeps newest first and caps the list', () => {
  let l: ActivityEntry[] = [];
  for (let i = 0; i < 5; i++) l = pushEntry(l, e(`a${i}`, `2026-11-30T0${i}:00:00Z`), 3);
  assert.deepEqual(l.map((x) => x.id), ['a4', 'a3', 'a2']);
});

test('groupByManilaDay uses Manila dates', () => {
  // 2026-11-29T17:00Z = 11/30 01:00 in Manila.
  const g = groupByManilaDay([e('x', '2026-11-29T15:00:00Z'), e('y', '2026-11-29T17:00:00Z'), e('z', '2026-11-30T03:00:00Z')]);
  assert.deepEqual(g.map((d) => [d.day, d.items.map((i) => i.id)]), [['2026-11-30', ['z', 'y']], ['2026-11-29', ['x']]]);
});

test('kinds, filters and parsing', () => {
  assert.equal(kindForTool('add_task'), 'task');
  assert.equal(kindForTool('forget'), 'memory');
  assert.equal(kindForTool('calendar_create_event'), 'calendar');
  assert.equal(kindForTool('call_phone'), 'call');
  assert.equal(kindForTool('read_messages'), null);
  assert.equal(filterOf('cancelled'), 'sent');
  assert.equal(filterOf('memory'), 'made');
  assert.equal(filterOf('bg'), 'bg');
  assert.deepEqual(parseActivity('not json'), []);
  assert.deepEqual(parseActivity(JSON.stringify([e('ok', '2026-11-30T00:00:00Z'), { bad: 1 }])).map((x) => x.id), ['ok']);
});
