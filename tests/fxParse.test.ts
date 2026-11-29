import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fxRatesInText } from '../src/lib/fxParse';

const CASES: [string, number[]][] = [
  ['환율 24.85', [24.85]],
  ['오늘 24.85에 팝니다', [24.85]],
  ['24.7 매입 25.1 매도', [24.7, 25.1]],
  ['₱1=24.85', [24.85]],
  ['1페소 24.8원', [24.8]],
  ['페소 25 삽니다', [25]],
  ['12월 25일 환율 24.5', [24.5]],
  ['환율 25 오늘은 24.9', [25]],
  ['11/25 환율 24.6', [24.6]],
  ['환율 24.6/24.9', [24.6]],
  ['레이트 24.95 / 25.05', [24.95]],
  // Not rates: dates, amounts, times, counts, out of range, no rate word.
  ['25일 사요', []],
  ['2500만 사요', []],
  ['2500만원 환전 가능', []],
  ['24시간 환전', []],
  ['환전 20박스', []],
  ['환율 11/25 공지', []],
  ['2026.11.25 환율공지', []],
  ['25,000 페소 환전', []],
  ['회사 25명', []],
  ['사진 24장 팔로우', []],
  ['24:30 환전', []],
  ['환율 35', []],
  ['오늘 24.85', []],
  ['', []],
];

test('fxRatesInText: only ₱→₩ rates next to a rate word', () => {
  for (const [text, want] of CASES) {
    assert.deepEqual([...fxRatesInText(text)].sort(), [...want].sort(), JSON.stringify(text));
  }
});
