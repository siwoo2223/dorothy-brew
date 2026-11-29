// Module resolution for `npm test` (node --test with type stripping), registered by tests/setup.mjs.
//
// The app's sources import each other without file extensions ('./company') the way Metro allows, and
// import React Native / Expo packages that cannot run in plain node. This hook:
//   1. resolves an extension-less relative import to the .ts file next to it ('./company' → company.ts);
//   2. replaces every bare package import (react-native, expo-*, @react-native-async-storage/…) with a
//      small generated stub module that exports exactly the names the importing file uses. Each export
//      is an inert proxy: reading, calling or constructing it gives another proxy, so a module can be
//      loaded to test its pure functions, but nothing native ever runs. node: built-ins stay real.
import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';

const EXTS = ['.ts', '.tsx', '/index.ts'];
const sources = new Map();

function sourceOf(url) {
  if (!sources.has(url)) {
    let text = '';
    try {
      text = url.startsWith('file:') ? readFileSync(fileURLToPath(url), 'utf8') : '';
    } catch {
      text = '';
    }
    sources.set(url, text);
  }
  return sources.get(url);
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The names `parentUrl` imports from `specifier` (named imports, and members used on a namespace import). */
function importedNames(specifier, parentUrl) {
  const src = sourceOf(parentUrl);
  const names = new Set();
  const re = new RegExp(String.raw`\b(?:import|export)\s+([^'";]*?)\s*from\s*['"]${escapeRe(specifier)}['"]`, 'g');
  for (const m of src.matchAll(re)) {
    let clause = m[1].trim();
    if (/^type\s/.test(clause)) continue;
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const p = part.trim();
        if (!p || /^type\s/.test(p)) continue;
        const name = p.split(/\s+as\s+/)[0].trim();
        if (IDENT.test(name) && name !== 'default') names.add(name);
      }
      clause = clause.replace(braces[0], '');
    }
    const ns = clause.match(/\*\s*as\s+([A-Za-z_$][\w$]*)/);
    if (ns) {
      for (const use of src.matchAll(new RegExp(String.raw`\b${escapeRe(ns[1])}\.([A-Za-z_$][\w$]*)`, 'g'))) {
        if (use[1] !== 'default') names.add(use[1]);
      }
    }
  }
  return [...names].sort();
}

function stubUrl(specifier, parentUrl) {
  const label = JSON.stringify(specifier);
  const lines = [`const S = globalThis.__dorothyStub;`, `export default S(${label});`];
  for (const n of importedNames(specifier, parentUrl)) lines.push(`export const ${n} = S(${JSON.stringify(`${specifier}.${n}`)});`);
  return 'data:text/javascript,' + encodeURIComponent(lines.join('\n'));
}

export async function resolve(specifier, context, nextResolve) {
  const parent = context.parentURL ?? '';
  if (specifier.startsWith('.') && parent.startsWith('file:') && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier)) {
    for (const ext of EXTS) {
      const url = new URL(specifier + ext, parent);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
  }
  const bare = !/^(?:\.|\/|[a-z]+:)/i.test(specifier);
  if (bare && !isBuiltin(specifier) && parent.startsWith('file:') && !parent.includes('/node_modules/')) {
    return { url: stubUrl(specifier, parent), shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
