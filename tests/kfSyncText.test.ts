import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BODY_MARK,
  buildPage,
  csvToMarkdown,
  diffCount,
  GONE_NOTE,
  isAutoPage,
  isSensitiveHeader,
  isSensitiveText,
  markGone,
  maskNumbers,
  pageBody,
  pageNameFor,
  parseCsv,
  redactSensitive,
  summaryLine,
  tocPage,
} from '../src/lib/kfSyncText';

// 모두 가짜 값이다(공개 저장소). 실제 이름·번호·비밀번호를 넣지 말 것.

test('table: password and account columns are dropped with every value', () => {
  const src = [
    '| 이름 | 역할 | 비밀번호 | Bank Account | 메모 |',
    '|---|:---:|---|---|---|',
    '| 홍길동 | 매니저 | fakepass-1 | 0000-1111-2222 | 오전 근무 |',
    '| Jane Doe | Staff | fakepass-2 |  | 오후 근무 |',
  ].join('\n');
  const r = redactSensitive(src);
  assert.doesNotMatch(r.text, /fakepass|0000-1111-2222|비밀번호|Account/);
  assert.match(r.text, /^\| 이름 \| 역할 \| 메모 \|$/m);
  assert.match(r.text, /^\| --- \| :---: \| --- \|$/m);
  assert.match(r.text, /^\| 홍길동 \| 매니저 \| 오전 근무 \|$/m);
  assert.match(r.text, /^\| Jane Doe \| Staff \| 오후 근무 \|$/m);
  // 비어 있지 않은 칸만 센다: fakepass 2개 + 계좌 1개.
  assert.equal(r.removed, 3);
});

test('table: other header keywords (ID, PW, PIN, login, 아이디, card, API key) drop the column', () => {
  for (const h of ['ID', 'Employee ID', 'PW', 'PIN', 'Login', '아이디', '카드', 'Card No.', 'API key', 'token', 'TIN', 'SSS No', '여권번호', 'Passport', 'OTP', 'CVV', '인증키']) {
    assert.ok(isSensitiveHeader(h), h);
    const r = redactSensitive(`| 이름 | ${h} |\n|---|---|\n| 홍길동 | SECRETVALUE |`);
    assert.doesNotMatch(r.text, /SECRETVALUE/, h);
    assert.match(r.text, /홍길동/, h);
  }
  for (const h of ['이름', '역할', 'Role', 'Video', 'Idea', 'Pinned', 'Email', '전화', '부서']) assert.ok(!isSensitiveHeader(h), h);
});

test('table: remaining cells are still checked for keywords and long numbers', () => {
  const r = redactSensitive('| 이름 | 메모 |\n|---|---|\n| 홍길동 | pw: fake123 |\n| 김철수 | 계좌 끝 1234 |\n| 이영희 | 사번 1234567890 |');
  assert.doesNotMatch(r.text, /fake123|계좌|1234567890/);
  assert.match(r.text, /\| 홍길동 \| \[가림\] \|/);
  assert.match(r.text, /\| 이영희 \| 사번 \[가림\] \|/);
  assert.equal(r.removed, 3);
});

test('table without a separator row still drops sensitive columns', () => {
  const r = redactSensitive('| 이름 | 비밀번호 |\n| 홍길동 | fakepass |');
  assert.doesNotMatch(r.text, /fakepass/);
  assert.match(r.text, /홍길동/);
});

test('table whose every column is sensitive disappears', () => {
  const r = redactSensitive('앞\n\n| 아이디 | 비번 |\n|---|---|\n| user1 | fake |\n\n뒤');
  assert.doesNotMatch(r.text, /user1|fake|\|/);
  assert.match(r.text, /앞/);
  assert.match(r.text, /뒤/);
});

test('lines: key:value lines with sensitive keywords are dropped (Korean and English)', () => {
  const src = [
    '- 이름: 홍길동',
    '- 비밀번호: fake-1',
    '- 비번 fake-2',
    '- 패스워드는 fake-3',
    'Password: fake-4',
    'Login ID: fake-user',
    'username = fake-user2',
    'OTP 앱은 따로',
    'API key: sk-fake',
    '- 역할: 매니저',
  ].join('\n');
  const r = redactSensitive(src);
  assert.doesNotMatch(r.text, /fake/);
  assert.match(r.text, /이름: 홍길동/);
  assert.match(r.text, /역할: 매니저/);
  assert.equal(r.removed, 8);
});

test('lines: ID only as a standalone word (idea, video, Philippines survive)', () => {
  assert.ok(isSensitiveText('ID: fake'));
  assert.ok(isSensitiveText('카톡 id는 fake'));
  assert.ok(isSensitiveText('user_id fake'));
  for (const s of ['idea: 월요일 회의', 'video call', 'Philippines office', 'valid until', 'Pinned note', 'tinting', 'account for delays', 'business card 디자인', '암호화폐 시세']) {
    assert.ok(!isSensitiveText(s), s);
  }
  const r = redactSensitive('idea: video call every Monday\nID: fake-user');
  assert.equal(r.text, 'idea: video call every Monday');
  assert.equal(r.removed, 1);
});

test('lines: English account/card only when they mean a number', () => {
  assert.ok(isSensitiveText('BDO account no. 000'));
  assert.ok(isSensitiveText('Account: 000'));
  assert.ok(isSensitiveText('bank account of the office'));
  assert.ok(isSensitiveText('card number 000'));
  assert.ok(isSensitiveText('credit card on file'));
  assert.ok(!isSensitiveText('Account Manager: Jane Doe'));
});

test('a sensitive heading drops its whole section; a label line drops the list under it', () => {
  const src = [
    '# 회사',
    '## 계좌 정보',
    '- 은행A: fake-bank-1',
    '### 하위',
    '- 은행B: fake-bank-2',
    '## 업무 규칙',
    '- 9시 출근',
    '비밀번호 목록:',
    '- 메일: fake-mail',
    '- 메신저: fake-chat',
    '',
    '- 다음 줄은 남음',
    '- 로그인 정보',
    '  - 사이트: fake-site',
    '- 끝',
  ].join('\n');
  const r = redactSensitive(src);
  assert.doesNotMatch(r.text, /fake|계좌|비밀번호|로그인/);
  for (const keep of ['# 회사', '## 업무 규칙', '- 9시 출근', '- 다음 줄은 남음', '- 끝']) assert.ok(r.text.includes(keep), keep);
  assert.equal(r.removed, 4 + 3 + 2);
});

test('long numbers are masked; phone numbers and dates are kept', () => {
  const masked = ['1234567890', '1234-5678-9012', '4111 1111 1111 1111', '000-123-456789', '12-3456789-0', '110-123-456789', '001-1234-5678'];
  for (const n of masked) {
    const m = maskNumbers(`번호 ${n} 끝`);
    assert.equal(m.text, '번호 [가림] 끝', n);
    assert.equal(m.removed, 1, n);
  }
  const kept = ['09171234567', '0917 123 4567', '0917-123-4567', '+63 917 123 4567', '+639171234567', '63 917 123 4567', '010-1234-5678', '+82 10-1234-5678', '2026-01-31', '123456789', '02-1234-5678', '02 8123 4567'];
  for (const n of kept) {
    const m = maskNumbers(`번호 ${n} 끝`);
    assert.equal(m.text, `번호 ${n} 끝`, n);
    assert.equal(m.removed, 0, n);
  }
  assert.equal(maskNumbers('A 1234567890, B 0987654321').removed, 2);
});

test('redactSensitive leaves clean text alone', () => {
  const src = '# 업무 규칙\n\n- 9시 출근, 6시 퇴근\n- 금요일 회의\n\n| 이름 | 역할 |\n| --- | --- |\n| 홍길동 | 매니저 |';
  const r = redactSensitive(src);
  assert.equal(r.text, src);
  assert.equal(r.removed, 0);
});

test('csv: quotes, commas, doubled quotes, newlines, pipes, CRLF, BOM', () => {
  const csv = '﻿name,role,note\r\n"Doe, Jane",Staff,"line1\nline2"\r\nKim,"say ""hi""",a|b\r\n,,\r\n';
  assert.deepEqual(parseCsv(csv), [
    ['name', 'role', 'note'],
    ['Doe, Jane', 'Staff', 'line1\nline2'],
    ['Kim', 'say "hi"', 'a|b'],
  ]);
  assert.equal(
    csvToMarkdown(csv),
    ['| name | role | note |', '| --- | --- | --- |', '| Doe, Jane | Staff | line1<br>line2 |', '| Kim | say "hi" | a\\|b |'].join('\n'),
  );
  assert.equal(csvToMarkdown(''), '');
  assert.equal(csvToMarkdown('a,b\n1'), '| a | b |\n| --- | --- |\n| 1 |  |');
});

test('csv → table → redaction drops the password column', () => {
  const md = csvToMarkdown('이름,PW,역할\n홍길동,"fake,pass",매니저\n');
  const r = redactSensitive(md);
  assert.doesNotMatch(r.text, /fake/);
  assert.match(r.text, /\| 홍길동 \| 매니저 \|/);
  assert.equal(r.removed, 1);
});

test('escaped pipes inside cells do not shift columns', () => {
  const r = redactSensitive('| 메모 | 비번 |\n|---|---|\n| a\\|b | fake |');
  assert.equal(r.text, '| 메모 |\n| --- |\n| a\\|b |');
});

test('pageNameFor', () => {
  assert.equal(pageNameFor('직원목록.xlsx'), '직원목록.md');
  assert.equal(pageNameFor('업무 규칙'), '업무 규칙.md');
  assert.equal(pageNameFor('a/b:c*d?"e"<f>|g#h^[i].md'), 'a-b-c-d--e--f--g-h--i-.md');
  assert.equal(pageNameFor('  '), '이름없음.md');
  assert.equal(pageNameFor('x'.repeat(200) + '.pdf'), `${'x'.repeat(80)}.md`);
  // 맥에서 올린 자모 나뉜 이름도 합쳐진 꼴로.
  assert.equal(pageNameFor('직원'.normalize('NFD') + '.md'), '직원.md');
  assert.equal(pageNameFor('Rules v1.2'), 'Rules v1.2.md');
});

test('buildPage / pageBody round trip ignores the header and date', () => {
  const a = buildPage({ sourcePath: '_원본/kf-project/직원목록.md', date: '2026-01-01', body: '# 직원\n\n- 홍길동', removed: 2 });
  const b = buildPage({ sourcePath: '_원본/kf-project/직원목록.md', date: '2026-01-02', body: '# 직원\n\n- 홍길동\n', removed: 2 });
  assert.ok(isAutoPage(a));
  assert.ok(a.includes(BODY_MARK));
  assert.match(a, /원본: `_원본\/kf-project\/직원목록\.md`/);
  assert.match(a, /갱신: 2026-01-01 \(도로시 자동\)/);
  assert.match(a, /여기서 고치면 다음 갱신 때 덮어써져요 — 원본을 고쳐 주세요\./);
  assert.match(a, /민감한 항목 2개를 뺐어요/);
  assert.notEqual(a, b);
  assert.equal(pageBody(a), '# 직원\n\n- 홍길동');
  assert.equal(pageBody(a), pageBody(b));
  assert.doesNotMatch(buildPage({ sourcePath: 'x', date: 'd', body: 'b', removed: 0 }), /민감한 항목/);
  assert.equal(pageBody('그냥 글\n'), '그냥 글');
  assert.ok(!isAutoPage('그냥 글'));
  // 원본 없어짐 알림은 한 번만, 본문은 그대로.
  const gone = markGone(a);
  assert.ok(gone.startsWith(GONE_NOTE));
  assert.equal(markGone(gone), gone);
  assert.equal(pageBody(gone), pageBody(a));
});

test('diffCount counts added and removed lines as a multiset', () => {
  assert.deepEqual(diffCount('a\nb\nc', 'a\nb\nc'), { added: 0, removed: 0 });
  assert.deepEqual(diffCount('a\nb\nc', 'a\nc\nd\ne'), { added: 2, removed: 1 });
  assert.deepEqual(diffCount('a\na', 'a'), { added: 0, removed: 1 });
  assert.deepEqual(diffCount('a\n\n\nb', 'b\na\n'), { added: 0, removed: 0 });
});

test('summaryLine formats and truncates', () => {
  assert.equal(summaryLine([]), null);
  assert.equal(
    summaryLine([
      { name: '직원목록.md', kind: 'changed', added: 3, removed: 1 },
      { name: '업무규칙.md', kind: 'new' },
      { name: '옛자료.md', kind: 'source_gone' },
      { name: '역할.md', kind: 'changed', added: 0, removed: 2 },
      { name: '순서.md', kind: 'changed', added: 0, removed: 0 },
    ]),
    '📚 kf-project 위키 갱신: 직원목록(+3줄 −1줄), 업무규칙(새 페이지), 옛자료(원본 없어짐), 역할(−2줄), 순서(고침)',
  );
  const many = Array.from({ length: 40 }, (_, i) => ({ name: `페이지이름-${i}.md`, kind: 'new' as const }));
  const line = summaryLine(many) ?? '';
  assert.ok(line.length <= 300, String(line.length));
  assert.match(line, / 외 \d+개$/);
  assert.equal(summaryLine([], ['a.pdf']), '📚 kf-project 위키: 읽지 못함: a.pdf');
  assert.equal(summaryLine([{ name: 'x.md', kind: 'new' }], ['a', 'b', 'c', 'd']), '📚 kf-project 위키 갱신: x(새 페이지) (읽지 못함: a, b, c 외 1개)');
});

test('tocPage lists pages sorted with a gone mark', () => {
  const t = tocPage([{ name: '직원목록.md' }, { name: '업무규칙.md', gone: true }]);
  assert.match(t, /^# kf-project 목차/);
  assert.ok(t.indexOf('[[업무규칙]] (원본 없어짐)') < t.indexOf('[[직원목록]]'));
});
