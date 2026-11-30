import assert from 'node:assert/strict';
import { test } from 'node:test';

import { keyboardPad } from '../src/lib/keyboardPad.ts';

test('키보드 닫힘이면 비우지 않는다', () => {
  assert.equal(keyboardPad(0, 0), 0);
  assert.equal(keyboardPad(-5, 0), 0);
});
test('창이 안 줄어드는 폰(가장자리까지 그림): 키보드 높이만큼 비운다', () => {
  assert.equal(keyboardPad(300, 0), 300);
});
test('폰이 창을 일부·전부 줄여 줬으면 그만큼 덜 비운다', () => {
  assert.equal(keyboardPad(300, 120), 180);
  assert.equal(keyboardPad(300, 300), 0);
  assert.equal(keyboardPad(300, 350), 0);
});
