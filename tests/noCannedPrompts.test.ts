// Leo's rule: no one-tap canned prompt buttons — Dorothy infers intent from what he types or says.
// These patterns were pre-written requests handed to the chat; they must not come back.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });

const BANNED = ['params: { fill', "plan: '1'", 'followupDraftPrompt', 'MISSED_REVIEW', '입력칸에 넣기'];

test('no canned-prompt buttons in src/app or src/layouts', () => {
  const found: string[] = [];
  for (const dir of ['app', 'layouts']) {
    for (const f of files(path.join(root, dir))) {
      const src = readFileSync(f, 'utf8');
      for (const b of BANNED) if (src.includes(b)) found.push(`${path.relative(root, f)}: ${b}`);
    }
  }
  assert.deepEqual(found, []);
});
