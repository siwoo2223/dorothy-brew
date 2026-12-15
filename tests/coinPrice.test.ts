import assert from 'node:assert/strict';
import { test } from 'node:test';

import { coinPriceText, parseKlines, stochastic, type Candle } from '../src/lib/coinPrice';

const candle = (close: number, high = close + 1, low = close - 1): Candle => ({ open: close, high, low, close, volume: 1, closeTime: 0 });
const NOW = Date.parse('2026-12-15T06:00:00Z');
const kline = (close: number, closeTime: number) => [0, `${close}`, `${close + 1}`, `${close - 1}`, `${close}`, '10', closeTime];
const ticker = { lastPrice: '44123', priceChangePercent: '-7.14', highPrice: '47598', lowPrice: '44106' };
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

test('스토캐스틱: 손으로 센 값과 같고, 봉이 모자라면 null', () => {
  // 3봉 구간 고저 0~10, 종가 5 → 50. K·D 평균 1이면 그대로.
  assert.deepEqual(stochastic([candle(2, 4, 0), candle(9, 10, 8), candle(5, 6, 4)], 3, 1, 1), { k: 50, d: 50 });
  // 원값 50·100 → K(2) = 75
  assert.equal(stochastic([candle(0, 10, 0), candle(5, 10, 0), candle(10, 10, 0)], 1 + 1, 2, 1)?.k, 75);
  assert.equal(stochastic([candle(1)], 5, 3, 3), null);
  assert.equal(stochastic([candle(5, 5, 5), candle(5, 5, 5)], 2, 1, 1)?.k, 50); // 안 움직이면 나눗셈 0 대신 중간
});

test('마감 안 된 봉은 지표에 넣지 않는다', async () => {
  const closed = Array.from({ length: 59 }, (_, i) => kline(100 + (i % 5), NOW - (59 - i) * 1000));
  const get = (last: number) => coinPriceText('BTC', NOW, async (u) => ok(u.includes('24hr') ? ticker : [...closed, kline(last, NOW + 1)]));
  assert.equal(await get(1), await get(99999));
  assert.match(await get(1), /BTC\/USDT \$44,123 \(24시간 -7\.14%/);
});

test('첫 주소가 막히면 다음 주소로, 다 막히면 오류(값을 지어내지 않음)', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => kline(100 + i, NOW - (60 - i) * 1000));
  let n = 0;
  const t = await coinPriceText('BTC', NOW, async (u) => {
    if (u.startsWith('https://data-api')) throw new Error('막힘');
    n++;
    return ok(u.includes('24hr') ? ticker : rows);
  });
  assert.equal(n, 5);
  assert.match(t, /일봉\(마감봉\)/);
  await assert.rejects(coinPriceText('BTC', NOW, async () => ({ ok: false, status: 451, json: async () => ({}) })), /451/);
  assert.throws(() => parseKlines({ code: -1 }));
});
