// 2026-12-10 #229 답장 초안 위 상대 원문 찾기(순수 부분).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bareEmail, mailQuote, roomQuote } from '../src/lib/originalLookup';

const m = (conversation: string, sender: string, text: string, time: number) => ({ app: '카카오톡', conversation, sender, text, time });

test('bareEmail', () => {
  assert.equal(bareEmail('GCash Support <Help@GCash.com>'), 'help@gcash.com');
  assert.equal(bareEmail('a@b.co'), 'a@b.co');
  assert.equal(bareEmail('이름만'), '');
});

test('roomQuote: 그 방 최근 3줄, 다른 방은 빼고, 단체방이면 보낸 사람', () => {
  const msgs = [m('김사장님', '김사장님', '하나', 1), m('김사장님', '김사장님', '둘', 2), m('다른방', 'x', '무시', 3), m('김사장님', '김사장님', '셋', 4), m('김사장님', '김사장님', '넷', 5)];
  assert.equal(roomQuote(msgs, '김사장님'), '둘\n셋\n넷');
  assert.equal(roomQuote([m('팀방', 'A', '안녕', 1), m('팀방', 'B', '확인 부탁', 2)], '팀방'), 'A: 안녕\nB: 확인 부탁');
  assert.equal(roomQuote(msgs, '없는방'), '');
});

test('mailQuote: 같은 스레드 우선, 없으면 최근 것', () => {
  const mails = [
    { id: 'a|~|1', threadId: 'a|~|T1', from: 'x', subject: '최근 메일', date: '', snippet: '최근 내용', unread: false },
    { id: 'a|~|2', threadId: 'a|~|T2', from: 'x', subject: 'Re: 티켓', date: '', snippet: '티켓 답변입니다', unread: false },
  ];
  assert.equal(mailQuote(mails, 'T2'), 'Re: 티켓 — 티켓 답변입니다');
  assert.equal(mailQuote(mails, 'a|~|T2'), 'Re: 티켓 — 티켓 답변입니다');
  assert.equal(mailQuote(mails), '최근 메일 — 최근 내용');
  assert.equal(mailQuote([], 'T1'), '');
});
