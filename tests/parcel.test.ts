// 택배 조회(parcel): 번호 확인, 시각 줄이기, 도로시 도구 결과 글(세 줄 + 최근 5건), 실패 글, 서버 요청 모양.
// 가짜 fetch, 자리표시 송장번호(000000000000)만 — 저장소가 공개라 실제 번호는 쓰지 않는다.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { setCompanyConfig } from '../src/lib/company';
import { carrierCode, cjTrackingUrl, normalizeParcelNo, parcelText, shortTime, trackParcel, type ParcelResult } from '../src/lib/parcel';

const NO = '000000000000';
const URL_NO = `https://trace.cjlogistics.com/next/tracking.html?wblNo=${NO}`;

type Call = { url: string; method: string; headers: Record<string, string> };
let calls: Call[] = [];
function stubFetch(answer: { status: number; body: unknown } | 'throw') {
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: String(init?.method ?? 'GET'), headers: (init?.headers ?? {}) as Record<string, string> });
    if (answer === 'throw') throw new TypeError('Network request failed');
    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), { status: answer.status });
  }) as typeof fetch;
}

beforeEach(() => setCompanyConfig('https://example.test/backend/api/dorothy_report.php', 'test-token'));

const events = [
  { time: '2026-12-01 17:00:00', place: '테스트집배점', stage: '집화처리' },
  { time: '2026-12-01 21:00:00', place: '테스트터미널', stage: '간선상차' },
  { time: '2026-12-02 03:05:11', place: '테스트허브', stage: '간선하차' },
  { time: '2026-12-02 23:05:11', place: '테스트터미널2', stage: '간선하차' },
  { time: '2026-12-03 08:40:00', place: '테스트대리점', stage: '배송출발' },
  { time: '2026-12-03 15:10:22', place: '테스트대리점', stage: '배송완료' },
];
const okResult: ParcelResult = {
  ok: true, carrier: 'CJ대한통운', no: NO, events, latest: events[5], cached: false, fetched_at: '2026-12-07 10:00:00 (KST)', url: URL_NO,
};

/* ── 순수 함수 ── */

test('normalizeParcelNo strips hyphens/spaces and enforces 10–14 digits', () => {
  assert.equal(normalizeParcelNo('0000-0000-0000'), NO);
  assert.equal(normalizeParcelNo(' 0000 0000 00 '), '0000000000');
  assert.equal(normalizeParcelNo('000000000'), null);
  assert.equal(normalizeParcelNo('0000000000000'), '0000000000000');
  assert.equal(normalizeParcelNo('00000000000000'), '00000000000000');
  assert.equal(normalizeParcelNo('000000000000000'), null);
  assert.equal(normalizeParcelNo('00000O000000'), null);
  assert.equal(normalizeParcelNo(''), null);
  assert.equal(normalizeParcelNo(undefined), null);
});

test('shortTime gives M/D HH:mm and leaves unknown shapes alone', () => {
  assert.equal(shortTime('2026-12-03 08:40:00'), '12/3 08:40');
  assert.equal(shortTime('2026-01-09T23:05'), '1/9 23:05');
  assert.equal(shortTime('어제 오후'), '어제 오후');
  assert.equal(shortTime(''), '');
});

test('parcelText: three summary lines, then up to 5 recent events newest first, then the official link', () => {
  const t = parcelText(okResult, NO);
  const lines = t.split('\n');
  assert.equal(lines[0], '현재 위치: 테스트대리점');
  assert.equal(lines[1], '최근 처리: 12/3 15:10');
  assert.equal(lines[2], '배송 단계: 배송완료');
  assert.match(t, /최근 처리 기록\(최신 먼저, 5\/6건\)/);
  const ev = lines.filter((l) => l.startsWith('- '));
  assert.equal(ev.length, 5);
  assert.equal(ev[0], '- 12/3 15:10 · 테스트대리점 · 배송완료');
  assert.equal(ev[4], '- 12/1 21:00 · 테스트터미널 · 간선상차');
  assert.ok(!t.includes('집화처리'), 'oldest (6th) event is dropped');
  assert.ok(t.includes(URL_NO));
  assert.match(t, /방금 조회/);
  assert.match(parcelText({ ...okResult, cached: true }, NO), /10분 안에 조회해 둔 결과/);
});

test('parcelText never invents missing values', () => {
  const t = parcelText({ ok: true, no: NO, events: [{ time: '', place: '', stage: '집화처리' }], url: URL_NO }, NO);
  assert.match(t, /현재 위치: \(정보 없음\)/);
  assert.match(t, /최근 처리: \(정보 없음\)/);
  assert.match(t, /배송 단계: 집화처리/);
});

test('parcelText: bad number tells Dorothy to ask the owner again', () => {
  const t = parcelText({ ok: false, error: 'bad_number', message: 'x' }, '12-34');
  assert.match(t, /다시 알려 달라고/);
  assert.match(t, /조회하지 않았음/);
});

test('parcelText: failure keeps the server reason, official link and the carrier phone', () => {
  const msg = `조회 결과를 가져오지 못했어요(응답 시간 초과(12초)). 공식 배송조회: ${URL_NO} · 고객센터 1588-1255`;
  const t = parcelText({ ok: false, error: 'timeout', message: msg, url: URL_NO, no: NO }, NO);
  assert.ok(t.startsWith(msg));
  assert.match(t, /짐작해서 말하지 말고/);
  // 서버 글이 없을 때: 택배사를 알면 그 고객센터, 모르면 번호를 지어내지 않고 택배사를 묻게.
  const t2 = parcelText({ ok: false, error: 'parse', carrier_code: 'cj' }, NO);
  assert.ok(t2.includes(URL_NO) && t2.includes('1588-1255'));
  const t3 = parcelText({ ok: false, error: 'parse', carrier_code: 'hanjin' }, NO);
  assert.match(t3, /한진택배 고객센터 1588-0011/);
  const t4 = parcelText({ ok: false, error: 'no_events' }, NO);
  assert.ok(!/1588/.test(t4));
  assert.match(t4, /어느 택배사인지/);
});

test('parcelText: auto failure lists the server candidates; auto success says it was found', () => {
  const t = parcelText(
    { ok: false, error: 'no_events', message: '조회 결과가 없어요.', candidates: [{ carrier_code: 'lotte', carrier: '롯데택배', phone: '1588-2121', url: 'https://example.test/lotte' }] },
    NO,
  );
  assert.match(t, /- 롯데택배 · 고객센터 1588-2121 · https:\/\/example\.test\/lotte/);
  assert.match(t, /사장님께 여쭤본/);
  const ok = parcelText({ ...okResult, carrier: '한진택배', carrier_code: 'hanjin', auto: true, url: 'https://example.test/hj' }, NO);
  assert.match(ok, /한진택배\(자동으로 찾음\) 송장/);
  assert.match(ok, /https:\/\/example\.test\/hj/);
});

test('carrierCode: codes, Korean names, and auto', () => {
  assert.equal(carrierCode('hanjin'), 'hanjin');
  assert.equal(carrierCode('한진'), 'hanjin');
  assert.equal(carrierCode('롯데택배'), 'lotte');
  assert.equal(carrierCode('로젠'), 'logen');
  assert.equal(carrierCode('우체국'), 'epost');
  assert.equal(carrierCode('CJ'), 'cj');
  assert.equal(carrierCode(null), 'auto');
  assert.equal(carrierCode('auto'), 'auto');
  assert.equal(carrierCode('fedex'), 'auto');
});

/* ── 서버 요청 ── */

test('trackParcel calls dorothy_parcel.php with the token header and normalized number', async () => {
  stubFetch({ status: 200, body: okResult });
  const r = await trackParcel('0000-0000-0000');
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, `https://example.test/backend/api/dorothy_parcel.php?action=track&carrier=auto&no=${NO}`);
  stubFetch({ status: 200, body: okResult });
  await trackParcel(NO, '한진');
  assert.match(calls[0].url, /carrier=hanjin&/);
  assert.equal(calls[0].headers['X-Dorothy-Token'], 'test-token');
  assert.ok(!calls[0].url.includes('test-token'));
});

test('trackParcel refuses a bad number without calling the server', async () => {
  stubFetch({ status: 200, body: okResult });
  const r = await trackParcel('12-34');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'bad_number');
  assert.equal(calls.length, 0);
});

test('trackParcel passes server failures through unchanged', async () => {
  const body = { ok: false, error: 'connect', no: NO, url: URL_NO, message: `조회 결과를 가져오지 못했어요(택배사 사이트에 연결하지 못함). 공식 배송조회: ${URL_NO} · 고객센터 1588-1255` };
  stubFetch({ status: 200, body });
  assert.deepEqual(await trackParcel(NO), body);
});

test('trackParcel turns a company-server outage into the same failure shape', async () => {
  stubFetch('throw');
  const ra = await trackParcel(NO);
  assert.equal(ra.ok, false);
  assert.equal(ra.url, undefined);
  assert.ok(!/1588/.test(ra.message ?? ''), 'auto: no guessed phone');
  const r = await trackParcel(NO, 'cj');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'server');
  assert.equal(r.url, cjTrackingUrl(NO));
  assert.match(r.message ?? '', /회사 서버에 연결할 수 없어요/);
  assert.match(r.message ?? '', /1588-1255/);

  stubFetch({ status: 404, body: '<html>Not Found</html>' });
  const r2 = await trackParcel(NO, 'cj');
  assert.match(r2.message ?? '', /dorothy_parcel\.php.*배포되지 않았어요/);
});
