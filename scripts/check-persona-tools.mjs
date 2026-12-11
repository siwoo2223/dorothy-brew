#!/usr/bin/env node
// Checks that every tool name Dorothy's prompt (PERSONA) and the tool descriptions mention really
// exists in src/lib/assistant.ts. A prompt that tells the model to call a tool that was renamed or
// never shipped (e.g. "add_memory" when the tool is "remember") silently breaks that behavior, so
// this fails loudly instead. Plain node; it reads the source as text. `npm test` also runs it
// (tests/persona.test.ts), including on a copy with a made-up tool name to prove it still catches one.
//
//   npm run check:persona            (checks src/lib/assistant.ts)
//   node scripts/check-persona-tools.mjs <file>   (checks another copy)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = process.argv[2] ? path.resolve(process.argv[2]) : path.join(here, '..', 'src', 'lib', 'assistant.ts');
// Comments are not prompts: drop them so a file name in a comment isn't read as a tool name.
const src = readFileSync(file, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

// PERSONA is a template literal: take everything up to the first unescaped backtick.
const open = 'const PERSONA = `';
const at = src.indexOf(open);
if (at < 0) fail('PERSONA not found in assistant.ts');
let end = at + open.length;
while (end < src.length && !(src[end] === '`' && src[end - 1] !== '\\')) end++;
const persona = src.slice(at + open.length, end);

// Top-level tool descriptions: the text between `description:` and that tool's `input_schema:`.
// Only string descriptions: `description: str(input.description)` in executor code is not a tool description.
// A match must not run past the next tool (`name: '…'`) — e.g. a parameter description in the last tool of one list
// would otherwise run on through code to the next list's input_schema.
const descriptions = [...src.matchAll(/description:(\s*['"`](?:(?!\bname:\s*')[\s\S])*?)input_schema:/g)].map((m) => m[1]).join('\n');

// Every tool that exists: client tools declare `name: '...'`; server tools are added in code.
const tools = new Set([...src.matchAll(/\bname:\s*'([a-z][a-z0-9_]*)'/g)].map((m) => m[1]));
for (const t of ['web_search', 'web_fetch']) tools.add(t);
// Parameter names (input_schema keys like `due_at: { type: ... }`) are fine to mention too.
const params = new Set([...src.matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\s*:\s*\{\s*type:/g)].map((m) => m[1]));
// Not tools, but identifiers the prompt legitimately mentions: fields in tool results (tracking_no,
// weight_kg, has_more), a Gmail search operator (newer_than), a map-link URL parameter (dir_action)
// company DB column names given as examples to company_aggregate (txn_date, txn_type, customer_id)
// and company_pattern's "owner was guessed" fields (who_guessed, app_note), and the company ledger table
// name given to company_rows when looking up a transaction to edit/delete (acct_transactions).
// add_watch's kind values (voyage_dates, shipment_status, carrier_sailing) and phone_action's open_app are enum values, not tools.
const ALLOWED = new Set(['open_app', 'voyage_dates', 'shipment_status', 'carrier_sailing', 'tracking_no', 'weight_kg', 'has_more', 'newer_than', 'dir_action', 'txn_date', 'txn_type', 'customer_id', 'who_guessed', 'app_note', 'acct_transactions']);
// Tools other work lanes add (they land when those branches merge). Mentioned in PERSONA on purpose.
const PENDING = new Set([]);

const mentioned = (text) => new Set([...text.matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/g)].map((m) => m[1]));

const problems = [];
const pending = [];
for (const [where, text] of [
  ['PERSONA', persona],
  ['tool descriptions', descriptions],
]) {
  for (const name of mentioned(text)) {
    if (tools.has(name) || params.has(name) || ALLOWED.has(name)) continue;
    if (PENDING.has(name)) {
      pending.push(`${name} (${where})`);
      continue;
    }
    problems.push(`${where} mentions "${name}", but no tool or parameter has that name`);
  }
}

for (const p of pending) console.warn(`! not on this branch yet (expected from another lane): ${p}`);
if (problems.length) fail(problems.join('\n✗ '));
console.log(`✓ PERSONA and tool descriptions mention only real tools (${tools.size} tools checked)`);
