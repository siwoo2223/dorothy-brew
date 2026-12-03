// 대화 화면에 그릴 범위(창): 접힌 창은 첫 줄에 고정되고, '더 보기'는 30개씩, 찾아갈 말은 그 위 5개까지.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { COLLAPSE_AFTER, GROW_STEP, growWindow, hiddenCount, missingRows, VISIBLE_RECENT, windowForTarget, windowStart } from '../src/lib/chatWindow';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);

test('short chats are drawn whole', () => {
  assert.equal(windowStart(10, VISIBLE_RECENT, null, ids(10)), 0);
  assert.equal(windowStart(COLLAPSE_AFTER, VISIBLE_RECENT, null, ids(COLLAPSE_AFTER)), 0);
});

test('hiddenCount around COLLAPSE_AFTER and long chats', () => {
  assert.equal(hiddenCount(COLLAPSE_AFTER - 1), 0);
  assert.equal(hiddenCount(COLLAPSE_AFTER), 0);
  assert.equal(hiddenCount(COLLAPSE_AFTER + 1), COLLAPSE_AFTER + 1 - VISIBLE_RECENT);
  assert.equal(hiddenCount(330), 330 - VISIBLE_RECENT);
});

test('without a cutoff the window is the last `shown` turns', () => {
  const all = ids(100);
  assert.equal(windowStart(100, 20, null, all), 80);
  assert.equal(windowStart(100, 50, null, all), 50);
});

test('an append does not move the start when the cutoff is pinned', () => {
  const before = ids(100);
  const start = windowStart(100, 20, null, before);
  const cutoff = before[start];
  const after = ids(101);
  assert.equal(windowStart(101, 20, cutoff, after), start);
  const later = ids(140);
  assert.equal(windowStart(140, 20, cutoff, later), start);
});

test('a missing cutoff (trimmed or deleted) falls back to sliding', () => {
  assert.equal(windowStart(100, 20, 'gone', ids(100)), 80);
});

test('growing past the cutoff expands upward', () => {
  const all = ids(100);
  const cutoff = all[80];
  const shown = growWindow(20);
  assert.equal(shown, 20 + GROW_STEP);
  assert.equal(windowStart(100, shown, cutoff, all), 100 - shown);
  assert.equal(growWindow(50), 50 + GROW_STEP);
  assert.equal(windowStart(100, 200, cutoff, all), 0);
});

test('windowForTarget includes the target and 5 above', () => {
  const all = ids(330);
  const shown = windowForTarget(330, 100);
  assert.equal(shown, 235);
  assert.equal(windowStart(330, shown, all[310], all), 95);
  assert.equal(windowForTarget(330, 325), VISIBLE_RECENT);
  assert.equal(windowStart(330, windowForTarget(330, 2), null, all), 0);
});

test('missingRows counts rows that never laid out', () => {
  assert.equal(missingRows(['a', 'b', 'c'], new Set(['a', 'b', 'c'])), 0);
  assert.equal(missingRows(['a', 'b', 'c'], new Set(['a'])), 2);
});
