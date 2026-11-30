// 백업: buildBackup → (JSON) → 복구 합치기, 빈 상태의 자동 백업 건너뛰기, 빈 최근 백업을 건너뛰는 복구 후보 고르기.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { backupCounts, backupLabel, buildBackup, isTrivialBackup, mergeMemoryQueue, pickRestoreCandidate, shouldSkipAutoBackup, type Backup } from '../src/lib/backup';
import type { AppState } from '../src/lib/store';

const mem = (id: string, content = id) => ({ id, category: '기타', content, createdAt: '2026-11-01T00:00:00.000Z' });

function state(over: Partial<AppState> = {}): AppState {
  return {
    profile: { name: '', about: '' },
    memories: [],
    tasks: [],
    followups: [],
    routines: [],
    sailings: [],
    expenses: [],
    todoRooms: [],
    fxRooms: [],
    documents: [],
    journal: [],
    chat: [],
    todoCandidates: [],
    memoryQueue: [],
    chatSummary: '',
    chatSummaryUpto: 0,
    styleProfile: { guide: '' },
    serverBrain: { url: '', model: '', key: '' },
    ...over,
  } as unknown as AppState;
}

test('buildBackup carries memoryQueue and it merges back by id (round trip through JSON)', () => {
  const src = state({ memories: [mem('m1')], memoryQueue: [mem('q1'), mem('q2')] as AppState['memoryQueue'] });
  const b = JSON.parse(JSON.stringify(buildBackup(src))) as Backup;
  assert.equal(b.version, 2);
  assert.deepEqual(b.memoryQueue?.map((m) => m.id), ['q1', 'q2']);

  // New phone: empty queue → both come back.
  const fresh = mergeMemoryQueue<ReturnType<typeof mem>>([], b.memoryQueue, [], 30);
  assert.equal(fresh.added, 2);
  assert.deepEqual(fresh.merged.map((m) => m.id), ['q1', 'q2']);

  // Same phone: q1 already queued, q2 already approved as a memory → nothing new, no duplicates.
  const same = mergeMemoryQueue([mem('q1')], b.memoryQueue, [mem('q2')], 30);
  assert.equal(same.added, 0);
  assert.deepEqual(same.merged.map((m) => m.id), ['q1']);

  // Queue limit kept; junk entries ignored; an old v2 backup without the field is fine.
  const capped = mergeMemoryQueue([mem('a'), mem('b')], [mem('c'), null, { id: '' }, mem('d')], [], 3);
  assert.deepEqual(capped.merged.map((m) => m.id), ['b', 'c', 'd']);
  assert.equal(mergeMemoryQueue([mem('a')], undefined, [], 30).added, 0);
});

test('empty state: the auto backup is skipped (so it cannot hide the real backup)', () => {
  assert.equal(shouldSkipAutoBackup(state()), true);
  assert.equal(shouldSkipAutoBackup(state({ memories: [mem('m1')] })), false);
  assert.equal(shouldSkipAutoBackup(state({ chat: [{ id: 't1', role: 'user', text: '안녕', createdAt: '' }] as AppState['chat'] })), false);
  assert.equal(isTrivialBackup(buildBackup(state())), true);
  assert.deepEqual(backupCounts(buildBackup(state({ memories: [mem('m1')] }))), { memories: 1, tasks: 0, followups: 0, chat: 0, documents: 0 });
});

test('pickRestoreCandidate: skips a trivial newest file and an unreadable one', () => {
  const full = buildBackup(state({ memories: [mem('m1')], tasks: [{ id: 't1', title: 'x', done: false, createdAt: '' }] as AppState['tasks'] }));
  const empty = buildBackup(state());
  const list = [
    { name: 'dorothy-backup-20261128-2100.json', backup: full },
    { name: 'dorothy-backup-20261130-0915.json', backup: empty },
    { name: 'dorothy-backup-20261129-2100.json', backup: null },
  ];
  assert.equal(pickRestoreCandidate(list)?.name, 'dorothy-backup-20261128-2100.json');
  assert.equal(pickRestoreCandidate([{ name: 'dorothy-backup-20261130-0915.json', backup: empty }]), null);
  assert.equal(pickRestoreCandidate([]), null);
  assert.equal(backupLabel('dorothy-backup-20261128-2105.json'), '2026-11-28 21:05');
  assert.equal(backupLabel('odd.json'), 'odd.json');
});
