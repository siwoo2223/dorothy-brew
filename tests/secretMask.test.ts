// 카드번호·비밀번호·CVV·인증번호 가리기(secretMask): 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cardNetwork, luhnOk, maskNote, maskSecrets, maskText } from '../src/lib/secretMask';

test('luhn and card network prefixes', () => {
  assert.equal(luhnOk('4111111111111111'), true);
  assert.equal(luhnOk('4111111111111112'), false);
  assert.equal(cardNetwork('4111111111111111'), true);
  assert.equal(cardNetwork('5555555555554444'), true);
  assert.equal(cardNetwork('378282246310005'), true);
  assert.equal(cardNetwork('6011111111111117'), true);
  assert.equal(cardNetwork('1234567812345670'), false);
});

test('masks real-looking card numbers, keeps the last 4', () => {
  const r = maskSecrets('카드 4111 1111 1111 1111 로 결제해줘');
  assert.equal(r.text, '카드 카드 ****1111 로 결제해줘');
  assert.deepEqual(r.kinds, ['card']);
  assert.equal(maskText('mc 5555-5555-5555-4444'), 'mc 카드 ****4444');
  assert.equal(maskText('amex 378282246310005.'), 'amex 카드 ****0005.');
});

test('16-digit numbers that are not cards stay (account, B/L, no network prefix, bad Luhn)', () => {
  // Luhn passes but labelled as a bank account → kept.
  assert.equal(maskText('BDO 계좌 4111111111111111 로 입금'), 'BDO 계좌 4111111111111111 로 입금');
  assert.equal(maskText('account no: 5555555555554444'), 'account no: 5555555555554444');
  assert.equal(maskText('B/L 4111111111111111'), 'B/L 4111111111111111');
  // Luhn-valid but no card prefix.
  assert.equal(maskText('1234567812345670'), '1234567812345670');
  // Card prefix but Luhn fails.
  assert.equal(maskText('4111111111111112'), '4111111111111112');
  // Short account numbers are never touched.
  assert.equal(maskText('계좌번호 0012-3456-7890'), '계좌번호 0012-3456-7890');
});

test('passwords: with separator always, bare only when it looks like a secret', () => {
  assert.equal(maskText('비번: abc'), '비번: ****');
  assert.equal(maskText('password=hunter2'), 'password=****');
  assert.equal(maskText('BDO 비밀번호는 Kf2024!! 이야'), 'BDO 비밀번호는 **** 이야');
  assert.equal(maskText('pw 1234'), 'pw ****');
  // Not secrets.
  assert.equal(maskText('비밀번호 바꿨어'), '비밀번호 바꿨어');
  assert.equal(maskText('password reset link 보내줘'), 'password reset link 보내줘');
});

test('cvv and otp', () => {
  assert.equal(maskText('CVV 123'), 'CVV ***');
  assert.equal(maskText('cvc: 4321'), 'cvc: ***');
  assert.equal(maskText('보안코드 987'), '보안코드 ***');
  // OTP only when asked.
  assert.equal(maskText('인증번호 482913'), '인증번호 482913');
  assert.equal(maskText('인증번호 482913', { otp: true }), '인증번호 ******');
  assert.equal(maskText('[Web발신] 인증번호 [482913] 타인 노출 금지', { otp: true }), '[Web발신] 인증번호 [******] 타인 노출 금지');
  // Ordinary amounts and codes are left alone.
  assert.equal(maskText('DRY35 견적 ₱12,400 이에요', { otp: true }), 'DRY35 견적 ₱12,400 이에요');
});

test('maskNote lists what was hidden', () => {
  assert.equal(maskNote([]), '');
  assert.match(maskNote(['card']), /끝 4자리/);
  assert.match(maskNote(['password', 'otp']), /비밀번호.*인증번호/);
});
