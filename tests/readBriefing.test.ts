import assert from 'node:assert/strict';
import test from 'node:test';

import { pickBriefCache } from '../src/lib/screenLinks';

test("pickBriefCache: today's cache is used as is", () => {
  const c = { day: '2026-11-30', text: '오늘 정리', builtAt: '' };
  assert.equal(pickBriefCache(c, '2026-11-30'), c);
});

test('pickBriefCache: an older day, empty text or no cache means build a new one', () => {
  assert.equal(pickBriefCache({ day: '2026-11-29', text: '어제 정리' }, '2026-11-30'), null);
  assert.equal(pickBriefCache({ day: '2026-11-30', text: '  ' }, '2026-11-30'), null);
  assert.equal(pickBriefCache(null, '2026-11-30'), null);
  assert.equal(pickBriefCache(undefined, '2026-11-30'), null);
});
