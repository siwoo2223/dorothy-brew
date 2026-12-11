// 대신 전화(#252 ②): 필리핀·한국 번호, 한국 대표번호 거절, 나라별 업무시간, 나라별 첫마디. (예시 번호는 모두 가짜)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as c from '../src/lib/aiCall';

test('krNumber: Korean mobile, Seoul, area and 070 numbers to +82; specials and junk to empty', () => {
  assert.equal(c.krNumber('+82 10 0000 0000'), '+821000000000');
  assert.equal(c.krNumber('010-0000-0000'), '+821000000000');
  assert.equal(c.krNumber('02-000-0000'), '+8220000000');
  assert.equal(c.krNumber('+82 (0)2 0000 0000'), '+82200000000');
  assert.equal(c.krNumber('031-000-0000'), '+82310000000');
  assert.equal(c.krNumber('070-0000-0000'), '+827000000000');
  assert.equal(c.krNumber('1588-0000'), '');
  assert.equal(c.krNumber('+82 1588 0000'), '');
  assert.equal(c.krNumber('123'), '');
});

test('isKrSpecialNumber: 15XX/16XX/18XX 8-digit numbers', () => {
  assert.equal(c.isKrSpecialNumber('1588-0000'), true);
  assert.equal(c.isKrSpecialNumber('1644 0000'), true);
  assert.equal(c.isKrSpecialNumber('1800-0000'), true);
  assert.equal(c.isKrSpecialNumber('+82 1577 0000'), true);
  assert.equal(c.isKrSpecialNumber('1800-1-888-0000'), false); // 필리핀 무료전화 모양(길이가 다름)
  assert.equal(c.isKrSpecialNumber('010-0000-0000'), false);
});

test('callNumber: picks the country and refuses what cannot be called', () => {
  assert.deepEqual(c.callNumber('+82 2 0000 0000'), { e164: '+82200000000', country: 'KR' });
  assert.deepEqual(c.callNumber('010-0000-0000'), { e164: '+821000000000', country: 'KR' });
  assert.deepEqual(c.callNumber('02-0000-0000', 'KR'), { e164: '+82200000000', country: 'KR' });
  assert.deepEqual(c.callNumber('0917 000 0000'), { e164: '+639170000000', country: 'PH' });
  assert.deepEqual(c.callNumber('+63 2 8000 0000'), { e164: '+63280000000', country: 'PH' });
  assert.deepEqual(c.callNumber('0063 917 000 0000'), { e164: '+639170000000', country: 'PH' });
  // 국내식 02 번호는 나라를 말하지 않으면 필리핀(마닐라)으로 본다.
  assert.equal(c.callNumber('(02) 8000-0000').country, 'PH');
  assert.equal(c.callNumber('1588-0000').reason, 'kr_special');
  assert.equal(c.callNumber('+82 1588 0000').reason, 'kr_special');
  assert.equal(c.callNumber('1800-1-888-0000').e164, '');
  assert.equal(c.callNumber('+1 415 000 0000').e164, '');
  assert.deepEqual(c.callNumber('82 10 0000 0000'), { e164: '+821000000000', country: 'KR' });
  assert.equal(c.countryOfE164('+82200000000'), 'KR');
  assert.equal(c.countryOfE164('+639170000000'), 'PH');
});

test('kstBusinessHours: Mon–Fri 09–18 KST', () => {
  const at = (s: string) => Date.parse(s + '+09:00');
  assert.equal(c.kstBusinessHours(at('2026-11-30T09:00:00')), true); // 월
  assert.equal(c.kstBusinessHours(at('2026-11-30T08:59:00')), false);
  assert.equal(c.kstBusinessHours(at('2026-11-30T18:00:00')), false);
  assert.equal(c.kstBusinessHours(at('2026-12-04T17:59:00')), true); // 금
  assert.equal(c.kstBusinessHours(at('2026-12-05T11:00:00')), false); // 토
  assert.equal(c.kstBusinessHours(at('2026-12-06T11:00:00')), false); // 일
  // 마닐라 월 08:30 = 한국 월 09:30
  assert.equal(c.businessHoursFor('KR', Date.parse('2026-11-30T08:30:00+08:00')), true);
  assert.equal(c.businessHoursFor('PH', Date.parse('2026-11-30T08:30:00+08:00')), false);
});

test('callScript: first line is the disclosure in the call language', () => {
  const ph = c.callScript({ goal: 'Ask when the container is released', may_say: '', must_not: '' });
  assert.match(ph.split('\n')[0], /AI assistant .* transcribed/);
  assert.match(ph, /RA 4200/);
  const kr = c.callScript({ goal: '요금제 안내 받기', may_say: '', must_not: '', country: 'KR' });
  assert.equal(kr.split('\n')[0], `첫마디(항상): "${c.AI_CALL_DISCLOSURE_KO}"`);
  assert.match(c.AI_CALL_DISCLOSURE_KO, /AI 비서/);
  assert.match(c.AI_CALL_DISCLOSURE_KO, /받아 적/);
  assert.match(kr, /가격·결제·취소·계약 동의/);
  assert.ok(!kr.includes('RA 4200'));
});
