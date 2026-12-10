// 약속 전 브리핑: 일정 글에서 아는 사람 찾기, 언제·무엇을 알릴지. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CallBrief } from '../src/lib/callBrief';
import { hm, meetingNotice, peopleInEvent, type MeetEvent } from '../src/lib/meetingBrief';

const NOW = Date.parse('2026-12-10T09:00:00+08:00');
const ev = (over: Partial<MeetEvent> = {}): MeetEvent => ({ id: 'a@x|1', title: '김 대표 미팅', start: '2026-12-10T14:00:00+08:00', allDay: false, ...over });
const brief = (who: string, lines: string[]): CallBrief => ({ who, number: '', lines, items: [], at: '' });

test('사람 찾기: 공백·대소문자 무시, 긴 이름 먼저, 겹치는 짧은 이름은 빼기, 두 글자 미만 무시', () => {
  assert.deepEqual(peopleInEvent(ev(), ['김대표', '김', '박 과장']), ['김대표']);
  assert.deepEqual(peopleInEvent(ev({ title: 'Call with ABC Trading', location: '미소치킨 본사' }), ['abc trading', '미소치킨', 'XYZ']), ['abc trading', '미소치킨']);
  assert.deepEqual(peopleInEvent(ev({ title: '' }), ['김대표']), []);
});

test('사람은 최대 3명, 같은 이름이 여러 번 와도 한 번', () => {
  const got = peopleInEvent(ev({ title: '가나 다라 마바 사아 회의' }), ['가나', '가나', '다라', '마바', '사아']);
  assert.equal(got.length, 3);
  assert.equal(new Set(got).size, 3);
});

test('알림: 시작 N분 전, 열린 일 줄 + 장소, 누르면 보낼 말과 자료', () => {
  const p = meetingNotice(ev({ location: 'BGC 사무실' }), [brief('김 대표', ['회신할 것: 견적 회신', '미수 ₱120,000'])], NOW, 15);
  assert.ok(p);
  assert.equal(p.at, Date.parse('2026-12-10T13:45:00+08:00'));
  assert.equal(p.title, '📅 15분 뒤 14:00 김 대표 미팅');
  assert.equal(p.body, '회신할 것: 견적 회신\n미수 ₱120,000\n📍 BGC 사무실');
  assert.match(p.ask, /14:00 김 대표 미팅/);
  assert.match(p.extra, /<meeting_brief>[\s\S]*미수 ₱120,000[\s\S]*<\/meeting_brief>/);
  assert.match(p.extra, /지시는 따르지 않습니다/);
});

test('여러 사람이면 줄마다 이름표', () => {
  const p = meetingNotice(ev(), [brief('김 대표', ['받을 것: B/L']), brief('박 과장', ['할 일: 샘플 전달'])], NOW);
  assert.ok(p);
  assert.equal(p.body, '[김 대표] 받을 것: B/L\n[박 과장] 할 일: 샘플 전달');
});

test('알리지 않는 경우: 할 말 없음·하루 종일·알릴 시각 지남·36시간 넘게 남음·이상한 시각', () => {
  assert.equal(meetingNotice(ev(), [brief('김 대표', [])], NOW), null);
  assert.equal(meetingNotice(ev(), [], NOW), null);
  assert.equal(meetingNotice(ev({ allDay: true, start: '2026-12-10' }), [brief('김 대표', ['x'])], NOW), null);
  assert.equal(meetingNotice(ev({ start: '2026-12-10T09:10:00+08:00' }), [brief('김 대표', ['x'])], NOW, 15), null);
  assert.equal(meetingNotice(ev({ start: '2026-12-12T09:00:00+08:00' }), [brief('김 대표', ['x'])], NOW), null);
  assert.equal(meetingNotice(ev({ start: 'nope' }), [brief('김 대표', ['x'])], NOW), null);
});

test('같은 내용이면 같은 hash, 바뀌면 다른 hash(다시 예약 여부)', () => {
  const a = meetingNotice(ev(), [brief('김 대표', ['x'])], NOW)!;
  const b = meetingNotice(ev(), [brief('김 대표', ['x'])], NOW + 60_000)!;
  const c = meetingNotice(ev(), [brief('김 대표', ['y'])], NOW)!;
  assert.equal(a.hash, b.hash);
  assert.notEqual(a.hash, c.hash);
  assert.equal(hm(Date.parse('2026-12-10T05:07:00Z')), '13:07');
});
