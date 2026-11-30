// scripts/check-public-data.mjs: 해시 목록에 든 낱말이 소스에 있으면 실패, 목록이 비면 통과.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const run = (env: Record<string, string>, args: string[] = []) =>
  spawnSync(process.execPath, ['scripts/check-public-data.mjs', ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
const sha = (w: string) => createHash('sha256').update(w.normalize('NFC').toLowerCase(), 'utf8').digest('hex');

test('check-public-data: empty list passes with a notice', () => {
  const r = run({ PUBLIC_DATA_DENYLIST: '' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /건너뜀/);
});

test('check-public-data: a hashed token in the source fails without printing the word', () => {
  // 'redactforpublic' is a real identifier in src/lib/devRequestLogic.ts (lower-cased before hashing).
  const r = run({ PUBLIC_DATA_DENYLIST: sha('redactForPublic') }, ['src/lib']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /devRequestLogic\.ts:\d+/);
  assert.ok(!/redactforpublic/i.test(r.stderr));
  // Prefix match: the word with a suffix attached is still caught.
  const r2 = run({ PUBLIC_DATA_DENYLIST: sha('redactFor') }, ['src/lib']);
  assert.equal(r2.status, 1);
  // A hash that matches nothing passes.
  const r3 = run({ PUBLIC_DATA_DENYLIST: sha('zz-not-in-the-source-zz') }, ['src/lib']);
  assert.equal(r3.status, 0, r3.stderr);
  assert.equal(run({}, ['--hash', 'Abc']).stdout.trim(), sha('abc'));
});
