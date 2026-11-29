import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mdToIso, rowToSailing } from '../src/lib/sailingSync';

// Local dates (tests/setup.mjs fixes TZ to Asia/Manila, where the phone is).
const NOV29 = new Date(2026, 10, 29, 10, 0);
const DEC28 = new Date(2026, 11, 28, 10, 0);

test('mdToIso: M/D becomes this year when near or ahead', () => {
  assert.equal(mdToIso('12/3', NOV29), '2026-12-03');
  assert.equal(mdToIso('11/23', NOV29), '2026-11-23'); // 6 days ago: still this year
  assert.equal(mdToIso('11.30', NOV29), '2026-11-30');
  assert.equal(mdToIso('12-01 17:00', NOV29), '2026-12-01');
});

test('mdToIso: 14+ days in the past rolls into next year (Dec → Jan)', () => {
  assert.equal(mdToIso('1/03', DEC28), '2027-01-03');
  assert.equal(mdToIso('12/30', DEC28), '2026-12-30');
  assert.equal(mdToIso('11/10', NOV29), '2027-11-10');
});

test('mdToIso: full dates pass through, garbage gives empty', () => {
  assert.equal(mdToIso('2026-12-05'), '2026-12-05');
  assert.equal(mdToIso('2026-12-05 00:00:00'), '2026-12-05');
  assert.equal(mdToIso('13/01', NOV29), '');
  assert.equal(mdToIso('0/5', NOV29), '');
  assert.equal(mdToIso('12/32', NOV29), '');
  assert.equal(mdToIso('미정', NOV29), '');
  assert.equal(mdToIso('', NOV29), '');
});

test('rowToSailing: cut-off time kept, midnight dropped, routing read', () => {
  const s = rowToSailing({ carrier: 'KMTC', etd: '12/05', eta: '12/09', cut: '12/03 17:00', type: 'DIRECT', transit: '4 days', voy: '2512S' }, NOV29);
  assert.ok(s);
  assert.equal(s.etd, '2026-12-05');
  assert.equal(s.eta, '2026-12-09');
  assert.equal(s.cyCutoff, '2026-12-03');
  assert.equal(s.docCutoff, undefined);
  assert.equal(s.note, '마감 17:00');
  assert.equal(s.transship, false);
  assert.equal(s.transitDays, 4);
  assert.equal(s.voyageNo, '2512S');
  assert.equal(s.source, 'auto');
  const m = rowToSailing({ line: 'HMM', etd: '2026-12-07', cutoff: '2026-12-04 00:00:00', mode: 'T/S' }, NOV29);
  assert.equal(m?.note, undefined);
  assert.equal(m?.transship, true);
  assert.equal(m?.from, '부산');
  assert.equal(rowToSailing({ vessel: 'X' }, NOV29), null);
});
