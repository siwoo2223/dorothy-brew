// XRP 원장 읽기 전용 조회(src/lib/xrpl.ts). 주소·해시·금액은 모두 지어낸 자리표시자(형식만 맞음) — 실제 지갑이 아니다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  accountTxText,
  amountText,
  currencyLabel,
  dropsToXrp,
  fetchAccountTx,
  fetchTx,
  isTxHash,
  isXrpAddress,
  manilaStamp,
  parseAmount,
  parseSince,
  parseTx,
  rippleTimeToDate,
  setSavedXrpAddress,
  savedXrpAddress,
  txText,
  type Fetcher,
} from '../src/lib/xrpl';

const ME = 'rTestAccount2222222222222222222';
const OTHER = 'rTestSender11111111111111111111';
const SHOP = 'rTestShop333333333333333333333';
const ISSUER = 'rTestIssuer44444444444444444444';
const H1 = 'A'.repeat(64);
const H2 = 'B'.repeat(64);
const H3 = 'C'.repeat(64);
const H4 = 'D'.repeat(64);

/** 마닐라 날짜·시각 → 리플 시각(초). */
const ripple = (iso: string) => Date.parse(iso) / 1000 - 946684800;

function payment(o: { hash: string; from: string; to: string; amount: unknown; delivered?: unknown; result?: string; date: string; tag?: number; flags?: number; v2?: boolean }) {
  const tx = {
    TransactionType: 'Payment',
    Account: o.from,
    Destination: o.to,
    Amount: o.amount,
    Fee: '12',
    Flags: o.flags ?? 0,
    date: ripple(o.date),
    ...(o.tag !== undefined ? { DestinationTag: o.tag } : {}),
    ...(o.v2 ? {} : { hash: o.hash }),
  };
  const meta = { TransactionResult: o.result ?? 'tesSUCCESS', ...(o.delivered !== undefined ? { delivered_amount: o.delivered } : {}) };
  return o.v2 ? { tx_json: tx, meta, hash: o.hash, validated: true, ledger_index: 90000001 } : { tx, meta, validated: true };
}

test('address and hash validation', () => {
  assert.equal(isXrpAddress(ME), true);
  assert.equal(isXrpAddress('rShort'), false);
  assert.equal(isXrpAddress('xTestAccount2222222222222222222'), false);
  assert.equal(isXrpAddress('rTestAccount0000000000000000000'), false, '0 is not base58');
  assert.equal(isXrpAddress('rTestOwner22222222222222222222'), false, 'O is not base58');
  assert.equal(isXrpAddress('rTestAccount2222222222222222222222222'), false, 'too long');
  assert.equal(isXrpAddress(null), false);
  assert.equal(isTxHash(H1), true);
  assert.equal(isTxHash(H1.toLowerCase()), true);
  assert.equal(isTxHash(H1.slice(1)), false);
  assert.equal(isTxHash('G'.repeat(64)), false);
});

test('ripple epoch → JS date, shown in Manila time', () => {
  assert.equal(rippleTimeToDate(0).toISOString(), '2000-01-01T00:00:00.000Z');
  const d = rippleTimeToDate(ripple('2026-12-05T06:03:00Z'));
  assert.equal(d.toISOString(), '2026-12-05T06:03:00.000Z');
  assert.equal(manilaStamp(d), '2026-12-05 14:03');
  assert.equal(manilaStamp(new Date('2026-12-04T17:30:00Z')), '2026-12-05 01:30');
});

test('drops → XRP without float error; amount shapes', () => {
  assert.equal(dropsToXrp('1234567'), '1.234567');
  assert.equal(dropsToXrp('25000000'), '25');
  assert.equal(dropsToXrp('1'), '0.000001');
  assert.equal(dropsToXrp('100000000000000001'), '100000000000.000001');
  assert.equal(dropsToXrp('0'), '0');
  assert.deepEqual(parseAmount('25000000'), { currency: 'XRP', value: '25' });
  assert.deepEqual(parseAmount({ value: '100.5', currency: 'USD', issuer: ISSUER }), { currency: 'USD', value: '100.5', issuer: ISSUER });
  assert.equal(parseAmount(undefined), null);
  assert.equal(parseAmount('unavailable'), null);
  assert.equal(amountText({ currency: 'USD', value: '100.5', issuer: ISSUER }), `100.5 USD (발행 ${ISSUER})`);
  // 40자리 16진 통화 코드는 읽을 수 있으면 풀어 쓴다.
  assert.equal(currencyLabel('5445535400000000000000000000000000000000'), 'TEST');
  assert.equal(currencyLabel('0158415500000000C1F76FF6ECB0BAC600000000'), '0158415500000000C1F76FF6ECB0BAC600000000');
});

test('parseTx: direction, counterparty, tag, v1 and v2 shapes', () => {
  const inV1 = parseTx(payment({ hash: H1, from: OTHER, to: ME, amount: '25000000', delivered: '25000000', date: '2026-12-05T06:03:00Z', tag: 12345 }), ME)!;
  assert.equal(inV1.direction, 'in');
  assert.equal(inV1.counterparty, OTHER);
  assert.equal(inV1.destinationTag, 12345);
  assert.equal(inV1.hash, H1);
  assert.equal(inV1.result, 'tesSUCCESS');
  assert.equal(inV1.validated, true);
  assert.equal(inV1.fee, '0.000012');
  const outV2 = parseTx(payment({ hash: H2, from: ME, to: SHOP, amount: '1000000', delivered: '1000000', date: '2026-12-03T00:00:00Z', v2: true }), ME)!;
  assert.equal(outV2.direction, 'out');
  assert.equal(outV2.counterparty, SHOP);
  assert.equal(outV2.hash, H2);
  assert.equal(outV2.ledger, 90000001);
  assert.equal(parseTx({ nothing: true }, ME), null);
});

test('parseTx: partial payment uses delivered_amount, not Amount', () => {
  const t = parseTx(payment({ hash: H3, from: OTHER, to: ME, amount: '500000000', delivered: '1500000', flags: 0x00020000, date: '2026-12-05T00:00:00Z' }), ME)!;
  assert.deepEqual(t.amount, { currency: 'XRP', value: '1.5' });
  assert.equal(t.delivered, true);
  assert.equal(t.partial, true);
  const line = txText(t, 'test.server');
  assert.match(line, /1\.5 XRP \(실제 전달 금액\)/);
  assert.match(line, /부분 지급/);
  assert.doesNotMatch(line, /500 XRP/);
});

test('parseTx: failed payment shows requested amount as not delivered', () => {
  const t = parseTx(payment({ hash: H4, from: OTHER, to: ME, amount: '3000000', result: 'tecPATH_DRY', date: '2026-12-05T00:00:00Z' }), ME)!;
  assert.equal(t.delivered, false);
  const s = txText(t, 'test.server');
  assert.match(s, /요청 금액 — 전달 안 됨/);
  assert.match(s, /실패\(tecPATH_DRY\)/);
});

test('issued currency stays separate (code + issuer), never converted', () => {
  const iou = { value: '40', currency: 'USD', issuer: ISSUER };
  const t = parseTx(payment({ hash: H1, from: OTHER, to: ME, amount: iou, delivered: iou, date: '2026-12-05T00:00:00Z' }), ME)!;
  assert.deepEqual(t.amount, { currency: 'USD', value: '40', issuer: ISSUER });
  assert.match(txText(t, 's'), new RegExp(`40 USD \\(발행 ${ISSUER}\\)`));
});

test('parseSince: Manila midnight, year inferred', () => {
  const now = new Date('2026-12-07T03:00:00Z');
  assert.equal(parseSince('2026-12-04', now)!.toISOString(), '2026-12-03T16:00:00.000Z');
  assert.equal(parseSince('12/4', now)!.toISOString(), '2026-12-03T16:00:00.000Z');
  assert.equal(parseSince('12월 4일 이후', now)!.toISOString(), '2026-12-03T16:00:00.000Z');
  assert.equal(parseSince('12/25', now)!.toISOString(), '2025-12-24T16:00:00.000Z', 'future date → last year');
  assert.equal(parseSince('어제', now), null);
  assert.equal(parseSince('13/40', now), null);
  assert.equal(parseSince('', now), null);
});

/** account_tx 서버 흉내: 페이지마다 marker. 호출 기록을 남긴다. */
function fakeServer(pages: unknown[][], opts: { failFirst?: boolean; error?: string } = {}) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, body });
    if (opts.failFirst && url.includes('first')) return { ok: false, status: 503, json: async () => ({}) };
    if (opts.error) return { ok: true, status: 200, json: async () => ({ result: { status: 'error', error: opts.error } }) };
    const params = (body.params as Record<string, unknown>[])[0];
    if (body.method === 'tx') {
      return { ok: true, status: 200, json: async () => ({ result: { ...(pages[0][0] as { tx: object }).tx, meta: (pages[0][0] as { meta: object }).meta, validated: true } }) };
    }
    const i = params.marker ? Number(params.marker) : 0;
    const result = { account: params.account, transactions: pages[i] ?? [], ...(i + 1 < pages.length ? { marker: String(i + 1) } : {}) };
    return { ok: true, status: 200, json: async () => ({ result }) };
  };
  return { calls, fetcher };
}

const PAGE1 = [
  payment({ hash: H1, from: SHOP, to: ME, amount: '25000000', delivered: '25000000', date: '2026-12-06T02:00:00Z', tag: 777 }),
  payment({ hash: H2, from: ME, to: OTHER, amount: '9000000', delivered: '9000000', date: '2026-12-05T02:00:00Z' }),
];
const PAGE2 = [
  payment({ hash: H3, from: ME, to: SHOP, amount: '25000000', delivered: '25000000', date: '2026-12-04T02:00:00Z' }),
  payment({ hash: H4, from: OTHER, to: ME, amount: '1000000', delivered: '1000000', date: '2026-12-01T02:00:00Z' }),
];

test('fetchAccountTx: paginates with marker until older than since, filters by date', async () => {
  const { calls, fetcher } = fakeServer([PAGE1, PAGE2]);
  const since = parseSince('2026-12-04', new Date('2026-12-07T00:00:00Z'));
  const r = await fetchAccountTx(ME, { since, limit: 20 }, fetcher, ['https://first.test/']);
  assert.deepEqual(r.txs.map((t) => t.hash), [H1, H2, H3]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.method, 'account_tx');
  const p0 = (calls[0].body.params as Record<string, unknown>[])[0];
  assert.equal(p0.account, ME);
  assert.equal(p0.forward, false);
  assert.equal((calls[1].body.params as Record<string, unknown>[])[0].marker, '1');
  assert.equal(r.more, false);
  const text = accountTxText(ME, r, { since });
  assert.match(text, /2026-12-04 이후/);
  assert.match(text, /2026-12-06 10:00 \(마닐라\) · 입금 · 보낸 주소 rTestShop/);
  assert.match(text, /데스티네이션 태그 777/);
  // 출금했던 곳에서 들어온 입금은 반송·환불 가능 표시(가져온 목록 안에서만).
  assert.match(text, /입금 · 보낸 주소 rTestShop.*이 주소로 보낸 적 있음/);
  assert.match(text, new RegExp(`TX ${H1}`));
});

test('fetchAccountTx: direction filter and empty result says so', async () => {
  const { fetcher } = fakeServer([PAGE1, PAGE2]);
  const r = await fetchAccountTx(ME, { direction: 'in', limit: 10 }, fetcher, ['https://first.test/']);
  assert.deepEqual(r.txs.map((t) => t.hash), [H1, H4]);
  const since = parseSince('2026-12-06', new Date('2026-12-07T00:00:00Z'));
  const empty = await fetchAccountTx(ME, { direction: 'out', since }, fakeServer([PAGE1, PAGE2]).fetcher, ['https://first.test/']);
  assert.equal(empty.txs.length, 0);
  assert.match(accountTxText(ME, empty, { since, direction: 'out' }), /조건에 맞는 거래 없음/);
});

test('fetchAccountTx: falls back to the next server; ledger "not found" is not retried', async () => {
  const { calls, fetcher } = fakeServer([PAGE1], { failFirst: true });
  const r = await fetchAccountTx(ME, { limit: 5 }, fetcher, ['https://first.test/', 'https://second.test/']);
  assert.equal(r.server, 'second.test');
  assert.equal(r.txs.length, 2);
  assert.equal(calls.length, 2);
  const nf = fakeServer([], { error: 'actNotFound' });
  await assert.rejects(fetchAccountTx(ME, {}, nf.fetcher, ['https://a.test/', 'https://b.test/']), /원장에 없어요/);
  assert.equal(nf.calls.length, 1);
  await assert.rejects(fetchAccountTx('not-an-address', {}, nf.fetcher), /XRP 주소 형식/);
  const down: Fetcher = async () => {
    throw new Error('network down');
  };
  await assert.rejects(fetchAccountTx(ME, {}, down, ['https://a.test/']), /연결하지 못했어요/);
});

test('fetchTx: one hash, status text', async () => {
  const { calls, fetcher } = fakeServer([[PAGE1[0]]]);
  const r = await fetchTx(H1.toLowerCase(), fetcher, ['https://first.test/']);
  assert.equal(calls[0].body.method, 'tx');
  assert.equal((calls[0].body.params as Record<string, unknown>[])[0].transaction, H1);
  assert.equal(r.tx.hash, H1);
  assert.match(txText(r.tx, r.server), /상태: 확정·성공/);
  await assert.rejects(fetchTx('1234', fetcher), /거래 해시 형식/);
});

test('saved default address round-trip', async () => {
  const m = new Map<string, string>();
  const store = {
    getItem: async (k: string) => m.get(k) ?? null,
    setItem: async (k: string, v: string) => void m.set(k, v),
    removeItem: async (k: string) => void m.delete(k),
  };
  assert.equal(await savedXrpAddress(store), null);
  assert.match(await setSavedXrpAddress('bad', store), /저장하지 않았어요/);
  assert.match(await setSavedXrpAddress(` ${ME} `, store), /저장했어요/);
  assert.equal(await savedXrpAddress(store), ME);
  assert.match(await setSavedXrpAddress(null, store), /지웠어요/);
  assert.equal(await savedXrpAddress(store), null);
});
