// 아침 브리핑 항목 나누기·알림 글·평가(briefItems)와 통화 요약 → 할 일 후보 파싱(callTodoParse). 둘 다 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { splitBrief, briefItems, notifyBody, shortLabel, applyVote, feedbackNote, splitHour, toBriefHour, briefTimeLabel, isPrebuildWindow } from '../src/lib/briefItems';
import { contactFromRecordingName, nextStepsNone, isRecentCall, parseCallTodos } from '../src/lib/callTodoParse';

const BRIEF = `## 🔑 오늘 먼저 할 일
- **서류마감 DRY35 14:00** — 오늘 오후 2시까지 서류 제출
- **강사장님 회신 대기** — 어제 견적 문의
1. **미수 90일+ 2곳**: 라온상회, 미소치킨

## 회사
- 이번 주 출항 2건
  - FROZEN17 12/2 출항

\`\`\`
- not an item
\`\`\`

날씨: 맑음`;

test('splitBrief', () => {
  const items = briefItems(BRIEF);
  assert.equal(items.length, 5);
  assert.equal(items.filter((i) => i.top).length, 3);
  assert.equal(items[3].section, '회사');
  assert.equal(items[4].indent, 1);
  assert.equal(notifyBody(items), '서류마감 DRY35 14:00 · 강사장님 회신 대기 · 미수 90일+ 2곳');
  const parts = splitBrief(BRIEF);
  assert.equal(parts[0].kind, 'text');
  assert.ok(parts.some((p) => p.kind === 'text' && p.text.includes('not an item')));
  // same id across days
  assert.equal(briefItems(BRIEF)[0].id, items[0].id);
});
test('shortLabel', () => {
  assert.equal(shortLabel({ text: '라온상회 미수 확인 — 90일 넘음' }), '라온상회 미수 확인');
  assert.equal(shortLabel({ text: '오늘 급한 건 없어요.' }), '오늘 급한 건 없어요');
  assert.ok(shortLabel({ text: 'a'.repeat(50) }).length <= 24);
});
test('no top section', () => {
  assert.equal(notifyBody(briefItems('## 날씨\n- 맑음')), '');
  assert.deepEqual(briefItems(''), []);
});
test('votes', () => {
  const it = briefItems(BRIEF)[3];
  let l = applyVote([], it, 'stop', 'x');
  assert.equal(l.length, 1);
  l = applyVote(l, it, 'up', 'y');
  assert.equal(l.length, 1);
  assert.equal(l[0].vote, 'up');
  l = applyVote(l, it, null, 'z');
  assert.equal(l.length, 0);
  assert.equal(feedbackNote([], 'brief'), '');
  const n = feedbackNote(applyVote([], it, 'stop', 'x'), 'alert');
  assert.match(n, /그만/);
  assert.match(n, /이번 주 출항 2건/);
});
test('hours', () => {
  assert.deepEqual(splitHour(7.5), { hour: 7, minute: 30 });
  assert.deepEqual(splitHour(toBriefHour(7, 20)), { hour: 7, minute: 20 });
  assert.deepEqual(splitHour(7), { hour: 7, minute: 0 });
  assert.equal(toBriefHour(7, 0), 7);
  assert.equal(briefTimeLabel(7.5), '오전 7시 30분');
  assert.equal(briefTimeLabel(12), '낮 12시');
  assert.equal(briefTimeLabel(18.25), '오후 6시 15분');
  const now = new Date(2026, 10, 29, 6, 30);
  assert.equal(isPrebuildWindow(now, 7), true);
  assert.equal(isPrebuildWindow(now, 7.5), true);
  assert.equal(isPrebuildWindow(now, 8), false);
  assert.equal(isPrebuildWindow(now, 6.5), false);
  assert.equal(isPrebuildWindow(now, 6), false);
});
test('contact', () => {
  assert.equal(contactFromRecordingName('홍길동_231105_143022.m4a'), '홍길동');
  assert.equal(contactFromRecordingName('통화 녹음 010-1234-5678_20231105_143022.m4a'), '010-1234-5678');
  assert.equal(contactFromRecordingName('Call recording John Doe_231105_143022.m4a'), 'John Doe');
  assert.equal(contactFromRecordingName('통화 녹음 강 사장님_231105_143022.m4a'), '강 사장님');
  assert.equal(contactFromRecordingName('recording.m4a'), '');
});
test('nextStepsNone', () => {
  assert.equal(nextStepsNone('요약\n\n**다음 할 일**\n- 없음'), true);
  assert.equal(nextStepsNone('요약\n3) 다음 할 일: 없음'), true);
  assert.equal(nextStepsNone('다음 할 일\n- 견적서 보내기 · 강사장 · 내일'), false);
  assert.equal(nextStepsNone('다음 할 일\n- (상대) 서류 보내 주기'), true);
  assert.equal(nextStepsNone('옛 형식 요약\n- 할 일: 견적'), false);
});
test('recent', () => {
  const now = Date.parse('2026-11-29T10:00:00+08:00');
  assert.equal(isRecentCall('2026-11-28T10:00:00+08:00', now), true);
  assert.equal(isRecentCall('2026-11-20T10:00:00+08:00', now), false);
  assert.equal(isRecentCall(undefined, now), false);
});
test('parse', () => {
  const r = parseCallTodos('여기요 [{"title":"견적서 보내기","who":"강사장","dueAt":"2026-11-30T09:00:00+08:00","shipment":"DRY35"},{"title":"","who":"x"},{"title":"BL 확인","who":"","dueAt":"내일","shipment":null}] 끝');
  assert.equal(r.length, 2);
  assert.equal(r[0].shipment, 'DRY35');
  assert.equal(r[1].dueAt, null);
  assert.deepEqual(parseCallTodos('no'), []);
  assert.deepEqual(parseCallTodos('[{bad'), []);
});
test('fence section', () => {
  const items = briefItems('## A\n```\nx\n```\n- one');
  assert.equal(items[0].section, 'A');
  const items2 = briefItems('## 🔑 오늘 먼저 할 일\n- **오늘 급한 건 없어요**');
  assert.equal(notifyBody(items2), '오늘 급한 건 없어요');
  const dup = briefItems('## S\n- a\n- a');
  assert.notEqual(dup[0].id, dup[1].id);
});
