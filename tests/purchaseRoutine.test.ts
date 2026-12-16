// 코드가 만드는 정기 파일(구매 목록): AI 팀원을 부르지 않고, 팀 방에 글+파일 링크를 올리고, 실패하면 옛 파일을 건드리지 않고 다시 해 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ReportDocInput } from '../src/lib/reportFile';
import { dueRoutines, routineById, routineTurnText, whenLabel } from '../src/lib/teamRoutine';
import { runTeamRoutines } from '../src/lib/teamRoutineTask';

const at = (s: string) => Date.parse(`${s}+08:00`);
const DOC: ReportDocInput = { id: 'daily-purchase-list', kind: 'report', title: '구매팀 구매 목록', format: 'pdf', content: '본문', headers: ['a'], rows: [['1']] };

function deps(buildFile: () => Promise<{ doc: ReportDocInput; text: string }>) {
  const posts: { room?: string; text: string }[] = [];
  const saved: ReportDocInput[] = [];
  return {
    posts,
    saved,
    d: {
      run: async () => assert.fail('AI 팀원을 부르면 안 됨'),
      post: (text: string, room?: string) => void posts.push({ room, text }),
      saveDoc: (doc: ReportDocInput) => (saved.push(doc), doc.id ?? 'new'),
      buildFile,
    },
  };
}

test('매일 8시, 켠 것만, 하루 한 번', () => {
  const r = routineById('purchasing-daily')!;
  assert.equal(whenLabel(r.when), '매일 8시');
  assert.equal(r.team, 'purchasing');
  assert.deepEqual(dueRoutines(at('2026-12-17T09:00:00'), {}, {}), []);
  const on = { 'purchasing-daily': true };
  assert.equal(dueRoutines(at('2026-12-17T07:59:00'), on, {}).length, 0);
  assert.equal(dueRoutines(at('2026-12-17T08:00:00'), on, {}).length, 1);
  assert.equal(dueRoutines(at('2026-12-20T08:00:00'), on, {}).length, 1); // 일요일도
  assert.equal(dueRoutines(at('2026-12-17T20:00:00'), on, { 'purchasing-daily': at('2026-12-17T08:05:00') }).length, 0);
});

test('성공: 구매팀 방과 도로시 대화에 파일 링크', async () => {
  const x = deps(async () => ({ doc: DOC, text: '매입 4줄 · 마지막 구매 12/15(화)' }));
  assert.equal(await runTeamRoutines(x.d, { now: at('2026-12-17T08:10:00'), only: 'purchasing-daily' }), 1);
  assert.deepEqual(x.saved, [DOC]);
  assert.deepEqual(x.posts.map((p) => p.room), ['purchasing', undefined]);
  for (const p of x.posts) {
    assert.match(p.text, /매입 4줄/);
    assert.match(p.text, /documents\?code=daily-purchase-list/);
    assert.match(p.text, /엑셀/);
  }
});

test('실패: 파일을 저장하지 않고(옛 파일 유지) 못 했다고 알림', async () => {
  const x = deps(async () => {
    throw new Error('회사 서버에 연결할 수 없어요');
  });
  await runTeamRoutines(x.d, { now: at('2026-12-17T08:10:00'), only: 'purchasing-daily' });
  assert.equal(x.saved.length, 0);
  assert.match(x.posts[0].text, /이번엔 못 했어요: 회사 서버에 연결할 수 없어요\. 앱을 다시 열면 또 해 봐요/);
  assert.match(routineTurnText(routineById('purchasing-weekly')!, '🧾', '구매팀', false, 'x'), /다음 정기 시간에 다시/);
});
