import assert from 'node:assert/strict';
import test from 'node:test';

import { parseInline, stripInline } from '../src/lib/markdown';
import { alertLine, alertText, buildTriageRefs, cleanNumber, mailWebUrl, parseSrcLink, parseTriage, srcHref, toAlerts } from '../src/lib/srcLink';

const msgs = [
  { app: '카카오톡', conversation: '거래처 단톡', sender: '김 대표', text: '견적 부탁드려요' },
  { app: '카카오톡', conversation: '거래처 단톡', sender: '이 과장', text: '내일까지요' },
  { app: 'Telegram', conversation: '', sender: 'Sena', text: 'BL ready' },
];
const mails = [
  { id: 'a@example.com|~|18c2f3a1b2c3d4e5', account: 'a@example.com' },
  { id: 'bad id!', account: 'a@example.com' },
];
const calls = [{ number: '+63 917 000 0000' }, { number: '' }];

test('buildTriageRefs: one ref per room, mail, call; nothing for unusable items', () => {
  const r = buildTriageRefs({ messages: msgs, mails, calls });
  assert.deepEqual(r.rooms, { '카카오톡 · 거래처 단톡': 'm1', 'Telegram · Sena': 'm2' });
  assert.deepEqual(r.mails, ['e1', '']);
  assert.deepEqual(r.calls, ['c1', '']);
  assert.deepEqual(r.map.m1, { kind: 'msg', app: '카카오톡', room: '거래처 단톡' });
  assert.deepEqual(r.map.m2, { kind: 'msg', app: 'Telegram', room: 'Sena' });
  // One account connected: no account in the link.
  assert.deepEqual(r.map.e1, { kind: 'mail', id: '18c2f3a1b2c3d4e5' });
  assert.deepEqual(r.map.c1, { kind: 'call', number: '+639170000000' });
  const multi = buildTriageRefs({ messages: [], mails, calls: [], multiAccount: true });
  assert.deepEqual(multi.map.e1, { kind: 'mail', id: '18c2f3a1b2c3d4e5', account: 'a@example.com' });
});

test('parseTriage: objects with refs, old string arrays, unknown refs dropped', () => {
  const known = { m1: {}, c1: {} };
  assert.deepEqual(parseTriage('결과: [{"text":"김 대표 견적 요청","ref":"m1"},{"text":"부재중 2통","ref":"[C1]"},{"text":"지어낸 것","ref":"m9"}]', known), [
    { text: '김 대표 견적 요청', ref: 'm1' },
    { text: '부재중 2통', ref: 'c1' },
    { text: '지어낸 것' },
  ]);
  assert.deepEqual(parseTriage('["엄마 부재중 전화", "  ", 3]', known), [{ text: '엄마 부재중 전화' }]);
  assert.deepEqual(parseTriage('[]', known), []);
  assert.deepEqual(parseTriage('garbage', known), []);
  assert.deepEqual(parseTriage('[{"text":"x","ref":"toString"}]', known), [{ text: 'x' }]);
  assert.equal(parseTriage(JSON.stringify(['a', 'b', 'c', 'd', 'e'])).length, 4);
});

test('srcHref ↔ parseSrcLink round trip, with nothing but what opening needs', () => {
  const room = { kind: 'msg' as const, app: '카카오톡', room: '강사장님 (본사) & 팀]' };
  const href = srcHref(room);
  assert.match(href, /^dorothy:\/src\?k=msg&app=/);
  assert.ok(!/[()\s[\]]/.test(href), href);
  assert.deepEqual(parseSrcLink(href), room);
  const mail = { kind: 'mail' as const, id: '18c2f3a1b2c3d4e5', account: 'a@example.com' };
  assert.deepEqual(parseSrcLink(srcHref(mail)), mail);
  assert.deepEqual(parseSrcLink(srcHref({ kind: 'call', number: '+639170000000' })), { kind: 'call', number: '+639170000000' });
  assert.equal(parseSrcLink('dorothy:/receivables'), null);
  assert.equal(parseSrcLink('dorothy:/src?k=mail&id=../../x'), null);
  assert.equal(parseSrcLink('dorothy:/src?k=call&n=12'), null);
  assert.equal(parseSrcLink('dorothy:/src?k=msg&app=카카오톡'), null);
  assert.equal(parseSrcLink('https://example.com'), null);
});

test('mailWebUrl and cleanNumber', () => {
  assert.equal(mailWebUrl('18c2f3a1b2c3d4e5'), 'https://mail.google.com/mail/u/0/#all/18c2f3a1b2c3d4e5');
  assert.equal(mailWebUrl('18c2f3a1b2c3d4e5', 'a@example.com'), 'https://mail.google.com/mail/?authuser=a%40example.com#all/18c2f3a1b2c3d4e5');
  assert.equal(cleanNumber('(02) 123-4567'), '021234567');
  assert.equal(cleanNumber('알 수 없음'), '');
});

test('alertLine: a tappable Markdown link that the renderer reads back intact', () => {
  const [a, b] = toAlerts([{ text: '김 대표 [긴급] 견적 요청', ref: 'm1' }, { text: '회사 현황' }], { m1: { kind: 'msg', app: '카카오톡', room: '거래처 (A)' } });
  const line = alertLine(a);
  const segs = parseInline(`• ${line}`);
  const link = segs.find((s) => s.url);
  assert.equal(link?.text, '김 대표 (긴급) 견적 요청');
  assert.deepEqual(parseSrcLink(link!.url!), { kind: 'msg', app: '카카오톡', room: '거래처 (A)' });
  assert.equal(stripInline(line), '김 대표 (긴급) 견적 요청');
  assert.equal(alertLine(b), '회사 현황');
  assert.equal(alertLine('옛 문자열'), '옛 문자열');
  assert.equal(alertText(a), '김 대표 [긴급] 견적 요청');
});
