import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  _resetRelaySkipForTests,
  checkUpdateViaCompany,
  fetchCompanyAttention,
  fetchCompanyReceivables,
  resolveUpdateUrlViaCompany,
  setCompanyConfig,
} from '../src/lib/company';

// Tests never touch the network: fetch is replaced by a stub that records each URL it was asked for.
let calls: string[] = [];
function stubFetch(status: number, body = '{}') {
  calls = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    return new Response(body, { status });
  }) as typeof fetch;
}

beforeEach(() => {
  setCompanyConfig('https://example.test/backend/api/dorothy_report.php', 'test-token');
  _resetRelaySkipForTests();
});

test('a 401 from the report endpoint is the Korean token message, not a raw server error', async () => {
  stubFetch(401, '{"ok":false,"error":"unauthorized"}');
  await assert.rejects(fetchCompanyAttention(), /토큰 불일치/);
  stubFetch(403);
  await assert.rejects(fetchCompanyAttention(), /토큰 불일치/);
});

test('the update relay treats 401 as a token mismatch too', async () => {
  stubFetch(401);
  await assert.rejects(checkUpdateViaCompany(), /토큰 불일치/);
});

for (const status of [404, 503]) {
  test(`relay ${status}: remembered, and the next calls skip it without fetching`, async () => {
    stubFetch(status);
    await assert.rejects(checkUpdateViaCompany(), new RegExp(String(status)));
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('dorothy_update.php?action=check'));
    stubFetch(200, '{"build":9}');
    assert.equal(await checkUpdateViaCompany(), null);
    assert.equal(await checkUpdateViaCompany('v2'), null);
    await assert.rejects(resolveUpdateUrlViaCompany(), /중계기/);
    assert.equal(calls.length, 0);
  });
}

test('relay 200 answers normally; channel=v2 is sent for the v2 app', async () => {
  stubFetch(200, '{"build":"12","tag":"v2-build-12","name":"x","notes":"n"}');
  assert.deepEqual(await checkUpdateViaCompany('v2'), { build: 12, tag: 'v2-build-12', name: 'x', notes: 'n' });
  assert.ok(calls[0].endsWith('action=check&channel=v2'));
});

test('receivables: fresh=1 only on the all-customers call', async () => {
  stubFetch(200, '{}');
  await fetchCompanyReceivables(undefined, { fresh: true });
  await fetchCompanyReceivables(undefined);
  await fetchCompanyReceivables(7, { fresh: true });
  assert.ok(calls[0].includes('dorothy_finance.php?mode=receivables&fresh=1'));
  assert.ok(!calls[1].includes('fresh'));
  assert.ok(calls[2].includes('customer=7') && !calls[2].includes('fresh'));
});
