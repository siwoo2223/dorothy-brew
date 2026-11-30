import assert from 'node:assert/strict';
import { test } from 'node:test';

import { aliasPhrases, codesToLookup, decideCompletions, departureFromLookup, resolveAlias, taskVoyages, voyageCodes, type ReconcileTask } from '../src/lib/taskReconcile';

test('voyageCodes: English and Korean forms, units are not voyages', () => {
  assert.deepEqual(voyageCodes('dry 34차 확인'), ['DRY34']);
  assert.deepEqual(voyageCodes('DRY34 / FROZEN 17 선적'), ['DRY34', 'FROZEN17']);
  assert.deepEqual(voyageCodes('드라이 34차, 냉동 017차'), ['DRY34', 'FROZEN17']);
  assert.deepEqual(voyageCodes('DRY-35차 서류'), ['DRY35']);
  assert.deepEqual(voyageCodes('냉동 2박스 보내기'), []);
  assert.deepEqual(voyageCodes('DRY 20 CBM 견적'), []);
  assert.deepEqual(voyageCodes('SUNDRY 5'), []);
  assert.deepEqual(voyageCodes('AIRPORT 3'), []);
  assert.deepEqual(voyageCodes(''), []);
});

const MEMS = [{ content: '바다마트 2차 물량은 DRY 34차로 나감' }, { content: '바다마트 1차는 DRY30, 바다마트 3차는 DRY36' }];

test('aliases resolve through memories only when unambiguous', () => {
  assert.deepEqual(aliasPhrases('바다마트 2차 확인'), ['바다마트2차']);
  assert.deepEqual(aliasPhrases('DRY34차'), []);
  assert.deepEqual(aliasPhrases('냉동 17차'), []);
  assert.equal(resolveAlias('바다마트2차', MEMS), 'DRY34');
  assert.equal(resolveAlias('바다마트3차', MEMS), 'DRY36');
  assert.equal(resolveAlias('미소치킨1차', MEMS), null);
  assert.equal(resolveAlias('바다마트2차', [...MEMS, { content: '바다마트 2차 FROZEN18도 같이' }]), null);
  assert.deepEqual(taskVoyages({ id: 'x', title: '', done: false, createdAt: '' }, []), []);
});

const TODAY = '2026-11-29';
const DEPARTURES = new Map([
  ['DRY34', '2026-11-20'],
  ['DRY35', '2026-11-29'],
  ['FROZEN17', '2026-11-10'],
  ['DRY36', '2026-12-05'],
]);
const T = (id: string, title: string, o: Partial<ReconcileTask> = {}): ReconcileTask => ({ id, title, done: false, createdAt: '2026-11-12T03:00:00.000Z', ...o });
const TASKS = [
  T('1', 'dry 34차 확인'),
  T('2', '바다마트 2차 확인'),
  T('3', 'DRY35 서류'), // departs today: not yet
  T('4', 'DRY34 도착 후 통관 확인'), // after-departure work
  T('5', 'DRY34 확인', { createdAt: '2026-11-25T03:00:00.000Z' }), // made after the ship left
  T('6', 'DRY34 확인', { dueAt: '2026-11-22T09:00:00+08:00' }), // due after departure
  T('7', 'DRY34·DRY36 확인'), // one ship still here
  T('8', 'DRY34 확인', { done: true }),
  T('9', '엄마한테 전화'),
  T('10', 'FROZEN 17 반입', { createdAt: '2026-11-01T00:00:00Z' }),
  T('11', 'DRY99 확인'), // unknown voyage
];

test('decideCompletions only closes pre-departure tasks of ships that already left', () => {
  assert.deepEqual(decideCompletions(TASKS, MEMS, DEPARTURES, TODAY).map((c) => c.taskId), ['1', '2', '10']);
  assert.deepEqual(decideCompletions([T('z', 'DRY34 확인', { createdAt: 'bad' })], [], DEPARTURES, TODAY), []);
  assert.deepEqual(decideCompletions([], [], DEPARTURES, TODAY), []);
});

test('codesToLookup and the server answer', () => {
  assert.deepEqual(codesToLookup(TASKS, MEMS), ['DRY34', 'DRY35', 'DRY36', 'FROZEN17', 'DRY99']);
  assert.deepEqual(codesToLookup(TASKS, MEMS, 2), ['DRY34', 'DRY35']);
  assert.equal(departureFromLookup({ ok: true, found: true, voyage: { departure_date: '2026-11-20 00:00:00' } }), '2026-11-20');
  assert.equal(departureFromLookup({ ok: true, found: false }), '');
  assert.equal(departureFromLookup({ ok: true, found: true, voyage: { departure_date: null } }), '');
  assert.equal(departureFromLookup(null), '');
});
