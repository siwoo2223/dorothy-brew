import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pickRecentShot, RECENT_SHOT_MS, type ShotAsset } from '../src/lib/recentShot';

const now = Date.UTC(2026, 11, 5, 0, 44);
const a = (id: string, filename: string, agoMs: number, secs = false): ShotAsset => ({
  id,
  filename,
  uri: `file:///storage/emulated/0/DCIM/${filename}`,
  creationTime: secs ? Math.floor((now - agoMs) / 1000) : now - agoMs,
  width: 1080,
  height: 2340,
});

test('pickRecentShot: 10분 안의 최신 스크린샷만', () => {
  const list = [a('1', 'IMG_0001.jpg', 30_000), a('2', 'Screenshot_20261205-084400_KakaoTalk.jpg', 60_000), a('3', 'Screenshot_old.jpg', RECENT_SHOT_MS + 1)];
  assert.equal(pickRecentShot(list, now, new Set())?.id, '2');
  assert.equal(pickRecentShot(list, now, new Set(['2'])), null);
  assert.equal(pickRecentShot([a('3', 'Screenshot_old.jpg', RECENT_SHOT_MS + 1)], now, new Set()), null);
  assert.equal(pickRecentShot([a('4', 'Screenshot_x.png', 5_000, true)], now, new Set())?.id, '4');
});
