import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addWorkdays, manilaToday, onOrNextWorkday, parseKfVoyages, pickKfVoyages, pickSailings, planShipment } from '../src/lib/schedulePlan';
import type { Sailing } from '../src/lib/types';

test('holidays and weekends are skipped (Korean public holidays incl. substitutes)', () => {
  assert.equal(addWorkdays('2027-10-12', -1), '2027-10-08'); // 한글날 대체 10/11
  assert.equal(addWorkdays('2027-12-28', -1), '2027-12-24'); // 성탄 대체 12/27
  assert.equal(addWorkdays('2027-06-08', -1), '2027-06-07'); // 현충일 has no substitute day
  assert.equal(addWorkdays('2028-10-06', -1), '2028-09-29'); // 추석 + 대체 10/2~10/5
  assert.equal(addWorkdays('2027-05-04', -1), '2027-04-30'); // 노동절 대체 5/3
  assert.equal(addWorkdays('2026-02-19', -1), '2026-02-13'); // 설 연휴 2/16~18
  assert.equal(addWorkdays('2026-12-24', 1), '2026-12-28'); // 성탄절 + weekend
  assert.equal(addWorkdays('2026-12-02', 0), '2026-12-02');
  assert.equal(onOrNextWorkday('2026-12-26'), '2026-12-28');
  assert.equal(onOrNextWorkday('2026-12-02'), '2026-12-02');
});

test('extra holidays from the owner are honoured', () => {
  assert.equal(addWorkdays('2026-12-04', -1, ['2026-12-03']), '2026-12-02');
  assert.equal(onOrNextWorkday('2026-12-03', ['2026-12-03', 'bad']), '2026-12-04');
});

test('manilaToday is UTC+8 whatever the phone zone', () => {
  assert.equal(manilaToday(Date.parse('2026-11-29T16:00:00Z')), '2026-11-30');
  assert.equal(manilaToday(Date.parse('2026-11-29T15:59:00Z')), '2026-11-29');
});

const S = (o: Partial<Sailing>): Sailing => ({ id: String(Math.random()), createdAt: '', carrier: 'KMTC', ...o }) as Sailing;
const SAILINGS = [
  S({ etd: '2026-12-05', cyCutoff: '2026-12-03', vessel: 'A', transship: false, transitDays: 3, from: '부산', to: '마닐라 북항' }),
  S({ etd: '2026-12-03', cyCutoff: '2026-12-01', vessel: 'B', from: '부산' }),
  S({ etd: '2026-12-09', vessel: 'C', from: '인천' }),
  S({ etd: '2026-11-20', cyCutoff: '2026-11-18', vessel: 'OLD' }),
];

test('pickSailings: earliest ship whose cut-off is not before the work is done', () => {
  const p = pickSailings('2026-12-02', SAILINGS, '2026-11-29');
  assert.deepEqual(p.map((x) => x.sailing.vessel), ['A', 'C']);
  assert.equal(p[1].cutKnown, false);
  assert.equal(p[1].cut, '2026-12-07'); // estimated: 2 workdays before ETD
  assert.equal(pickSailings('2026-12-03', SAILINGS, '2026-11-29')[0].tight, true);
  assert.deepEqual(pickSailings('2026-12-02', SAILINGS, '2026-11-29', { port: '인천' }).map((x) => x.sailing.vessel), ['C']);
});

const VOYAGES = parseKfVoyages({
  ok: true,
  voyages: [
    { voyage_code: 'DRY35', mode: 'DRY', route: '마닐라', departure_date: '2026-12-07' },
    { voyage_code: 'DRY36', mode: 'DRY', departure_date: '2026-12-21' },
    { voyage_code: 'FROZEN18', mode: 'FROZEN', departure_date: '2026-12-04 00:00:00' },
    { voyage_code: 'AIR9', mode: 'AIR', departure_date: '2026-12-01' },
    { voyage_code: 'DRY34', mode: 'DRY', departure_date: null },
  ],
  departing_this_week: [{ voyage_code: 'DRY35', departure_date: '2026-12-07' }],
});

test('parseKfVoyages: skips rows without a date, dedupes, survives junk', () => {
  assert.deepEqual(VOYAGES.map((v) => v.code), ['DRY35', 'DRY36', 'FROZEN18', 'AIR9']);
  assert.equal(VOYAGES[2].departure, '2026-12-04');
  assert.deepEqual(parseKfVoyages(null), []);
  assert.deepEqual(parseKfVoyages('garbage'), []);
  assert.deepEqual(parseKfVoyages({ voyages: 'x', departing_this_week: { error: 'x' } }), []);
});

test('pickKfVoyages: one per container type, or only the asked one', () => {
  assert.deepEqual(pickKfVoyages('2026-12-02', VOYAGES, '2026-11-29', null).map((v) => v.code), ['FROZEN18', 'DRY35']);
  assert.deepEqual(pickKfVoyages('2026-12-03', VOYAGES, '2026-11-29', 'reefer').map((v) => v.code), []);
});

test('planShipment: ETD case counts back documents, CY and work days', () => {
  const t = planShipment({ etd: '2026-12-05', workDays: 2 }, { sailings: SAILINGS, voyages: VOYAGES, today: '2026-11-29' });
  assert.ok(t.includes('🚢 출항(ETD): 12/05(토)'));
  assert.ok(t.includes('• 배: KMTC A · 직항 3일'));
  assert.ok(t.includes('반입마감(CY): 12/03(목) (선사 스케줄 기준)'));
  assert.ok(t.includes('서류마감: 12/02(수) (출항 3영업일 전)'));
});

test('planShipment: cut-off case picks ships and KF voyages; empty context still answers', () => {
  const t = planShipment({ cutoff: '2026-12-02', workDays: 3 }, { sailings: SAILINGS, voyages: VOYAGES, today: '2026-11-29' });
  assert.ok(t.includes('→ 추천: KMTC A 12/05(토) 출항'));
  assert.ok(t.includes('📦 KF 다음 항차'));
  const empty = planShipment({ workDays: 2 }, { today: '2026-11-29' });
  assert.ok(empty.includes('저장된 선사 스케줄이 없어서'));
  assert.ok(empty.includes('11/30(월) 시작'));
});

test('planShipment: dates past the holiday table say so', () => {
  assert.ok(planShipment({ etd: '2029-01-10' }, { today: '2026-11-29' }).includes('2029년 이후 한국 공휴일은 앱에 아직 없어요'));
  assert.ok(!planShipment({ etd: '2027-01-10' }, { today: '2026-11-29' }).includes('년 이후 한국 공휴일'));
});
