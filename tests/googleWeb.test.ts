import assert from 'node:assert/strict';
import { test } from 'node:test';

import { gisErrorText, normalizeClientId, parseAccounts, pickWebClientId, tokenFresh, tokenFromGis } from '../src/lib/googleWeb';

const ID = '123456789012-abcdef0123456789.apps.googleusercontent.com';

test('normalizeClientId keeps a real-looking web client id and trims paste noise', () => {
  assert.equal(normalizeClientId(ID), ID);
  assert.equal(normalizeClientId(`  "${ID}"\n`), ID);
  assert.equal(normalizeClientId('abc'), '');
  assert.equal(normalizeClientId('GOCSPX-secretlooking'), '');
  assert.equal(normalizeClientId(''), '');
  assert.equal(normalizeClientId(undefined), '');
});

test('pickWebClientId prefers the pasted id over the built one', () => {
  const other = '42-zzz.apps.googleusercontent.com';
  assert.equal(pickWebClientId(other, ID), other);
  assert.equal(pickWebClientId('', ID), ID);
  assert.equal(pickWebClientId('garbage', ID), ID);
  assert.equal(pickWebClientId(null, ''), '');
});

test('tokenFresh treats tokens within the margin of expiry as stale', () => {
  const t = { accessToken: 'x', issuedAt: 1000, expiresIn: 3600 };
  assert.equal(tokenFresh(t, 1000), true);
  assert.equal(tokenFresh(t, 1000 + 3600 - 301), true);
  assert.equal(tokenFresh(t, 1000 + 3600 - 300), false);
  assert.equal(tokenFresh(t, 9999), false);
  assert.equal(tokenFresh({ ...t, accessToken: '' }, 1000), false);
  // 만료 시간을 모르면 1시간으로 본다
  assert.equal(tokenFresh({ accessToken: 'x', issuedAt: 1000 }, 1000 + 3000), true);
  assert.equal(tokenFresh({ accessToken: 'x', issuedAt: 1000 }, 1000 + 3400), false);
});

test('tokenFromGis builds the stored shape and rejects error responses', () => {
  const t = tokenFromGis({ access_token: 'ya29.x', expires_in: '3599', scope: 'a b' }, 'me@example.com', 500);
  assert.deepEqual(t, { accessToken: 'ya29.x', expiresIn: 3599, issuedAt: 500, email: 'me@example.com', scope: 'a b' });
  assert.equal(tokenFromGis({ access_token: 'y' }, 'e', 1).expiresIn, 3600);
  assert.equal(tokenFromGis({ access_token: 'y', scope: '' }, 'e', 1).scope, undefined);
  assert.throws(() => tokenFromGis({ error: 'access_denied' }, 'e', 1), /access_denied/);
  assert.throws(() => tokenFromGis({}, 'e', 1));
});

test('parseAccounts survives broken storage', () => {
  assert.deepEqual(parseAccounts(null), []);
  assert.deepEqual(parseAccounts('not json'), []);
  assert.deepEqual(parseAccounts('{"a":1}'), []);
  const good = { accessToken: 'x', issuedAt: 1, expiresIn: 3600, email: 'a@b.c' };
  assert.deepEqual(parseAccounts(JSON.stringify([good, { email: 3 }, null, 'x'])), [good]);
});

test('gisErrorText explains a blocked popup and an origin mismatch in Korean', () => {
  assert.match(gisErrorText('popup_failed_to_open'), /팝업/);
  assert.match(gisErrorText('popup_closed'), /닫혔/);
  assert.match(gisErrorText('redirect_uri_mismatch'), /JavaScript 원본/);
  assert.match(gisErrorText('weird'), /weird/);
});
