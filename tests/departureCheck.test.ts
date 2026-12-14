// "출항했어?" 확인(departureCheck): 번호 고르기, 항구 현지 날짜, 실제/예정 판정, 회사 기록과 비교, 되돌아감, 전체 흐름.
// 회사 서버·ShipsGo는 가짜. 번호는 지어낸 자리표시만(저장소 공개). 시간대는 tests/setup.mjs가 Asia/Manila로 고정.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  compareLeg, containerCheckDigitOk, dayDiff, departureCheck, departureVerdict, HISTORY_LIMIT, historyLines, historySteps, legOf, normalizeVoyageCode, pickIdentifiers, portLocal, tripFit, utcStampText,
  type CheckDeps,
} from '../src/lib/departureCheck';
import type { SchedRow } from '../src/lib/scheduleChanges';
import { parseShipment, ShipsGoError, type SgFind, type SgShipment } from '../src/lib/shipsgo';

const NOW = Date.UTC(2026, 11, 10, 17, 5); // 마닐라 12/11 01:05 · 한국 12/11 02:05
const TOKEN = 'tok_test_0123456789abcdefSECRET';
const CNTR = 'TSTU0000014';
const CNTR2 = 'TSTU0000020';

const PUS = { code: 'KRPUS', name: 'BUSAN', timezone: 'Asia/Seoul' };
const HKG = { code: 'HKHKG', name: 'HONG KONG', timezone: 'Asia/Hong_Kong' };
const MNL = { code: 'PHMNL', name: 'MANILA', timezone: 'Asia/Manila' };
const mv = (event: string, status: string | null, location: unknown, timestamp: string) => ({ event, status, location, vessel: { name: 'TEST VESSEL' }, voyage: '0012S', timestamp });
const box = (number: string, movements: unknown[]) => ({ number, status: 'SAILING', movements });

function ship(containers: unknown[], over: Record<string, unknown> = {}): SgShipment {
  return parseShipment({
    id: 1001,
    booking_number: 'TESTBKG0001',
    container_number: CNTR,
    container_count: containers.length,
    carrier: { scac: 'TSTU', name: 'TEST LINE' },
    status: 'SAILING',
    route: { port_of_loading: { location: PUS, date_of_loading: '2026-12-10T14:30:00+09:00' }, port_of_discharge: { location: MNL, date_of_discharge: '2026-12-14T08:00:00+08:00' } },
    containers,
    updated_at: '2026-12-10 06:10:00',
    checked_at: '2026-12-10 14:05:00',
    discarded_at: null,
    ...over,
  })!;
}
const DEPARTED = () => ship([box(CNTR, [mv('LOAD', 'ACT', PUS, '2026-12-10T09:00:00+09:00'), mv('DEPA', 'ACT', PUS, '2026-12-10T14:30:00+09:00'), mv('ARRV', 'EST', MNL, '2026-12-14T08:00:00+08:00')])]);
const NOT_YET = () => ship([box(CNTR, [mv('GTIN', 'ACT', PUS, '2026-12-08T10:00:00+09:00'), mv('DEPA', 'EST', PUS, '2026-12-20T18:00:00+09:00'), mv('ARRV', 'EST', MNL, '2026-12-24T08:00:00+08:00')])], { status: 'BOOKED' });

/* ── 번호 고르기 ── */

test('normalizeVoyageCode: 코드 모양만 받는다', () => {
  assert.equal(normalizeVoyageCode(' frozen 24 '), 'FROZEN24');
  assert.equal(normalizeVoyageCode('DRY-35'), 'DRY35');
  assert.equal(normalizeVoyageCode('냉동 24차'), '');
  assert.equal(normalizeVoyageCode("FROZEN24' OR 1=1"), '');
  assert.equal(normalizeVoyageCode(null), '');
});

test('containerCheckDigitOk: ISO 6346 검사 숫자', () => {
  assert.equal(containerCheckDigitOk('CSQU3054383'), true); // 표준 문서의 예시 번호
  assert.equal(containerCheckDigitOk('CSQU3054384'), false);
  assert.equal(containerCheckDigitOk(CNTR), true);
  assert.equal(containerCheckDigitOk('TSTU000001'), false);
});

test('pickIdentifiers: 컨테이너 칸의 번호, 다른 칸은 검사 숫자가 맞을 때만, 하우스 B/L·날짜 칸은 안 쓴다', () => {
  const row = { id: 9, voyage_code: 'FROZEN24', seal: `${CNTR2} / ABCU1234567 아님`, container_no: ` ${CNTR.toLowerCase()} `, mbl_no: 'test-bkg 0001', hbl_no: 'HOUSEBL00001', bl_date: '2026-12-09', booking_id: 12345678 };
  assert.deepEqual(pickIdentifiers(row), [
    // 컨테이너 칸의 번호가 먼저(칸 순서와 상관없이), 다른 칸의 번호는 그다음
    { by: 'container_number', value: CNTR, from: '회사 기록 container_no 칸' },
    { by: 'container_number', value: CNTR2, from: '회사 기록 seal 칸' },
    { by: 'booking_number', value: 'TESTBKG0001', from: '회사 기록 mbl_no 칸' },
  ]);
});

test('pickIdentifiers: 메모·비고 칸의 번호는 쓰지 않는다(다른 항차 번호일 수 있다) — bl_notes가 진짜 B/L 칸을 밀어내지 않는다', () => {
  const row = { memo: `지난번 ${CNTR} 반납`, bl_notes: 'ABC12345', container_remark: 'ZZZU0000005', container_no: CNTR2, mbl_no: 'REALMBL0001' };
  assert.deepEqual(pickIdentifiers(row), [
    { by: 'container_number', value: CNTR2, from: '회사 기록 container_no 칸' },
    { by: 'booking_number', value: 'REALMBL0001', from: '회사 기록 mbl_no 칸' },
  ]);
  assert.deepEqual(pickIdentifiers({ memo: CNTR, note: CNTR2, 비고: CNTR }), []);
});

test('pickIdentifiers: 번호가 없으면 빈 배열(지어내지 않는다), 사장님이 준 번호가 먼저', () => {
  assert.deepEqual(pickIdentifiers({ id: 9, voyage_code: 'FROZEN24', departure_date: '2026-12-10', route: 'BUSAN-MANILA' }), []);
  assert.deepEqual(pickIdentifiers(null), []);
  const ids = pickIdentifiers({ container_no: CNTR }, { container: 'tstu 000002-0', booking: 'TESTBKG0002' });
  assert.deepEqual(ids.map((i) => `${i.by}=${i.value}`), [`container_number=${CNTR2}`, `container_number=${CNTR}`, 'booking_number=TESTBKG0002']);
  assert.equal(ids[0].from, '사장님이 알려 준 번호');
  // 모양이 아닌 값은 버린다
  assert.deepEqual(pickIdentifiers({}, { container: '컨테이너 몰라', booking: 'x' }), []);
});

/* ── 시각 ── */

test('portLocal: 오프셋이 붙은 시각은 그 항구 날짜 그대로 — 폰 시간대(마닐라)로 바꾸지 않는다', () => {
  // 한국 12/11 00:30 = 마닐라 12/10 23:30. 마닐라로 바꾸면 하루가 달라진다.
  assert.deepEqual(portLocal('2026-12-11T00:30:00+09:00', 'Asia/Seoul'), { date: '2026-12-11', time: '00:30', zone: '+09:00', uncertain: false });
  assert.deepEqual(portLocal('2026-12-10T23:59:59.000+0800', 'Asia/Manila'), { date: '2026-12-10', time: '23:59', zone: '+08:00', uncertain: false });
});

test('portLocal: 오프셋이 그 항구 것이 아니면 항구 시간대로 바꾼다 — 항구 시간대를 모르면 적힌 날짜를 믿지 않는다(불확실)', () => {
  // +03:00으로 적힌 12/10 18:30 = 부산 12/11 00:30
  assert.deepEqual(portLocal('2026-12-10T18:30:00+03:00', 'Asia/Seoul'), { date: '2026-12-11', time: '00:30', zone: 'Asia/Seoul', uncertain: false });
  assert.deepEqual(portLocal('2026-12-11T02:00:00+09:00', 'Asia/Manila'), { date: '2026-12-11', time: '01:00', zone: 'Asia/Manila', uncertain: false });
  assert.deepEqual(portLocal('2026-12-10T18:30:00-0500', 'Asia/Seoul'), { date: '2026-12-11', time: '08:30', zone: 'Asia/Seoul', uncertain: false });
  assert.deepEqual(portLocal('2026-12-10T23:59:59.000+0800'), { date: '2026-12-10', time: '23:59', zone: '+08:00', uncertain: true });
  assert.deepEqual(portLocal('2026-12-10T18:30:00+03:00', 'Mars/Olympus'), { date: '2026-12-10', time: '18:30', zone: '+03:00', uncertain: true });
});

test('compareLeg: 항구 것이 아닌 오프셋으로 적힌 시각을 "하루 다름"으로 잡지 않는다', () => {
  const s = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-12-10T18:30:00+03:00')])]);
  const leg = legOf(s, 'DEPA');
  assert.equal(compareLeg('출항', '2026-12-11', 'manual', leg).kind, 'same');
  assert.match(departureVerdict(leg), /2026-12-11 00:30 \(BUSAN KRPUS 현지, Asia\/Seoul\)/);
  // 항구 시간대가 없으면 '현지'라고 하지 않고, 하루 차이는 판단하지 않는다
  const noZone = legOf(ship([box(CNTR, [mv('DEPA', 'ACT', { code: 'KRPUS', name: 'BUSAN' }, '2026-12-10T18:30:00+03:00')])]), 'DEPA');
  assert.match(departureVerdict(noZone), /2026-12-10 18:30 \(BUSAN KRPUS, \+03:00 — 항구 현지 시각인지 확인 못 함\)/);
  assert.equal(compareLeg('출항', '2026-12-11', 'manual', noZone).kind, 'unsure');
});

test('portLocal: UTC 시각은 항구 시간대로 바꾸고, 시간대를 모르면 불확실 표시', () => {
  assert.deepEqual(portLocal('2026-12-10T16:30:00Z', 'Asia/Seoul'), { date: '2026-12-11', time: '01:30', zone: 'Asia/Seoul', uncertain: false });
  assert.deepEqual(portLocal('2026-12-10T16:30:00+00:00', 'Asia/Manila'), { date: '2026-12-11', time: '00:30', zone: 'Asia/Manila', uncertain: false });
  assert.deepEqual(portLocal('2026-12-10T16:30:00Z'), { date: '2026-12-10', time: '16:30', zone: 'UTC', uncertain: true });
  assert.deepEqual(portLocal('2026-12-10T16:30:00Z', 'Mars/Olympus'), { date: '2026-12-10', time: '16:30', zone: 'UTC', uncertain: true });
  assert.deepEqual(portLocal('2026-12-10 16:30:00'), { date: '2026-12-10', time: '16:30', zone: '시간대 표시 없음', uncertain: true });
  assert.deepEqual(portLocal('2026-12-10'), { date: '2026-12-10', time: '', zone: '시간대 표시 없음', uncertain: true });
});

test('portLocal: 읽을 수 없는 글·없는 날짜는 null(날짜를 만들지 않는다)', () => {
  for (const bad of ['', '곧 출항', '2026-02-30T10:00:00+09:00', '2026-13-01', '12/10', '2026-12-10T25:00:00+09:00']) assert.equal(portLocal(bad), null, bad);
});

test('dayDiff · utcStampText', () => {
  assert.equal(dayDiff('2026-12-10', '2026-12-20'), 10);
  assert.equal(dayDiff('2026-12-31', '2027-01-01'), 1);
  assert.equal(dayDiff('2026-12-10', ''), null);
  assert.equal(utcStampText('2026-12-10 14:05:00', NOW), '12/10 22:05 마닐라 시간(3시간 전)');
  assert.equal(utcStampText('2026-12-10 16:50:00', NOW), '12/11 00:50 마닐라 시간(15분 전)');
  assert.equal(utcStampText('2026-12-07 17:05:00', NOW), '12/8 01:05 마닐라 시간(3일 전)');
  // UTC라는 가정이 틀린 것처럼 보이면(지금보다 미래) 바꾸지 않는다
  assert.equal(utcStampText('2026-12-11 01:00:00', NOW), '12/11 01:00 (ShipsGo가 적은 그대로, 시간대 확인 못 함)');
  assert.equal(utcStampText('', NOW), '');
});

/* ── 실제 / 예정 판정 ── */

test('legOf: DEPA + ACT가 있어야 실제 출항', () => {
  const leg = legOf(DEPARTED(), 'DEPA', CNTR);
  assert.equal(leg.verdict, 'actual');
  assert.equal(leg.points[0].local?.date, '2026-12-10');
  assert.match(departureVerdict(leg), /^실제 출항 확인됨\(ShipsGo 추적·실제\): 2026-12-10 14:30 \(BUSAN KRPUS 현지, \+09:00\)/);
  const arr = legOf(DEPARTED(), 'ARRV', CNTR);
  assert.equal(arr.verdict, 'estimated');
});

test('legOf: 예정(EST)만 있으면 실제가 아니다 — "아직 출항 기록 없음"', () => {
  const leg = legOf(NOT_YET(), 'DEPA', CNTR);
  assert.equal(leg.verdict, 'estimated');
  assert.equal(leg.containersActual, 0);
  const text = departureVerdict(leg);
  assert.match(text, /^아직 출항 기록 없음/);
  assert.match(text, /예정 출항만 있어요\(실제 아님\): 2026-12-20 18:00/);
  assert.doesNotMatch(text, /확인됨/);
});

test('legOf: 이동 기록이 없거나, 경로 날짜·SAILING 상태만 있으면 출항 기록 없음', () => {
  const leg = legOf(ship([], { status: 'SAILING' }), 'DEPA');
  assert.equal(leg.verdict, 'none');
  assert.match(departureVerdict(leg), /^아직 출항 기록 없음/);
  assert.equal(legOf(ship([box(CNTR, [mv('LOAD', 'ACT', PUS, '2026-12-10T09:00:00+09:00')])]), 'DEPA').verdict, 'none');
});

test('legOf: ACT/EST 표시가 없는 기록은 실제로 치지 않는다', () => {
  const leg = legOf(ship([box(CNTR, [mv('DEPA', null, PUS, '2026-12-10T14:30:00+09:00'), mv('DEPA', 'DONE', PUS, '2026-12-10T14:30:00+09:00')])]), 'DEPA');
  assert.equal(leg.verdict, 'none');
  assert.equal(leg.unmarked, 2);
});

test('legOf: 환적항의 실제 출항을 출발항 출항으로 착각하지 않는다', () => {
  const s = ship([box(CNTR, [mv('DEPA', 'EST', PUS, '2026-12-20T18:00:00+09:00'), mv('DEPA', 'ACT', HKG, '2026-12-05T10:00:00+08:00'), mv('ARRV', 'ACT', HKG, '2026-12-04T10:00:00+08:00'), mv('ARRV', 'EST', MNL, '2026-12-24T08:00:00+08:00')])]);
  const dep = legOf(s, 'DEPA');
  assert.equal(dep.verdict, 'estimated');
  assert.equal(dep.points[0].local?.date, '2026-12-20');
  const arr = legOf(s, 'ARRV');
  assert.equal(arr.verdict, 'estimated'); // 환적항 도착(ACT)은 입항이 아니다
  assert.equal(arr.points[0].local?.date, '2026-12-24');
});

test('legOf: 출발항 정보가 없으면 첫 출항 기록을 고르고 그렇게 골랐다고 표시한다', () => {
  const s = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-12-10T14:30:00+09:00'), mv('DEPA', 'EST', HKG, '2026-12-12T10:00:00+08:00')])], { route: null });
  const leg = legOf(s, 'DEPA');
  assert.equal(leg.verdict, 'actual');
  assert.equal(leg.guessedPort, true);
  assert.equal(leg.points[0].local?.date, '2026-12-10');
});

test('legOf: 도착항 정보가 없으면 마지막 입항 기록 하나만 — 환적항의 실제 입항이 최종항 예정을 덮지 않는다', () => {
  const s = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-12-01T10:00:00+09:00'), mv('ARRV', 'ACT', HKG, '2026-12-05T10:00:00+08:00'), mv('DEPA', 'EST', HKG, '2026-12-07T10:00:00+08:00'), mv('ARRV', 'EST', MNL, '2026-12-12T08:00:00+08:00')])], { route: null });
  const arr = legOf(s, 'ARRV');
  assert.equal(arr.verdict, 'estimated');
  assert.equal(arr.containersActual, 0);
  assert.equal(arr.points.length, 1);
  assert.equal(arr.points[0].place, 'MANILA PHMNL');
  assert.equal(arr.guessedPort, true);
  // 출항도 첫 기록 하나만: 첫 기록이 예정이면 뒤의 환적항 실제 출항을 쓰지 않는다
  const d = legOf(ship([box(CNTR, [mv('DEPA', 'EST', PUS, '2026-12-20T18:00:00+09:00'), mv('DEPA', 'ACT', HKG, '2026-12-05T10:00:00+08:00')])], { route: null }), 'DEPA');
  assert.equal(d.verdict, 'estimated');
  assert.equal(d.points[0].place, 'BUSAN KRPUS');
});

test('legOf: 컨테이너 둘 중 하나만 실제 출항이면 "확인됨"이 아니라 일부', () => {
  const s = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-12-10T14:30:00+09:00')]), box(CNTR2, [mv('DEPA', 'EST', PUS, '2026-12-17T14:30:00+09:00')])]);
  const all = legOf(s, 'DEPA');
  assert.equal(all.verdict, 'partial');
  assert.match(departureVerdict(all), /^컨테이너 2개 중 1개만 실제 출항 기록/);
  // 찾은 컨테이너가 있으면 그 컨테이너만 본다
  assert.equal(legOf(s, 'DEPA', CNTR).verdict, 'actual');
  assert.equal(legOf(s, 'DEPA', CNTR2).verdict, 'estimated');
});

test('legOf: 실제 기록인데 시각을 못 읽으면 날짜 없이 실제라고만 한다', () => {
  const leg = legOf(ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '곧')])]), 'DEPA');
  assert.equal(leg.verdict, 'actual');
  assert.equal(leg.points[0].local, null);
  assert.match(departureVerdict(leg), /시각을 못 읽음/);
  assert.doesNotMatch(departureVerdict(leg), /\d{4}-\d{2}-\d{2}/);
});

/* ── 비교 ── */

test('compareLeg: 같은 날이면 같음, 다르면 며칠 차이인지와 함께 ⚠️', () => {
  const same = compareLeg('출항', '2026-12-10', 'manual', legOf(DEPARTED(), 'DEPA'));
  assert.equal(same.kind, 'same');
  assert.deepEqual(same.lines, ['- 출항일: 회사 12/10(수동 입력) ↔ 추적·실제 12/10 → 같음']);
  const diff = compareLeg('출항', '2026-12-10', 'manual', legOf(NOT_YET(), 'DEPA'));
  assert.equal(diff.kind, 'diff');
  assert.deepEqual(diff.lines, ['- 출항일: 회사 12/10(수동 입력) ↔ 추적·예정 12/20 → ⚠️ 다름 (추적이 10일 늦음)']);
});

test('compareLeg: 한국 자정 직후 출항 — 마닐라로는 전날이지만 차이로 잡지 않는다', () => {
  const s = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-12-11T00:30:00+09:00')])]);
  assert.equal(compareLeg('출항', '2026-12-11', 'manual', legOf(s, 'DEPA')).kind, 'same');
  assert.equal(compareLeg('출항', '2026-12-10', 'manual', legOf(s, 'DEPA')).kind, 'diff');
});

test('compareLeg: 시간대를 모르는 시각이 하루만 다르면 판단 못 함, 이틀 이상이면 다름', () => {
  const s = ship([box(CNTR, [mv('DEPA', 'ACT', { code: 'KRPUS', name: 'BUSAN' }, '2026-12-10T16:30:00Z')])]);
  const one = compareLeg('출항', '2026-12-11', 'manual', legOf(s, 'DEPA'));
  assert.equal(one.kind, 'unsure');
  assert.match(one.lines[0], /판단 못 함/);
  assert.doesNotMatch(one.lines[0], /⚠️/);
  assert.equal(compareLeg('출항', '2026-12-13', 'manual', legOf(s, 'DEPA')).kind, 'diff');
});

test('compareLeg: 회사 기록은 "실제"라는데 추적에 실제 기록이 없으면 ⚠️', () => {
  const r = compareLeg('출항', '2026-12-20', 'act', legOf(NOT_YET(), 'DEPA'));
  assert.equal(r.kind, 'diff');
  assert.match(r.lines.join('\n'), /회사 기록은 출항일을 '선사 추적·실제'라고 하는데, 지금 ShipsGo에는 실제 출항 기록이 없어요/);
});

test('compareLeg: 한쪽 날짜가 없으면 비교 못 함(채워 넣지 않는다)', () => {
  assert.match(compareLeg('입항', '', null, legOf(DEPARTED(), 'ARRV')).lines[0], /회사 기록에 날짜가 없어 비교 못 함 \(추적·예정 12\/14\)/);
  const none = compareLeg('출항', '2026-12-10', 'manual', legOf(ship([]), 'DEPA'));
  assert.equal(none.kind, 'na');
  assert.match(none.lines[0], /추적 날짜 없음 → 비교 못 함/);
});

/* ── 일정 변경 기록 ── */

const row = (id: number, field: 'dep' | 'arr', oldDate: string, newDate: string, createdAt: string, applied = 0): SchedRow => ({ id: String(id), shipmentId: `s${id}`, voyageId: '9', field, oldDate, newDate, applied, createdAt });

test('historySteps: 화물마다 한 줄씩인 같은 변경은 하나로, 시간 순서로', () => {
  const steps = historySteps([row(12, 'dep', '2026-12-10', '2026-12-20', '2026-12-09 14:00:00'), row(3, 'dep', '2026-12-20', '2026-12-10', '2026-12-05 09:00:00', 2), row(11, 'dep', '2026-12-10', '2026-12-20', '2026-12-09 14:00:00'), row(4, 'arr', '2026-12-24', '2026-12-14', '2026-12-05 09:00:00')], 'dep');
  assert.deepEqual(steps, [
    { oldDate: '2026-12-20', newDate: '2026-12-10', at: '2026-12-05 09:00:00' },
    { oldDate: '2026-12-10', newDate: '2026-12-20', at: '2026-12-09 14:00:00' },
  ]);
});

test('historyLines: 12/20 → 12/10 → 12/20이면 되돌아갔다고 말한다', () => {
  const steps = historySteps([row(3, 'dep', '2026-12-20', '2026-12-10', '2026-12-05 09:00:00'), row(11, 'dep', '2026-12-10', '2026-12-20', '2026-12-09 14:00:00')], 'dep');
  const r = historyLines('출항', steps, '2026-12-20');
  assert.equal(r.reverted, true);
  assert.deepEqual(r.lines.slice(0, 2), ['- 출항 12/20 → 12/10 (서버 기록 12/5 09:00) · 10일 앞당겨짐', '- 출항 12/10 → 12/20 (서버 기록 12/9 14:00) · 10일 뒤로 밀림']);
  assert.match(r.lines[2], /⚠️ 지금 출항일 12\/20.*되돌아간 것으로 보여요/);
});

test('historyLines: 한 번 밀리기만 했으면 되돌아간 흔적 없음', () => {
  const r = historyLines('출항', historySteps([row(11, 'dep', '2026-12-10', '2026-12-20', '2026-12-09 14:00:00')], 'dep'), '2026-12-20');
  assert.equal(r.reverted, false);
  assert.match(r.lines[1], /되돌아간 흔적 없음/);
});

test('historyLines: 지금 회사 날짜가 마지막 변경 기록과 다르면 그 사실을 말하고, 예전 날짜와 같으면 되돌아감', () => {
  const r = historyLines('출항', historySteps([row(11, 'dep', '2026-12-10', '2026-12-20', '2026-12-09 14:00:00')], 'dep'), '2026-12-10');
  assert.equal(r.reverted, true);
  assert.match(r.lines[1], /지금 회사 기록 출항일\(12\/10\)은 마지막 변경 기록\(12\/20\)과 달라요/);
  assert.match(r.lines[2], /12\/10\(으\)로 되돌아간 것으로 보여요/);
  assert.deepEqual(historyLines('출항', [], '2026-12-10'), { lines: [], reverted: false });
});

test('historyLines: 변경 기록이 잘렸으면 "되돌아간 흔적 없음"이라고 단정하지 않는다', () => {
  const steps = historySteps([row(11, 'dep', '2026-12-22', '2026-12-20', '2026-12-09 14:00:00')], 'dep');
  const cut = historyLines('출항', steps, '2026-12-20', 200);
  assert.equal(cut.reverted, false);
  assert.doesNotMatch(cut.lines.join('\n'), /되돌아간 흔적 없음/);
  assert.match(cut.lines[1], /최근 200줄만 읽었어요 → 그 앞의 출항 변경은 못 봐서, 12\/20\(으\)로 되돌아간 것인지 확인 못 함/);
  // 잘렸어도 보이는 기록 안에서 되돌아간 것은 말한다
  assert.equal(historyLines('출항', historySteps([row(3, 'dep', '2026-12-20', '2026-12-22', 'x'), row(11, 'dep', '2026-12-22', '2026-12-20', 'x')], 'dep'), '2026-12-20', 200).reverted, true);
});

/* ── 이 항차의 운송이 맞는지 ── */

test('tripFit: 날짜가 21일 넘게 다르면 다른 운송, 견줄 날짜가 없으면 모름', () => {
  const dep = legOf(DEPARTED(), 'DEPA');
  const arr = legOf(DEPARTED(), 'ARRV');
  assert.equal(tripFit({ dep: '2026-12-10', arr: '' }, dep, arr).fit, 'ok');
  assert.equal(tripFit({ dep: '2026-12-31', arr: '' }, dep, arr).fit, 'ok'); // 21일
  const far = tripFit({ dep: '2027-01-01', arr: '' }, dep, arr);
  assert.equal(far.fit, 'other');
  assert.equal(far.why, '추적 출항 2026-12-10 ↔ 회사 기록 출항일 2027-01-01, 22일 차이');
  // 출항 날짜를 못 견주면 입항 날짜로
  assert.equal(tripFit({ dep: '', arr: '2026-12-14' }, dep, arr).fit, 'ok');
  assert.equal(tripFit({ dep: '', arr: '2026-08-01' }, dep, arr).fit, 'other');
  assert.equal(tripFit({ dep: '', arr: '' }, dep, arr).fit, 'unknown');
  assert.equal(tripFit({ dep: '2026-12-10', arr: '2026-12-14' }, legOf(ship([]), 'DEPA'), legOf(ship([]), 'ARRV')).fit, 'unknown');
});

/* ── 전체 흐름 ── */

const VOYAGE = { id: 9, voyage_code: 'FROZEN24', departure_date: '2026-12-10', arrival_date: '2026-12-14', departure_date_src: 'manual', arrival_date_src: 'est', shipsgo_checked_at: '2026-12-10 03:00:00', container_no: CNTR };
type Fake = { deps: CheckDeps; rowCalls: { table: string; whereCol?: string; whereVal?: string; q?: string }[]; finds: SgFind[]; gets: number[] };
function fake(opts: { voyages?: unknown[]; voyagesByWhere?: unknown[] | Error; sched?: unknown[] | Error; token?: string; found?: (f: SgFind) => SgShipment[] | Error; detail?: (id: number) => SgShipment | Error } = {}): Fake {
  const rowCalls: Fake['rowCalls'] = [];
  const finds: SgFind[] = [];
  const gets: number[] = [];
  const deps: CheckDeps = {
    now: NOW,
    token: opts.token ?? TOKEN,
    fetchRows: async (o) => {
      rowCalls.push({ table: o.table, whereCol: o.whereCol, whereVal: o.whereVal, ...(o.q ? { q: o.q } : {}) });
      if (o.table === 'voyages' && opts.voyagesByWhere && o.whereCol) {
        if (opts.voyagesByWhere instanceof Error) throw opts.voyagesByWhere;
        return JSON.stringify({ ok: true, rows: opts.voyagesByWhere });
      }
      if (o.table === 'voyages') return JSON.stringify({ ok: true, rows: opts.voyages ?? [VOYAGE] });
      if (opts.sched instanceof Error) throw opts.sched;
      return JSON.stringify({ ok: true, rows: opts.sched ?? [] });
    },
    find: async (f) => {
      finds.push({ by: f.by, value: f.value });
      const r = opts.found ? opts.found(f) : [DEPARTED()];
      if (r instanceof Error) throw r;
      return { shipments: r, more: false };
    },
    get: async (id) => {
      gets.push(id);
      const r = opts.detail ? opts.detail(id) : DEPARTED();
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return { deps, rowCalls, finds, gets };
}

test('departureCheck: 실제 출항 — 회사 기록(수동 입력)과 추적값을 나란히, 확인 시각까지', async () => {
  const f = fake();
  const text = await departureCheck({ voyageCode: 'frozen24' }, f.deps);
  const lines = text.split('\n');
  assert.equal(lines[0], '[FROZEN24 출항 확인] 조회만 했어요(ShipsGo에 새로 등록·수정한 것 없음).');
  assert.equal(lines[1], '▶ 실제 출항 확인됨(ShipsGo 추적·실제): 2026-12-10 14:30 (BUSAN KRPUS 현지, +09:00) · 선박 TEST VESSEL · 선사 항차 0012S');
  assert.ok(lines.includes('- 출항일: 2026-12-10 (수동 입력)'));
  assert.ok(lines.includes('- 입항일: 2026-12-14 (선사 추적·예정)'));
  assert.ok(lines.includes('- 회사 서버가 ShipsGo를 마지막으로 확인한 시각: 12/10 03:00 (서버가 적은 그대로, 시간대 모름)'));
  assert.ok(lines.includes(`■ ShipsGo 추적 (컨테이너 ${CNTR} — 회사 기록 container_no 칸)`));
  assert.ok(lines.includes('- 선사: TEST LINE · ShipsGo 상태: SAILING(운항 중)'));
  assert.ok(lines.includes('- 입항 예정(실제 아님): 2026-12-14 08:00 (MANILA PHMNL 현지, +08:00) · 선박 TEST VESSEL · 선사 항차 0012S'));
  assert.ok(lines.includes('- ShipsGo가 선사를 마지막으로 확인: 12/10 22:05 마닐라 시간(3시간 전) · 마지막으로 값이 바뀐 때: 12/10 14:10 마닐라 시간(11시간 전)'));
  assert.ok(lines.includes('- 출항일: 회사 12/10(수동 입력) ↔ 추적·실제 12/10 → 같음'));
  assert.ok(lines.includes('- 입항일: 회사 12/14(선사 추적·예정) ↔ 추적·예정 12/14 → 같음'));
  assert.doesNotMatch(text, /⚠️/);
  // 요청: 회사 서버 두 번(항차, 변경 기록), ShipsGo 찾기 1 + 상세 1
  assert.deepEqual(f.rowCalls, [{ table: 'voyages', whereCol: 'voyage_code', whereVal: 'FROZEN24' }, { table: 'kakao_sched_change', whereCol: 'voyage_id', whereVal: '9' }]);
  assert.deepEqual(f.finds, [{ by: 'container_number', value: CNTR }]);
  assert.deepEqual(f.gets, [1001]);
});

test('departureCheck: 예정만 있으면 "아직 출항 기록 없음" — 회사 날짜가 지났다는 것과 차이를 ⚠️로', async () => {
  const f = fake({ found: () => [NOT_YET()], detail: () => NOT_YET(), sched: [{ id: 3, shipment_id: 1, voyage_id: 9, field: 'dep', old_date: '2026-12-20', new_date: '2026-12-10', applied: 2, created_at: '2026-12-05 09:00:00' }, { id: 5, shipment_id: 1, voyage_id: 77, field: 'dep', old_date: '2026-12-10', new_date: '2026-12-01', applied: 0, created_at: '2026-12-06 09:00:00' }] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  const lines = text.split('\n');
  assert.match(lines[1], /^▶ 아직 출항 기록 없음 — ShipsGo에는 예정 출항만 있어요\(실제 아님\): 2026-12-20 18:00/);
  assert.doesNotMatch(text, /실제 출항 확인됨/);
  assert.ok(lines.includes('- 출항 예정(실제 아님): 2026-12-20 18:00 (BUSAN KRPUS 현지, +09:00) · 선박 TEST VESSEL · 선사 항차 0012S'));
  assert.ok(lines.includes('- 실제 출항: 아직 출항 기록 없음'));
  assert.ok(lines.includes('- 출항일: 회사 12/10(수동 입력) ↔ 추적·예정 12/20 → ⚠️ 다름 (추적이 10일 늦음)'));
  assert.ok(lines.includes('- ⚠️ 회사 기록 출항일 12/10은(는) 지났는데(한국 날짜 기준) ShipsGo에는 실제 출항 기록이 없어요'));
  // 변경 기록: 이 항차 것만(voyage_id 77은 뺀다)
  assert.ok(lines.includes('- 출항 12/20 → 12/10 (서버 기록 12/5 09:00) · 10일 앞당겨짐'));
  assert.doesNotMatch(text, /12\/1[^0-9]/);
  assert.match(text, /되돌아간 흔적 없음/);
});

test('departureCheck: 오늘 출항 예정인 배는 "지났는데"라고 하지 않는다', async () => {
  const today = ship([box(CNTR, [mv('DEPA', 'EST', PUS, '2026-12-11T18:00:00+09:00')])], { status: 'LOADED' });
  const f = fake({ voyages: [{ ...VOYAGE, departure_date: '2026-12-11' }], found: () => [today], detail: () => today });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.doesNotMatch(text, /지났는데/);
  assert.match(text, /추적·예정 12\/11 → 같음/);
});

test('departureCheck: 토큰이 없으면 회사 기록만으로 답하고 연결 방법을 알려 준다(ShipsGo는 부르지 않는다)', async () => {
  const f = fake({ token: '' });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text.split('\n')[1], /^▶ 실제 출항 여부 확인 못 함 — 회사 기록 출항일 2026-12-10은\(는\) '수동 입력'이라/);
  assert.match(text, /ShipsGo가 연결돼 있지 않아/);
  assert.match(text, /ShipsGo 연결 방법: .*설정 → 회사·구글 → "선사 추적 \(ShipsGo\)"/);
  assert.ok(text.includes('- 출항일: 2026-12-10 (수동 입력)'));
  assert.doesNotMatch(text, /실제 출항 확인됨/);
  assert.equal(f.finds.length + f.gets.length, 0);
});

test('departureCheck: 토큰 없이 회사 기록이 "선사 추적·실제"면 그 출처를 밝혀 답한다(도로시가 직접 본 것은 아님)', async () => {
  const f = fake({ token: '', voyages: [{ ...VOYAGE, departure_date_src: 'act' }] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text.split('\n')[1], /^▶ 회사 서버 기록으로는 2026-12-10 출항\(선사 추적·실제\)이에요\. 도로시가 ShipsGo에서 직접 다시 확인한 것은 아니에요\./);
});

test('departureCheck: 회사 기록에 번호가 없으면 ShipsGo를 부르지 않고 그렇게 말한다', async () => {
  const { container_no: _c, ...noNumber } = VOYAGE;
  const f = fake({ voyages: [noNumber] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text, /컨테이너 번호나 B\/L·부킹 번호를 찾지 못해 ShipsGo를 조회하지 못했어요/);
  assert.match(text.split('\n')[1], /실제 출항 여부 확인 못 함/);
  assert.equal(f.finds.length, 0);
  // 사장님이 번호를 주면 그 번호로 찾는다
  const g = fake({ voyages: [noNumber] });
  await departureCheck({ voyageCode: 'FROZEN24', container: CNTR, booking: null }, g.deps);
  assert.deepEqual(g.finds, [{ by: 'container_number', value: CNTR }]);
});

test('departureCheck: ShipsGo에 등록된 화물이 없으면 찾지 못했다고 하고, 새로 등록하지 않는다', async () => {
  const f = fake({ voyages: [{ ...VOYAGE, mbl_no: 'TESTBKG0001' }], found: () => [] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text.split('\n')[1], /^▶ ShipsGo에서 이 항차 화물을 찾지 못함 → 실제 출항 여부 확인 못 함/);
  assert.match(text, /도로시는 새로 등록하지 않아요/);
  assert.deepEqual(f.finds.map((x) => x.by), ['container_number', 'booking_number']);
  assert.equal(f.gets.length, 0);
  assert.doesNotMatch(text, /실제 출항 확인됨/);
});

test('departureCheck: 돌려받은 화물의 번호가 요청과 다르면 그 날짜를 쓰지 않는다', async () => {
  const other = ship([box('ZZZU0000005', [mv('DEPA', 'ACT', PUS, '2026-12-01T10:00:00+09:00')])], { container_number: 'ZZZU0000005', booking_number: 'OTHERBKG999' });
  const f = fake({ found: () => [other], detail: () => other });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text, /번호가 요청한 번호와 달라 쓰지 않았어요/);
  assert.doesNotMatch(text, /2026-12-01/);
  assert.doesNotMatch(text, /실제 출항 확인됨/);
});

test('departureCheck: 보관 처리된 화물은 쓰지 않는다', async () => {
  const gone = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-11-01T10:00:00+09:00')])], { discarded_at: '2026-11-20 00:00:00' });
  const f = fake({ found: () => [gone] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text, /보관 처리된 것만 있음/);
  assert.doesNotMatch(text, /2026-11-01/);
  assert.equal(f.gets.length, 0);
});

test('departureCheck: ShipsGo 오류면 회사 기록으로 답하고 이유를 붙인다 — 토큰은 어디에도 없다', async () => {
  for (const err of [new ShipsGoError('bad_token', 'ShipsGo가 토큰을 받아 주지 않았어요(401). 설정 → ShipsGo 연결에서 토큰을 다시 붙여 넣어 주세요.'), new Error(`boom X-Shipsgo-User-Token: ${TOKEN}`)]) {
    const f = fake({ found: () => err });
    const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
    assert.match(text, /- ShipsGo 조회 실패: /);
    assert.match(text.split('\n')[1], /실제 출항 여부 확인 못 함/);
    assert.ok(text.includes('- 출항일: 2026-12-10 (수동 입력)'));
    assert.ok(!text.includes(TOKEN));
    assert.doesNotMatch(text, /boom/);
  }
});

test('departureCheck: 결과 글에 토큰과 같은 글이 섞여 들어와도 가린다', async () => {
  const f = fake({ voyages: [{ ...VOYAGE, container_no: undefined, [`cntr_${TOKEN}`]: CNTR }] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.ok(!text.includes(TOKEN));
  assert.match(text, /회사 기록 cntr_\(토큰 가림\) 칸/);
});

test('departureCheck: 항차가 없거나 코드가 이상하면 날짜 없이 그렇게만 말한다', async () => {
  const bad = fake();
  assert.match(await departureCheck({ voyageCode: '냉동 24차' }, bad.deps), /항차 코드가 없거나 모양이 달라/);
  assert.equal(bad.rowCalls.length, 0);
  // 서버가 조건을 무시하고 다른 항차를 돌려줘도 그 항차의 날짜를 쓰지 않는다
  const f = fake({ voyages: [{ ...VOYAGE, voyage_code: 'FROZEN23' }] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text, /회사 기록\(voyages\)에 FROZEN24 항차가 없어요/);
  assert.doesNotMatch(text, /2026-12-10/);
  assert.equal(f.finds.length, 0);
  assert.deepEqual(f.rowCalls, [{ table: 'voyages', whereCol: 'voyage_code', whereVal: 'FROZEN24' }, { table: 'voyages', whereCol: undefined, whereVal: undefined, q: 'FROZEN24' }]);
});

test('departureCheck: 서버가 voyage_code 조건을 못 받거나 빈 답을 주면 글자 찾기로 한 번 더 — 그래도 코드가 정확히 같은 줄만', async () => {
  for (const byWhere of [new Error('where_col 못 씀'), []]) {
    const f = fake({ voyagesByWhere: byWhere, voyages: [{ ...VOYAGE, id: 8, voyage_code: 'FROZEN240', departure_date: '2026-01-01' }, VOYAGE] });
    const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
    assert.match(text, /▶ 실제 출항 확인됨/);
    assert.ok(text.includes('- 출항일: 2026-12-10 (수동 입력)'));
    assert.doesNotMatch(text, /2026-01-01/);
  }
  const both = fake({ voyagesByWhere: new Error('회사 서버 오류'), voyages: [] });
  assert.match(await departureCheck({ voyageCode: 'FROZEN24' }, both.deps), /회사 서버에서 항차를 읽지 못해 확인하지 못했음: 회사 서버 오류/);
});

test('departureCheck: 회사 서버를 못 읽으면 그 이유만, 변경 기록만 못 읽으면 나머지는 답한다', async () => {
  const down = fake();
  down.deps.fetchRows = async () => { throw new Error('회사 서버에 연결할 수 없어요.'); };
  assert.match(await departureCheck({ voyageCode: 'FROZEN24' }, down.deps), /회사 서버에서 항차를 읽지 못해 확인하지 못했음: 회사 서버에 연결할 수 없어요/);
  const f = fake({ sched: new Error('x') });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text, /변경 기록을 읽지 못했어요 → 날짜가 되돌아갔는지 확인 못 함/);
  assert.match(text, /▶ 실제 출항 확인됨/);
});

const OLD_TRIP = (over: Record<string, unknown> = {}) => ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-08-01T10:00:00+09:00'), mv('ARRV', 'ACT', MNL, '2026-08-05T08:00:00+08:00')])], { status: 'DISCHARGED', id: 900, ...over });
const FUTURE = { ...VOYAGE, departure_date: '2026-12-20', arrival_date: '2026-12-24' };

test('departureCheck: 다시 쓰인 컨테이너 — 예전 운송의 실제 출항을 이 항차의 출항으로 말하지 않는다', async () => {
  const f = fake({ voyages: [FUTURE], found: () => [OLD_TRIP()], detail: () => OLD_TRIP() });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  const lines = text.split('\n');
  assert.match(lines[1], /^▶ 출항 여부 판단 못 함 — TSTU0000014\(으\)로 찾은 ShipsGo 화물은 이 항차가 아닌 다른\(예전\) 운송으로 보여요\(추적 출항 2026-08-01 ↔ 회사 기록 출항일 2026-12-20, 141일 차이\)/);
  assert.doesNotMatch(text, /실제 출항 확인됨/);
  assert.doesNotMatch(text, /추적이 141일/);
  assert.match(text, /다른 운송으로 보고 비교하지 않았어요/);
  assert.ok(lines.includes('- 출항일: 2026-12-20 (수동 입력)'));
});

test('departureCheck: 예전 운송과 이번 운송이 같이 있으면 이번 것만 쓴다', async () => {
  const cur = ship([box(CNTR, [mv('DEPA', 'EST', PUS, '2026-12-21T18:00:00+09:00')])], { status: 'BOOKED', id: 901 });
  const f = fake({ voyages: [FUTURE], found: () => [OLD_TRIP(), cur], detail: (id) => (id === 900 ? OLD_TRIP() : cur) });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text.split('\n')[1], /^▶ 아직 출항 기록 없음 — ShipsGo에는 예정 출항만 있어요\(실제 아님\): 2026-12-21 18:00/);
  assert.doesNotMatch(text, /2026-08-01/);
  assert.match(text, /1건은 날짜가 회사 기록과 21일 넘게 달라\(다른 운송\) 쓰지 않았어요/);
});

test('departureCheck: 컨테이너로는 예전 운송만 나오면 다음 번호(B/L)로 이 항차 화물을 찾는다', async () => {
  const cur = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-12-20T18:00:00+09:00')])], { id: 901 });
  const f = fake({ voyages: [{ ...FUTURE, mbl_no: 'TESTBKG0001' }], found: (q) => (q.by === 'container_number' ? [OLD_TRIP()] : [cur]), detail: (id) => (id === 900 ? OLD_TRIP() : cur) });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text.split('\n')[1], /^▶ 실제 출항 확인됨\(ShipsGo 추적·실제\): 2026-12-20 18:00/);
  assert.match(text, /찾은 화물이 다른\(예전\) 운송으로 보여 쓰지 않았어요/);
});

test('departureCheck: 회사 기록에 날짜가 없으면 실제 출항을 전하되 이 항차 것인지 확인 못 했다고 붙인다', async () => {
  const f = fake({ voyages: [{ ...VOYAGE, departure_date: null, arrival_date: null }] });
  const line = (await departureCheck({ voyageCode: 'FROZEN24' }, f.deps)).split('\n')[1];
  assert.match(line, /^▶ 실제 출항 확인됨/);
  assert.match(line, /단, 날짜를 견줄 수 없어.*이 항차의 운송인지는 확인하지 못했어요/);
});

test('departureCheck: ShipsGo가 추적 정보를 못 받은 화물은 "확인 못 함" — 날짜가 지났다는 ⚠️를 붙이지 않는다', async () => {
  for (const status of ['UNTRACKED', 'INPROGRESS', 'NEW']) {
    const blind = ship([], { status, route: null });
    const f = fake({ found: () => [blind], detail: () => blind });
    const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
    assert.match(text.split('\n')[1], /^▶ 출항 여부 확인 못 함 — ShipsGo가 이 화물의 이동 기록을 아직 못 받았어요\(ShipsGo 상태: .+\)\. 아직 출항 기록 없음이지만 '출항하지 않았다'는 뜻은 아니에요$/, status);
    assert.doesNotMatch(text, /지났는데/);
    assert.doesNotMatch(text, /실제 출항 확인됨/);
  }
  // 추적은 되고 있는데(선적됨) 출항 기록만 없으면 예전처럼 ⚠️
  const loaded = ship([box(CNTR, [mv('LOAD', 'ACT', PUS, '2026-12-09T09:00:00+09:00')])], { status: 'LOADED' });
  const g = fake({ found: () => [loaded], detail: () => loaded });
  const t2 = await departureCheck({ voyageCode: 'FROZEN24' }, g.deps);
  assert.match(t2.split('\n')[1], /^▶ 아직 출항 기록 없음 — ShipsGo에 실제·예정 출항 기록이 모두 없어요/);
  assert.match(t2, /지났는데/);
});

test('departureCheck: 변경 기록이 한도(200줄)까지 차면 되돌아갔는지 단정하지 않는다', async () => {
  const sched = Array.from({ length: HISTORY_LIMIT }, (_, i) => ({ id: 1000 + i, shipment_id: i, voyage_id: 9, field: 'dep', old_date: '2026-12-22', new_date: '2026-12-10', applied: 0, created_at: '2026-12-09 14:00:00' }));
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, fake({ sched }).deps);
  assert.doesNotMatch(text, /되돌아간 흔적 없음/);
  assert.match(text, /최근 200줄만 읽었어요 → 그 앞의 출항 변경은 못 봐서/);
  const few = await departureCheck({ voyageCode: 'FROZEN24' }, fake({ sched: sched.slice(0, 199) }).deps);
  assert.match(few, /되돌아간 흔적 없음/);
});

test('departureCheck: 회사 기록에 컨테이너가 둘인데 하나만 확인했으면 맨 윗줄에 그렇게 적는다', async () => {
  const f = fake({ voyages: [{ ...VOYAGE, container_no: `${CNTR}, ${CNTR2}` }] });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.match(text.split('\n')[1], /^▶ 실제 출항 확인됨.* — 단, 회사 기록의 컨테이너 중 TSTU0000014만 확인했어요\(TSTU0000020은\(는\) 조회 안 함\)$/);
  assert.match(text, /컨테이너 TSTU0000020의 출항 여부\(조회하지 않음/);
  // 한 화물 안에 컨테이너가 둘이면 본 것이 하나뿐이라고 적는다
  const two = ship([box(CNTR, [mv('DEPA', 'ACT', PUS, '2026-12-10T14:30:00+09:00')]), box(CNTR2, [mv('DEPA', 'EST', PUS, '2026-12-17T14:30:00+09:00')])]);
  const g = fake({ found: () => [two], detail: () => two });
  assert.match((await departureCheck({ voyageCode: 'FROZEN24' }, g.deps)).split('\n')[1], /단, 이 화물의 컨테이너 2개 중 TSTU0000014만 봤어요$/);
});

test('departureCheck: 번호가 안 맞는 화물만 계속 나와도 ShipsGo 요청은 5번에서 멈춘다', async () => {
  let n = 0;
  const other = () => ship([box('ZZZU0000005', [])], { id: 2000 + n++, container_number: 'ZZZU0000005', booking_number: 'OTHERBKG999' });
  const f = fake({ voyages: [{ ...VOYAGE, container_no: `${CNTR}, ${CNTR2}`, mbl_no: 'TESTBKG0001' }], found: () => [other(), other()], detail: () => other() });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.equal(f.finds.length + f.gets.length, 5);
  assert.match(text, /ShipsGo 조회를 한 번에 5번까지만 해서/);
  assert.doesNotMatch(text, /실제 출항 확인됨/);
});

test('departureCheck: ShipsGo 요청은 많아야 5번(찾기 3 + 상세 2)', async () => {
  const f = fake({ voyages: [{ ...VOYAGE, seal: CNTR2, mbl_no: 'TESTBKG0001' }], found: (q) => (q.by === 'booking_number' ? [DEPARTED(), ship([], { id: 1002 }), ship([], { id: 1003 })] : []), detail: () => DEPARTED() });
  const text = await departureCheck({ voyageCode: 'FROZEN24' }, f.deps);
  assert.equal(f.finds.length, 3);
  assert.equal(f.gets.length, 2);
  assert.match(text, /TESTBKG0001로 등록된 화물이 더 있어요/);
  assert.match(text, /\(먼저 찾아본 번호\)/);
});

test('팀원: 물류운영팀만 출항 확인(읽기 전용)을 쓴다', async () => {
  const { memberMayUse, teamMember, TEAM } = await import('../src/lib/team');
  assert.equal(memberMayUse(teamMember('logistics')!, 'company_departure_check'), true);
  for (const m of TEAM) if (m.id !== 'logistics') assert.equal(memberMayUse(m, 'company_departure_check'), false, m.id);
});
