// 2026-12-13 #263 예약 자동 전달 400 "unexpected end of hex escape": 반쪽 이모지 정리.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cleanDeep, cleanText, safeSlice } from '../src/lib/jsonSafe';

const half = '😀'.slice(0, 1); // 짝 없는 앞쪽 서로게이트

describe('cleanText', () => {
  it('keeps whole emoji and Korean, drops half emoji and control chars', () => {
    assert.equal(cleanText(`예약 😀 ok${half}\u0001\tend\n`), '예약 😀 ok\tend\n');
    assert.equal(cleanText('😀'.slice(1)), '');
    assert.equal(cleanText(undefined), '');
  });
  it('makes JSON.stringify output free of lone surrogate escapes', () => {
    const json = JSON.stringify({ text: cleanText(`a${half}b`) });
    assert.doesNotMatch(json, /\\ud[89ab]/i);
  });
});

describe('cleanDeep', () => {
  it('cleans every string in a request body', () => {
    const body = { model: 'm', max_tokens: 5, system: [{ type: 'text', text: `s${half}` }], messages: [{ role: 'user', content: `u${half}😀` }] };
    const out = cleanDeep(body);
    assert.equal(out.system[0].text, 's');
    assert.equal(out.messages[0].content, 'u😀');
    assert.equal(out.max_tokens, 5);
    assert.equal(body.messages[0].content, `u${half}😀`); // 원본은 그대로
  });
  it('returns the same object when nothing changes', () => {
    const body = { a: ['x', { b: 'y' }], n: 1, f: null };
    assert.equal(cleanDeep(body), body);
  });
});

describe('safeSlice', () => {
  it('never splits an emoji at the cut', () => {
    const s = 'ab😀cd';
    assert.equal(safeSlice(s, 3), 'ab'); // 앞 3자면 이모지 반쪽 → 뺌
    assert.equal(safeSlice(s, 4), 'ab😀');
    assert.equal(safeSlice(s, -3), 'cd'); // 뒤 3자면 이모지 반쪽 → 뺌
    assert.equal(safeSlice(s, -4), '😀cd');
    assert.equal(safeSlice('짧음', 10), '짧음');
  });
});
