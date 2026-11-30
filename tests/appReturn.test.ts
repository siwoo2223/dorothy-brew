// '열면 바로 듣기': 도로시가 연 다른 화면(사진 고르기·공유 창·전화 앱)에서 돌아온 것은 새로 연 것이 아니다.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { _resetExternalLaunchForTests, EXTERNAL_LAUNCH_WINDOW_MS, markExternalLaunch, wasExternalLaunch } from '../src/lib/appReturn';

beforeEach(() => _resetExternalLaunchForTests());

test('no mark → a reopen is a reopen', () => {
  assert.equal(wasExternalLaunch(1_000_000), false);
});

test('mark then background → external, and the flag is used once', () => {
  markExternalLaunch(1_000_000);
  assert.equal(wasExternalLaunch(1_000_200), true);
  assert.equal(wasExternalLaunch(1_000_200), false);
});

test('background long after the mark (picker failed to open, owner left later) → a real reopen', () => {
  markExternalLaunch(1_000_000);
  assert.equal(wasExternalLaunch(1_000_000 + EXTERNAL_LAUNCH_WINDOW_MS + 1), false);
});

test('background before the mark (an older trip) → not this launch', () => {
  markExternalLaunch(1_000_000);
  assert.equal(wasExternalLaunch(990_000), false);
});

test('never been in the background → false', () => {
  markExternalLaunch(1_000_000);
  assert.equal(wasExternalLaunch(0), false);
});
