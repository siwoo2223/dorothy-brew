import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

// scripts/check-persona-tools.mjs: every tool name Dorothy's prompt mentions must exist in assistant.ts.
const root = path.join(import.meta.dirname, '..');
const script = path.join(root, 'scripts', 'check-persona-tools.mjs');
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('PERSONA mentions only real tools', () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('the check still catches a made-up tool name', () => {
  const src = readFileSync(path.join(root, 'src', 'lib', 'assistant.ts'), 'utf8');
  const open = 'const PERSONA = `';
  assert.ok(src.includes(open));
  const dir = mkdtempSync(path.join(tmpdir(), 'persona-'));
  try {
    const file = path.join(dir, 'assistant.ts');
    writeFileSync(file, src.replace(open, `${open}필요하면 add_memory_zz 도구를 씁니다.\n`));
    const r = run(file);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /add_memory_zz/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
