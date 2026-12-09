// 알림 예약의 순수 판단: 읽을 수 없는 시각은 예약하지 않고, 곧 울릴 오늘 아침 알림은 지우지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { briefKeepSet, validReminderDate } from '../src/lib/notifications';

test('validReminderDate: Invalid Date and non-dates are rejected', () => {
  assert.equal(validReminderDate(new Date(NaN)), false);
  assert.equal(validReminderDate(new Date('내일쯤')), false);
  assert.equal(validReminderDate('2026-12-01T09:00:00+08:00'), false);
  assert.equal(validReminderDate(undefined), false);
  assert.equal(validReminderDate(new Date('2026-12-01T09:00:00+08:00')), true);
});

test('briefKeepSet: today\'s brief due in 10 s (inside the 30 s re-arm window) is kept', () => {
  const now = Date.parse('2026-12-01T06:59:50+08:00');
  const slots = [
    { id: 'daily-brief-20261201-0700', at: Date.parse('2026-12-01T07:00:00+08:00') },
    { id: 'daily-brief-20261202-0700', at: Date.parse('2026-12-02T07:00:00+08:00') },
  ];
  const keep = briefKeepSet(now, slots);
  assert.ok(keep.has('daily-brief-20261201-0700'));
  assert.ok(keep.has('daily-brief-20261202-0700'));
});

test('briefKeepSet: a slot already past is not kept; bad times are ignored', () => {
  const now = Date.parse('2026-12-01T07:00:05+08:00');
  const keep = briefKeepSet(now, [
    { id: 'daily-brief-20261201-0700', at: Date.parse('2026-12-01T07:00:00+08:00') },
    { id: 'bad', at: NaN },
  ]);
  assert.equal(keep.size, 0);
});
