import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dedupeBatch, matchStoredSailings, sailingKey } from '../src/lib/sailingKey';
import { carrierFreshness, carrierStatusLines, rowToSailing } from '../src/lib/sailingSync';

const NOV1 = new Date(2026, 10, 1, 10, 0);

// The shape of the eKMTC rows on the server: one voyage number shared by several vessels.
const ROWS = [
  { carrier: 'KMTC', vessel: 'STARSHIP DRACO', voyage_no: '2611S', pol: '부산', pod: 'MANILA NORTH', etd: '2026-11-02', scraped_at: '2026-11-01 06:00:00' },
  { carrier: 'KMTC', vessel: 'KMTC LAEM CHABANG', voyage_no: '2611S', pol: '부산', pod: 'MANILA NORTH', etd: '2026-11-11', scraped_at: '2026-11-01 06:00:01' },
  { carrier: 'KMTC', vessel: 'KMTC OSAKA', voyage_no: '2612S', pol: '부산', pod: 'MANILA NORTH', etd: '2026-11-20', scraped_at: '2026-11-01 06:00:02' },
  { carrier: 'KMTC', vessel: 'STARSHIP DRACO', voyage_no: '2612S', pol: '부산', pod: 'MANILA NORTH', etd: '2026-11-27', scraped_at: '2026-11-01 06:00:03' },
  { carrier: 'KMTC', vessel: 'KMTC LAEM CHABANG', voyage_no: '2612S', pol: '부산', pod: 'MANILA NORTH', etd: '2026-12-06', scraped_at: '2026-11-01 06:00:04' },
];
const sailings = () => ROWS.map((r) => rowToSailing(r, NOV1)!);

test('sailingKey: ships sharing a voyage number get distinct keys', () => {
  const keys = sailings().map(sailingKey);
  assert.equal(new Set(keys).size, ROWS.length);
  assert.equal(dedupeBatch(sailings()).length, ROWS.length);
});

test('sailingKey: an ETD change on the same vessel and voyage is the same sailing', () => {
  const a = rowToSailing(ROWS[0], NOV1)!;
  const b = rowToSailing({ ...ROWS[0], etd: '2026-11-04' }, NOV1)!;
  assert.equal(sailingKey(a), sailingKey(b));
  assert.equal(sailingKey({ carrier: ' kmtc ', vessel: 'Starship  Draco', voyageNo: '2611s', from: '부산' }), sailingKey(a));
  // Another departure port is another sailing.
  assert.notEqual(sailingKey({ ...a, from: '인천' }), sailingKey(a));
});

test('sailingKey: without a vessel the ETD is part of the key', () => {
  assert.notEqual(sailingKey({ carrier: 'HMM', voyageNo: '001S', etd: '2026-12-01' }), sailingKey({ carrier: 'HMM', voyageNo: '001S', etd: '2026-12-08' }));
  assert.equal(sailingKey({ carrier: 'HMM', voyageNo: '001S', etd: '2026-12-01' }), sailingKey({ carrier: 'hmm', voyageNo: ' 001S', etd: '2026-12-01' }));
});

test('dedupeBatch keeps the first row per key', () => {
  const rows = [...sailings(), { ...sailings()[0], etd: '2026-11-05' }];
  const out = dedupeBatch(rows);
  assert.equal(out.length, ROWS.length);
  assert.equal(out[0].etd, '2026-11-02');
});

test('matchStoredSailings: a collapsed legacy row keeps its identity only for its own vessel', () => {
  // An older app merged every 2612S ship into one row; the last write left KMTC LAEM CHABANG in it.
  const stored = [{ ...sailings()[4], id: 'old', source: 'auto' as const, booked: true }];
  const m = matchStoredSailings(stored, sailings());
  assert.deepEqual(m, [null, null, null, null, 0]);
});

test('matchStoredSailings: an ETD change updates; a vessel-less old row is filled, not duplicated', () => {
  const stored = [
    { ...sailings()[0], source: 'auto' as const },
    { carrier: 'KMTC', voyageNo: '2612S', from: '부산', etd: '2026-11-20', source: 'auto' as const },
  ];
  const incoming = [{ ...sailings()[0], etd: '2026-11-03' }, sailings()[2]];
  assert.deepEqual(matchStoredSailings(stored, incoming), [0, 1]);
  // A manual row without a vessel is never claimed by the fallback.
  assert.deepEqual(matchStoredSailings([{ ...stored[1], source: 'manual' }], [sailings()[2]]), [null]);
  // Each stored row is claimed once.
  assert.deepEqual(matchStoredSailings([stored[0]], [sailings()[0], sailings()[0]]), [0, null]);
});

test('carrier freshness: the latest collection per carrier, missing carriers said plainly', () => {
  const f = carrierFreshness(ROWS, new Date('2026-11-01T00:00:00Z'));
  assert.deepEqual(f.carriers, { KMTC: '2026-11-01 06:00:04' });
  const lines = carrierStatusLines(f, []);
  assert.deepEqual(lines, ['KMTC 11/1 06:00 갱신(서버 시각)', 'HMM 수집 안 됨', 'ONE 수집 안 됨']);
  // Nothing saved yet: fall back to when auto sailings came into the app, and say so.
  const app = carrierStatusLines(null, [{ carrier: 'KMTC', source: 'auto', createdAt: '2026-11-01T01:30:00.000Z' }]);
  assert.equal(app[0], 'KMTC 11/1 09:30에 앱에 들어옴(마닐라 시각)');
  assert.equal(app[1], 'HMM 수집 안 됨');
});
