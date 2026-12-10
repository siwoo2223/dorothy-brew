import assert from 'node:assert/strict';
import test from 'node:test';

import { parseAppLink, SCREEN_NAMES, screenHref } from '../src/lib/screenLinks';

test('screenHref: each screen maps to its route', () => {
  assert.deepEqual(screenHref({ screen: 'camera' }), { pathname: '/camera' });
  assert.deepEqual(screenHref({ screen: 'receivables' }), { pathname: '/receivables' });
  assert.deepEqual(screenHref({ screen: 'Today' }), { pathname: '/today' });
  for (const s of SCREEN_NAMES) if (s !== 'shipment' && s !== 'customer') assert.ok(screenHref({ screen: s }), s);
});

test('screenHref: shipment needs a code; shipments filter by voyage/status', () => {
  assert.equal(screenHref({ screen: 'shipment' }), null);
  assert.deepEqual(screenHref({ screen: 'shipment', code: ' DRY-1 ' }), { pathname: '/shipment', params: { no: 'DRY-1' } });
  assert.deepEqual(screenHref({ screen: 'shipments', code: 'dry17', status: null }), {
    pathname: '/shipments',
    params: { code: 'DRY17', status: '', filter: '', title: 'DRY17 화물' },
  });
  assert.deepEqual(screenHref({ screen: 'shipments' }), { pathname: '/shipments' });
});

test('screenHref: customer needs a name (kept as typed, not upper-cased)', () => {
  assert.equal(screenHref({ screen: 'customer' }), null);
  assert.deepEqual(screenHref({ screen: 'customer', code: ' 미소치킨 ' }), { pathname: '/customer', params: { name: '미소치킨' } });
  assert.deepEqual(screenHref({ screen: 'customer', code: 'abc Trading' }), { pathname: '/customer', params: { name: 'abc Trading' } });
});

test('screenHref: unknown screens are rejected', () => {
  assert.equal(screenHref({ screen: 'settings' }), null);
  assert.equal(screenHref({ screen: 'constructor' }), null);
  assert.equal(screenHref({ screen: '' }), null);
});

test('parseAppLink: dorothy:/ links', () => {
  assert.deepEqual(parseAppLink('dorothy:/receivables'), { screen: 'receivables' });
  assert.deepEqual(parseAppLink('dorothy://camera'), { screen: 'camera' });
  assert.deepEqual(parseAppLink('dorothy:/shipment?code=DRY-1'), { screen: 'shipment', code: 'DRY-1' });
  assert.deepEqual(parseAppLink('dorothy:/shipments?status=%EB%B0%B0%EC%86%A1%EC%99%84%EB%A3%8C'), { screen: 'shipments', status: '배송완료' });
  assert.equal(parseAppLink('dorothy:/shipment'), null);
  assert.equal(parseAppLink('dorothy:/settings'), null);
  assert.equal(parseAppLink('https://example.com/receivables'), null);
  assert.equal(parseAppLink('turn:abc123'), null);
});
