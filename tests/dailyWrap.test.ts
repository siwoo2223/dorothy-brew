// 하루 결산: 오늘 기록만 세기, 섹션, 알림 문구. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ActivityEntry } from '../src/lib/activityLog';
import { dailyWrap, type WrapInput } from '../src/lib/dailyWrap';
import type { TrustEntry } from '../src/lib/trust';

const NOW = Date.parse('2026-12-12T20:30:00+08:00'); // 토요일 저녁
const at = (s: string) => `${s}+08:00`;
const A = (id: string, kind: ActivityEntry['kind'], what: string, when: string, to?: string): ActivityEntry => ({ id, kind, what, at: at(when), ...(to ? { to } : {}) });
const T = (key: string, outcome: TrustEntry['outcome'], when: string, extra: Partial<TrustEntry> = {}): TrustEntry => ({ key, cat: 'reply', outcome, at: Date.parse(at(when)), ...extra });
const base: WrapInput = { now: NOW, activity: [], trust: [], tasks: [], followups: [], candidates: 0, memoryQueue: 0, pendingDrafts: 0, missedCalls: null };

test('기록이 하나도 없으면 empty', () => {
  assert.equal(dailyWrap(base).empty, true);
});

test('오늘 것만 세고(어제·마닐라 날짜 기준), 네 섹션을 채움', () => {
  const w = dailyWrap({
    ...base,
    activity: [
      A('1', 'sent', 'B/L 보냈어요', '2026-12-12T10:00:00', '미소치킨'),
      A('2', 'sent', '어제 것', '2026-12-11T23:00:00', 'x'),
      A('3', 'task', '할 일 추가', '2026-12-12T11:00:00'),
      A('4', 'bg', '확인', '2026-12-12T12:00:00'),
    ],
    trust: [
      T('a', 'asis', '2026-12-12T10:00:00'),
      T('b', 'edited', '2026-12-12T11:00:00', { before: '내일 보내드릴게요', after: '금요일까지 보내드리겠습니다' }),
      T('c', 'asis', '2026-12-12T12:00:00'),
      T('d', 'expired', '2026-12-12T13:00:00'),
      T('e', 'dropped', '2026-12-10T13:00:00'),
    ],
    tasks: [
      { title: '견적 보내기', dueAt: at('2026-12-12T18:00:00') },
      { title: '내일 일', dueAt: at('2026-12-13T10:00:00') },
      { title: '끝난 일', dueAt: at('2026-12-12T09:00:00'), done: true },
    ],
    followups: [
      { who: '한빛상사', what: '답장: 사장님 확인 필요: 할인 요청', direction: 'owe' },
      { who: '바다물산', what: '서류 받기', direction: 'awaiting', dueAt: at('2026-12-12T12:00:00') },
    ],
    pendingDrafts: 2,
    memoryQueue: 1,
    missedCalls: 3,
  });
  assert.equal(w.empty, false);
  assert.match(w.text, /^🌙 오늘 결산 \(12\/12 토\)/);
  assert.match(w.text, /보냄 1건: 미소치킨 — B\/L 보냈어요/);
  assert.doesNotMatch(w.text, /어제 것/);
  assert.match(w.text, /정리 1건/);
  assert.match(w.text, /초안 4건 중 그대로 2 · 고침 1 · 안 보냄 0 \(그대로 50%\)/);
  assert.match(w.text, /"내일 보내드릴게요" → "금요일까지 보내드리겠습니다"/);
  assert.match(w.text, /오늘까지 할 일 1: 견적 보내기/);
  assert.match(w.text, /회신할 곳 1: 한빛상사/);
  assert.match(w.text, /기한 지난 받을 것 1: 바다물산/);
  assert.match(w.text, /결재 기다리는 초안 2건/);
  assert.match(w.text, /오늘 부재중 3건/);
  assert.match(w.text, /규칙에 걸려 초안을 안 쓴 곳 1: 한빛상사/);
  assert.match(w.text, /묵힌 초안 1건/);
  assert.match(w.text, /확인할 기억 1건/);
  assert.equal(w.body, '보냄 1 · 초안 그대로 2/4 · 남은 것 5가지 · 확인할 것 3가지');
});

test('남은 것이 없으면 칭찬 한 줄, 링크 문장 없음', () => {
  const w = dailyWrap({ ...base, activity: [A('1', 'sent', 'ok', '2026-12-12T10:00:00')] });
  assert.match(w.text, /남은 것\*\*\n- 없어요/);
  assert.doesNotMatch(w.text, /결재함\]/);
  assert.equal(w.body, '보냄 1 · 남은 것 없음');
});
