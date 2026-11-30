// 설정의 Claude API 키: 저장 전 모양 검사, 가린 표시, Anthropic 오류의 이유 꺼내기. 순수 함수(네트워크 없음).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { apiErrorReason, apiKeyShapeProblem, cleanApiKey, maskApiKey } from '../src/lib/apiKeyShape';

const GOOD = 'sk-ant-api03-' + 'A'.repeat(80) + 'xYz9';

test('정상 키는 문제 없음, 복사할 때 섞인 공백·줄바꿈은 뺀다', () => {
  assert.equal(apiKeyShapeProblem(GOOD), null);
  assert.equal(cleanApiKey(` ${GOOD.slice(0, 20)}\n${GOOD.slice(20)} `), GOOD);
  assert.equal(apiKeyShapeProblem(` ${GOOD.slice(0, 20)}\n${GOOD.slice(20)} `), null);
});

test('잘못된 종류의 키는 저장 전에 막는다', () => {
  assert.match(apiKeyShapeProblem('') ?? '', /아직 없어요/);
  assert.match(apiKeyShapeProblem('sk-ant-oat01-' + 'b'.repeat(80)) ?? '', /구독/);
  assert.match(apiKeyShapeProblem('sk-ant-admin01-' + 'c'.repeat(80)) ?? '', /관리자/);
  assert.match(apiKeyShapeProblem('AIzaSy' + 'd'.repeat(33)) ?? '', /sk-ant-로 시작/);
  assert.match(apiKeyShapeProblem('123456789:AAE' + 'e'.repeat(32)) ?? '', /sk-ant-로 시작/);
  assert.match(apiKeyShapeProblem('sk-ant-api03-abc') ?? '', /짧아요/);
});

test('가린 키는 종류와 끝 4자리만 보인다', () => {
  assert.equal(maskApiKey(GOOD), 'sk-ant-api03-…xYz9');
  assert.equal(maskApiKey(''), '');
  assert.ok(!maskApiKey(GOOD).includes('AAAA'));
});

test('Anthropic 오류 본문에서 이유를 꺼낸다', () => {
  assert.equal(apiErrorReason({ error: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }), 'invalid x-api-key');
  assert.equal(apiErrorReason({ message: '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}' }), 'invalid x-api-key');
  assert.equal(apiErrorReason(new Error('boom')), '');
  assert.equal(apiErrorReason(null), '');
});
