// 입금 계좌 변경 요청 메일 경고(bankAlert): 한국어·영어·타갈로그 문구, 아닌 것, 본 메일 거르기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bankAlertText, findBankChangeMails, isBankChangeText, senderName } from '../src/lib/bankAlert';
import { isBankChangeText as fromInbox } from '../src/lib/inbox';

test('bank-change phrases are caught in Korean, English and Tagalog', () => {
  for (const t of [
    '안녕하세요, 저희 계좌가 변경되었습니다. 아래 계좌로 입금 부탁드립니다.',
    '이번 달부터 새 입금 계좌로 보내 주세요',
    'Please note our bank account has been changed effective today.',
    'Kindly use our new bank account for the next invoice.',
    'Please pay into this new account instead.',
    'Paalala po: pinalitan na po namin ang aming account, dito na po magbayad.',
    'Gamitin po ang bagong account namin para sa bayad.',
  ]) assert.equal(isBankChangeText(t), true, t);
});

test('ordinary mail is not flagged', () => {
  for (const t of [
    '',
    '입금 확인했습니다. 감사합니다.',
    '계좌번호 알려 주시면 보내 드릴게요',
    'Your account statement for November is ready.',
    'Salamat po sa bayad, natanggap na po namin.',
    'Container DRY35 departure moved to Dec 5.',
  ]) assert.equal(isBankChangeText(t), false, t);
});

test('inbox re-exports the same check', () => {
  assert.equal(fromInbox, isBankChangeText);
});

test('only unseen mails with the phrase in subject or snippet', () => {
  const mails = [
    { id: 'a', from: '"Supplier Co" <ar@supplier.example>', subject: 'Change of bank account', snippet: 'Please update your records' },
    { id: 'b', from: 'x@y.example', subject: 'Invoice', snippet: 'Kindly use our new bank account' },
    { id: 'c', from: 'z@y.example', subject: 'Hello', snippet: 'See you tomorrow' },
  ];
  assert.deepEqual(findBankChangeMails(mails, []).map((m) => m.id), ['a', 'b']);
  assert.deepEqual(findBankChangeMails(mails, ['a']).map((m) => m.id), ['b']);
  assert.equal(senderName(mails[0].from), 'Supplier Co');
  assert.equal(senderName('<only@addr.example>'), 'only@addr.example');
  const text = bankAlertText(findBankChangeMails(mails, []));
  assert.match(text, /저장해 둔 번호로 전화/);
  assert.match(text, /Supplier Co — Change of bank account/);
});
