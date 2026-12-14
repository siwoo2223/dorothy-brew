// 메일 한 통의 글 만들기(#230): 답장 머리글, 한글 제목·본문, 머리글 끼워 넣기 막기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addressesIn, buildRawMail, encodeHeaderText, headerSafe, MailAddressError, messageIds, parseAddressList, pickReplyHeaders, replySubject, toBase64Url } from '../src/lib/mailCompose';

/** 머리글 부분(빈 줄 앞)을 접힌 줄을 펴서 '이름: 값' 줄들로. */
const headersOf = (raw: string) => raw.split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' ').split('\r\n');
const headerNames = (raw: string) => headersOf(raw).map((l) => l.split(':')[0]);
const bodyOf = (raw: string) => Buffer.from(raw.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n/g, ''), 'base64').toString('utf8');
/** =?UTF-8?B?…?= 토막들을 다시 글로(토막 사이 빈칸은 규칙대로 버린다). */
const decodeWords = (v: string) =>
  v.replace(/\?=\s+=\?UTF-8\?B\?/g, '?==?UTF-8?B?').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_m, b: string) => Buffer.from(b, 'base64').toString('utf8'));
const header = (raw: string, name: string) => headersOf(raw).find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? '';

test('새 메일: 받는 사람·제목·본문이 그대로 들어가고 답장 머리글은 없다', () => {
  const raw = buildRawMail({ to: 'buyer@example.com', subject: 'Quotation', body: 'Hello\nSecond line' });
  assert.deepEqual(headerNames(raw), ['To', 'Subject', 'MIME-Version', 'Content-Type', 'Content-Transfer-Encoding']);
  assert.equal(header(raw, 'To'), 'buyer@example.com');
  assert.equal(header(raw, 'Subject'), 'Quotation');
  assert.equal(bodyOf(raw), 'Hello\r\nSecond line');
});

test('답장: In-Reply-To 와 References 가 들어간다', () => {
  const raw = buildRawMail({ to: 'a@b.com', subject: 'Re: 견적 문의', body: '확인했습니다', inReplyTo: '<m3@mail.b.com>', references: ['<m1@mail.b.com>', '<m3@mail.b.com>'] });
  assert.equal(header(raw, 'In-Reply-To'), '<m3@mail.b.com>');
  assert.equal(header(raw, 'References'), '<m1@mail.b.com> <m3@mail.b.com>');
  assert.equal(decodeWords(header(raw, 'Subject')), 'Re: 견적 문의');
  // References 를 못 받았어도 답장할 메일 하나는 넣는다.
  assert.equal(header(buildRawMail({ to: 'a@b.com', subject: 's', body: 'b', inReplyTo: '<only@x>' }), 'References'), '<only@x>');
});

test('한글 제목: RFC 2047 토막으로, 한 줄 76자 이하, 글자가 깨지지 않는다', () => {
  const subject = 'Re: 12월 2주차 마닐라행 컨테이너 선적 일정과 통관 서류 다시 문의드립니다 — 케이에프로지스틱 (급함) 😀 확인 부탁드려요';
  const raw = buildRawMail({ to: 'a@b.com', subject, body: '본문' });
  const lines = raw.split('\r\n\r\n')[0].split('\r\n');
  assert.ok(lines.every((l) => l.length <= 76), `긴 줄: ${lines.find((l) => l.length > 76)}`);
  assert.ok(lines.filter((l) => l.includes('=?UTF-8?B?')).length > 1, '긴 제목은 여러 토막');
  assert.equal(decodeWords(header(raw, 'Subject')), subject);
  // 머리글에는 한글이 그대로 남지 않는다(7비트만).
  assert.ok(/^[\x00-\x7f]*$/.test(raw.split('\r\n\r\n')[0]));
});

test('한글 본문: base64(UTF-8)로, 줄은 76자 이하, 풀면 그대로', () => {
  const body = `안녕하세요 대표님,\n\n${'지난주 문의드린 선적 건 다시 여쭙니다. '.repeat(30)}\n₱12,500 / ₩300,000\n감사합니다.`;
  const raw = buildRawMail({ to: 'a@b.com', subject: '문의', body });
  assert.equal(bodyOf(raw), body.replace(/\n/g, '\r\n'));
  assert.ok(raw.split('\r\n').every((l) => l.length <= 76));
  assert.equal(header(raw, 'Content-Type'), 'text/plain; charset=UTF-8');
  assert.equal(header(raw, 'Content-Transfer-Encoding'), 'base64');
});

test('Gmail raw: base64url(+ / = 없음)이고 풀면 원래 글', () => {
  const text = '한글 ?? >> ~~ 본문 ÿþ 끝';
  const b = toBase64Url(text);
  assert.ok(/^[A-Za-z0-9_-]+$/.test(b));
  assert.equal(Buffer.from(b, 'base64url').toString('utf8'), text);
  // 짝 없는 대리 문자가 있어도 멈추지 않는다.
  assert.doesNotThrow(() => toBase64Url('깨진\ud83d글'));
});

test('머리글 끼워 넣기: 제목의 줄바꿈으로 Bcc 를 붙일 수 없다', () => {
  for (const subject of ['Hello\r\nBcc: thief@evil.com', 'Hello\nBcc: thief@evil.com', '안녕\r\nBcc: thief@evil.com', 'Hi\u2028Bcc: thief@evil.com', 'Hi\rBcc: thief@evil.com']) {
    const raw = buildRawMail({ to: 'a@b.com', subject, body: 'x' });
    assert.deepEqual(headerNames(raw), ['To', 'Subject', 'MIME-Version', 'Content-Type', 'Content-Transfer-Encoding'], subject);
  }
  assert.equal(headerSafe('a\r\n\tb\u0000c'), 'a b c');
});

test('머리글 끼워 넣기: 받는 사람에 줄바꿈·다른 머리글이 끼면 아예 만들지 않는다', () => {
  for (const to of ['a@b.com\r\nBcc: thief@evil.com', 'a@b.com\nCc: thief@evil.com', '홍길동', '', 'a@b', 'a@b.com, 그리고 누구']) {
    assert.throws(() => buildRawMail({ to, subject: 's', body: 'b' }), MailAddressError, to);
  }
});

test('머리글 끼워 넣기: 원래 메일에서 읽은 Message-ID 에 딴 글이 섞여 있어도 <…> 만 쓴다', () => {
  const raw = buildRawMail({ to: 'a@b.com', subject: 's', body: 'b', inReplyTo: '<ok@x.com>\r\nBcc: thief@evil.com', references: ['<r1@x.com> junk\r\nX-Evil: 1', 'not-an-id', '<r2@x.com>'] });
  assert.deepEqual(headerNames(raw), ['To', 'Subject', 'In-Reply-To', 'References', 'MIME-Version', 'Content-Type', 'Content-Transfer-Encoding']);
  assert.equal(header(raw, 'In-Reply-To'), '<ok@x.com>');
  assert.equal(header(raw, 'References'), '<r1@x.com> <r2@x.com>');
  assert.deepEqual(messageIds('garbage <a@b> "<c d>" <e@f>'), ['<a@b>', '<e@f>']);
});

test('받는 사람: 이름이 있는 주소·여러 명·한글 이름', () => {
  assert.deepEqual(parseAddressList('Kim <kim@a.com>, lee@b.co.kr'), [{ name: 'Kim', address: 'kim@a.com' }, { name: '', address: 'lee@b.co.kr' }]);
  assert.deepEqual(parseAddressList('"Kim, Minsu" <kim@a.com>'), [{ name: 'Kim, Minsu', address: 'kim@a.com' }]);
  const raw = buildRawMail({ to: '홍길동 대표 <hong@a.com>, "Lee, J" <lee@b.com>', subject: 's', body: 'b' });
  const to = header(raw, 'To');
  assert.ok(/^[\x00-\x7f]*$/.test(to));
  assert.equal(decodeWords(to), '홍길동 대표 <hong@a.com>, "Lee, J" <lee@b.com>');
  assert.deepEqual(addressesIn('Hong <HONG@a.com>', 'x@y.kr, hong@a.com'), ['hong@a.com', 'x@y.kr']);
});

test('답장 머리글 고르기: 마지막 메일에 답하고(임시 보관은 빼고), 대화에 나온 주소를 모은다', () => {
  const h = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }));
  const picked = pickReplyHeaders([
    { id: '1', headers: h({ 'Message-ID': '<m1@a.com>', Subject: '선적 일정 문의', From: 'Buyer <buyer@a.com>', To: 'me@kf.com' }) },
    { id: '2', headers: h({ 'Message-Id': '<m2@kf.com>', References: '<m1@a.com>', Subject: 'Re: 선적 일정 문의', From: 'me@kf.com', To: 'buyer@a.com', Cc: 'ops@a.com' }) },
    { id: '3', labelIds: ['DRAFT'], headers: h({ 'Message-ID': '<draft@kf.com>', Subject: 'Re: 선적 일정 문의' }) },
  ]);
  assert.deepEqual(picked, { inReplyTo: '<m2@kf.com>', references: ['<m1@a.com>', '<m2@kf.com>'], subject: 'Re: 선적 일정 문의', addresses: ['buyer@a.com', 'me@kf.com', 'ops@a.com'] });
  assert.equal(pickReplyHeaders([]), null);
  assert.equal(pickReplyHeaders([{ id: 'd', labelIds: ['DRAFT'], headers: [] }]), null);
  // Message-ID 가 없으면 머리글 없이(References 도 비움).
  assert.deepEqual(pickReplyHeaders([{ id: '1', headers: h({ Subject: 'x', References: '<old@a>' }) }]), { inReplyTo: undefined, references: [], subject: 'x', addresses: [] });
});

test('답장 머리글 고르기: References 가 아주 길면 처음 하나와 최근 것만', () => {
  const ids = Array.from({ length: 30 }, (_, i) => `<r${i}@a.com>`);
  const picked = pickReplyHeaders([{ id: '1', headers: [{ name: 'Message-ID', value: '<last@a.com>' }, { name: 'References', value: ids.join(' ') }] }]);
  assert.equal(picked?.references.length, 12);
  assert.equal(picked?.references[0], '<r0@a.com>');
  assert.equal(picked?.references[11], '<last@a.com>');
});

test('답장 제목: 원래 제목에 Re: 하나만, 도로시가 지은 제목은 버린다', () => {
  assert.equal(replySubject('선적 일정 문의', '다시 문의드립니다'), 'Re: 선적 일정 문의');
  assert.equal(replySubject('Re: 선적 일정 문의', '아무 제목'), 'Re: 선적 일정 문의');
  assert.equal(replySubject('RE : Quotation', 'x'), 'RE : Quotation');
  assert.equal(replySubject('회신: 견적', 'x'), '회신: 견적');
  assert.equal(replySubject('', '새 제목'), '새 제목');
  assert.equal(replySubject('제목\r\nBcc: a@b.com', 'x'), 'Re: 제목 Bcc: a@b.com');
  assert.equal(encodeHeaderText('plain ascii'), 'plain ascii');
});
