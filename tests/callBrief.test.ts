// 전화 전 브리핑·통화 뒤 빠진 것(callBrief)과 혼자 하는 일 목록(autonomy): 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { autonomyRows } from '../src/lib/autonomy';
import { briefForCall, buildCallBrief, keywordsOf, missedInSummary, missedNote } from '../src/lib/callBrief';
import type { Followup, Task } from '../src/lib/types';

const NOW = Date.parse('2026-11-30T10:00:00+08:00');
const f = (over: Partial<Followup>): Followup => ({ id: Math.random().toString(36), who: '김사장', what: '', done: false, createdAt: '2026-11-28T00:00:00Z', ...over });

test('buildCallBrief collects owe / awaiting / receivables / last call / messages, ₱ and ₩ separate', () => {
  const b = buildCallBrief({
    who: '김사장',
    number: '0917 123 4567',
    followups: [
      f({ what: '견적 회신' }),
      f({ what: '패킹리스트', direction: 'awaiting', dueAt: '2026-11-28T09:00:00+08:00' }),
      f({ who: '이대리', what: '인보이스' }),
      f({ what: '끝난 일', done: true }),
    ],
    tasks: [{ id: 't', title: '김사장 DRY35 서류 챙기기', done: false, createdAt: '' } as Task],
    summaries: [{ name: '김사장_261120_101010.m4a', summary: '## 요약\n- 금요일 출항 약속\n다음 할 일: 없음', at: '2026-11-20T10:10:10+08:00' }],
    messages: [{ time: NOW - 1000, conversation: '김사장', sender: '김사장', text: '내일 통화 가능?' }],
    customers: [{ name: '김사장', byCurrency: [{ currency: 'PHP', aging: { total: 45000 } }, { currency: 'KRW', aging: { total: 300000 } }] }],
    now: NOW,
  });
  assert.equal(b.lines[0], '회신할 것: 견적 회신');
  assert.match(b.lines[1], /^받을 것: 패킹리스트\(기한 지남/);
  assert.equal(b.lines[2], '할 일: 김사장 DRY35 서류 챙기기');
  assert.equal(b.lines[3], '미수 ₱45,000 · ₩300,000');
  assert.equal(b.lines[4], '지난 통화 11/20: 금요일 출항 약속');
  assert.equal(b.lines[5], '최근 메시지: "내일 통화 가능?"');
  assert.equal(b.items.length, 3);
});

test('empty brief when nothing is open (dialer opens as before)', () => {
  const b = buildCallBrief({ who: '박부장', number: '09170000000', followups: [f({ what: '견적' })], tasks: [], summaries: [], messages: [], customers: [], now: NOW });
  assert.deepEqual(b.lines, []);
});

test('missedInSummary and the note', () => {
  const items = [
    { label: '패킹리스트', keywords: keywordsOf('패킹리스트', '김사장') },
    { label: '견적 회신', keywords: keywordsOf('견적 회신', '김사장') },
  ];
  assert.deepEqual(items[1].keywords, ['견적']);
  assert.deepEqual(missedInSummary(items, '견적은 금요일까지 보내기로 함'), ['패킹리스트']);
  assert.deepEqual(missedInSummary(items, ''), []);
  assert.match(missedNote('김사장', ['패킹리스트'])!.body, /요약에 패킹리스트 얘기가 안 보여요/);
  assert.equal(missedNote('김사장', []), null);
});

test('briefForCall matches the person within 6 hours after the brief', () => {
  const brief = { who: '김사장', number: '09171234567', lines: ['x'], items: [], at: '2026-11-30T10:00:00+08:00' };
  assert.equal(briefForCall([brief], '김사장_261130_103000.m4a', '2026-11-30T10:30:00+08:00'), brief);
  assert.equal(briefForCall([brief], '김사장_261130_183000.m4a', '2026-11-30T18:30:00+08:00'), null);
  assert.equal(briefForCall([brief], '이대리_261130_103000.m4a', '2026-11-30T10:30:00+08:00'), null);
});

test('autonomyRows: switches and the no-key note', () => {
  const rows = autonomyRows({ proactive: true, todoRooms: 0, selfProfile: true, styleLearn: false, briefingHour: 7, drive: false, recordings: false, recordingSummaries: false, apiKey: false });
  const by = Object.fromEntries(rows.map((r) => [r.label, r]));
  assert.equal(by['먼저 알려주기'].on, false);
  assert.match(by['먼저 알려주기'].detail, /키가 없어/);
  assert.equal(by['아침 브리핑'].on, true);
  assert.equal(by['말투 학습'].on, false);
  assert.equal(by['드라이브 백업'].on, false);
});
