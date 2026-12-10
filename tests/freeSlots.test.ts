// 약속 잡기 대행: 일정 문의 알아채기, 캘린더 빈 시간 고르기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asksForTime, freeSlots, slotLabel, slotsText } from '../src/lib/freeSlots';

const at = (s: string) => Date.parse(`${s}+08:00`);
// 2026-12-10은 목요일.
const NOW = at('2026-12-10T08:00:00');

test('일정 문의 알아채기: 한국어·영어·타갈로그, 아닌 말은 아님', () => {
  for (const s of ['대표님 언제 시간 괜찮으세요?', '다음 주에 미팅 가능하실까요', '이번 주 통화 가능한 시간 알려주세요', '찾아뵙고 싶습니다', 'When are you free next week?', 'What time works for you?', 'Are you available for a call tomorrow?', 'Kailan po kayo available?'])
    assert.equal(asksForTime(s), true, s);
  for (const s of ['B/L 보내드렸습니다', '시간이 너무 오래 걸리네요', 'Thanks, received.', '입금 완료했어요', ''])
    assert.equal(asksForTime(s), false, s);
});

test('빈 시간: 하루에 하나씩 3일, 10시 먼저, 지금부터 2시간 안은 빼기', () => {
  const s = freeSlots([], NOW);
  assert.deepEqual(s.map((x) => x.label), ['12/10(목) 10:00~11:00', '12/11(금) 10:00~11:00', '12/12(토) 10:00~11:00']);
  const late = freeSlots([], at('2026-12-10T13:30:00'));
  assert.equal(late[0].label, '12/10(목) 16:00~17:00'); // 14시는 2시간 안이라 빠지고 16시
});

test('일정과 겹치거나 앞뒤 30분 안이면 다음 선호 시간, 일요일은 건너뜀', () => {
  const events = [
    { start: '2026-12-10T09:45:00+08:00', end: '2026-12-10T10:30:00+08:00' }, // 10시 막힘
    { start: '2026-12-10T14:30:00+08:00', end: '2026-12-10T15:00:00+08:00' }, // 14시 막힘(끝나고 30분 여유 필요해도 겹침)
    { start: '2026-12-11T00:00:00+08:00', allDay: true }, // 하루 종일 일정은 막지 않음
  ];
  const s = freeSlots(events, NOW, { max: 2 });
  assert.deepEqual(s.map((x) => x.label), ['12/10(목) 16:00~17:00', '12/11(금) 10:00~11:00']);
  const sat = freeSlots([], at('2026-12-12T17:30:00'), { max: 1 });
  assert.equal(sat[0].label, '12/14(월) 10:00~11:00');
});

test('점심 12~13시·18시 넘김은 제안하지 않음, 꽉 찼으면 빈 배열', () => {
  const allDayBusy = [{ start: '2026-12-10T00:00:00+08:00', end: '2026-12-20T00:00:00+08:00' }];
  assert.deepEqual(freeSlots(allDayBusy, NOW), []);
  for (const x of freeSlots([], NOW, { durationMin: 90, days: 14, max: 10 })) {
    const h = new Date(x.start + 8 * 3600_000).getUTCHours();
    assert.ok(h !== 12 && h !== 11, `점심 겹침: ${x.label}`);
    assert.ok(new Date(x.end + 8 * 3600_000).getUTCHours() <= 18);
  }
  assert.match(slotsText([]), /없어요/);
  assert.equal(slotsText([{ start: 0, end: 0, label: 'A' }]), '1. A');
  assert.equal(slotLabel(at('2026-12-13T09:00:00'), at('2026-12-13T09:30:00')), '12/13(일) 09:00~09:30');
});

test('초안 프롬프트: 빈 시간이 있을 때만 블록·규칙이 붙음', async () => {
  const w = await import('../src/lib/waiting');
  const base = { rooms: [], nudges: [], style: '', now: NOW };
  const off = w.buildDraftPrompt(base);
  assert.doesNotMatch(off.user + off.system, /사장님_빈_시간/);
  const on = w.buildDraftPrompt({ ...base, slots: '1. 12/11(금) 10:00~11:00' });
  assert.match(on.user, /<사장님_빈_시간>\n1\. 12\/11\(금\) 10:00~11:00\n<\/사장님_빈_시간>/);
  assert.match(on.system, /지어내지 않음/);
});
