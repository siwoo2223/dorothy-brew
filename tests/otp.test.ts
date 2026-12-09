// 인증번호 막기(otpVerdict)와 바깥 글이 시킨 지우기·완료 막기(isOutsideBlocked): 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isOutsideBlocked, otpVerdict, ownerAskedChange } from '../src/lib/otp';

test('otpVerdict: labelled code or a code from a recent 인증 SMS', () => {
  assert.equal(otpVerdict('인증번호 482913 알려 드려요'), true);
  assert.equal(otpVerdict('your OTP is 5521'), true);
  // Same digits as a recent verification SMS → blocked even without a label.
  assert.equal(otpVerdict('482913 이거예요', ['[Web발신] 본인확인 인증번호 [482913] 타인 노출 금지']), true);
  // A number that is not in any 인증 SMS passes.
  assert.equal(otpVerdict('DRY35 견적 1200 확인 부탁드려요', ['[Web발신] 인증번호 [482913]']), false);
  // A non-verification SMS does not count.
  assert.equal(otpVerdict('482913 이거예요', ['택배 482913 도착 예정']), false);
  // No 4–8 digit run → never blocked.
  assert.equal(otpVerdict('인증 끝났어요'), false);
});

test('isOutsideBlocked: destructive tools after outside text need the owner', () => {
  const outside = { outside: true };
  for (const t of ['forget', 'delete_task', 'delete_routine', 'complete_task', 'complete_followup']) {
    assert.equal(isOutsideBlocked(t, {}, outside), true, t);
  }
  assert.equal(isOutsideBlocked('set_briefing_time', { off: true }, outside), true);
  assert.equal(isOutsideBlocked('set_briefing_time', { hour: 7 }, outside), false);
  assert.equal(isOutsideBlocked('add_task', {}, outside), false);
  // Not an outside turn, or the owner asked himself → allowed.
  assert.equal(isOutsideBlocked('forget', {}, { outside: false }), false);
  assert.equal(isOutsideBlocked('forget', {}, { outside: true, askedToRemember: true }), false);
  assert.equal(isOutsideBlocked('complete_task', {}, { outside: true, askedToChange: ownerAskedChange('이 사진 보고 그 할 일 완료해 줘') }), false);
  assert.equal(ownerAskedChange('이 메일 읽어 줘'), false);
});
