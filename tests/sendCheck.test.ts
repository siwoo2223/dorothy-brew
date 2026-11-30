// 보내기 전 금액·내부 정보 검사(sendCheck): 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkOutgoing, extractMoney, moneyLine, parseNeverShare, redCodes, unackedRed } from '../src/lib/sendCheck';

test('extractMoney reads ₱ and ₩ forms without adding them', () => {
  const m = extractMoney('운임 ₱12,400, 통관 30만원, 서류 KRW 50,000, 보관 P1,500, 픽업 2,000 페소, 잔액 1,000원이에요');
  assert.deepEqual(
    m.map((x) => `${x.cur}:${x.amount}`),
    ['PHP:12400', 'KRW:300000', 'KRW:50000', 'PHP:1500', 'PHP:2000', 'KRW:1000'],
  );
  assert.equal(moneyLine(m), '₱12,400 · ₩300,000 · ₩50,000 · ₱1,500 · ₱2,000 · ₩1,000');
  // Codes like DRY35 or 원가 are not money.
  assert.deepEqual(extractMoney('DRY35 원가 확인'), []);
});

test('MIXED_SUM is red when ₱ and ₩ are summed on one line; separate lines are only a hint', () => {
  const red = checkOutgoing('운임 ₱10,000 + 통관 ₩200,000 = 합계 ₱15,000');
  assert.deepEqual(redCodes(red), ['MIXED_SUM']);
  const hint = checkOutgoing('운임 ₱10,000\n한국 통관 ₩200,000 (따로 청구)');
  assert.deepEqual(hint.map((w) => `${w.code}:${w.level}`), ['MIXED_CUR:yellow']);
  assert.deepEqual(checkOutgoing('운임 ₱10,000, 보관 ₱500'), []);
});

test('NEVER_SHARE: built-in words and the owner list', () => {
  const w = checkOutgoing('이번 마진은 빼고 ₱12,000 으로 드릴게요', { neverShare: [] });
  assert.deepEqual(redCodes(w), ['NEVER_SHARE']);
  const own = checkOutgoing('ABC Lines 통해서 보내요', { neverShare: ['abc lines'] });
  assert.equal(own[0].code, 'NEVER_SHARE');
  assert.deepEqual(own[0].spans, ['abc lines']);
  assert.deepEqual(checkOutgoing('내일 출항합니다'), []);
});

test('OTHER_CUSTOMER only when the recipient is a customer', () => {
  const customers = [{ name: '가나다상회' }, { name: '라마바푸드', nameEn: 'Ramaba Foods' }];
  const w = checkOutgoing('라마바푸드 잔액도 같이 정리했어요', { recipient: '가나다상회 김사장', customers });
  assert.deepEqual(redCodes(w), ['OTHER_CUSTOMER']);
  assert.deepEqual(w[0].spans, ['라마바푸드']);
  // English name counts too.
  assert.equal(checkOutgoing('same as ramaba foods', { recipient: '가나다상회', customers })[0]?.code, 'OTHER_CUSTOMER');
  // Mentioning the recipient's own name is fine.
  assert.deepEqual(checkOutgoing('가나다상회 화물 도착했어요', { recipient: '가나다상회', customers }), []);
  // Recipient is not a customer (e.g. a coloader) → customer names are normal.
  assert.deepEqual(checkOutgoing('라마바푸드 화물 부킹 부탁해요', { recipient: '포워더 단톡', customers }), []);
});

test('unackedRed: only warnings the owner did not confirm', () => {
  const w = checkOutgoing('마진 포함 ₱1,000 + ₩10,000 합계');
  assert.deepEqual(redCodes(w).sort(), ['MIXED_SUM', 'NEVER_SHARE']);
  assert.equal(unackedRed(w, ['MIXED_SUM']).length, 1);
  assert.equal(unackedRed(w, ['MIXED_SUM', 'NEVER_SHARE']).length, 0);
  assert.equal(unackedRed(w, undefined).length, 2);
});

test('parseNeverShare trims, dedupes and drops 1-char words', () => {
  assert.deepEqual(parseNeverShare('콜로더A\n, 콜로더a ,x,\n내부 단가표'), ['콜로더A', '내부 단가표']);
});
