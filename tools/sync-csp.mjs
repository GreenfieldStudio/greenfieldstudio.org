#!/usr/bin/env node
/**
 * sync-csp.mjs — writes each served page's Content-Security-Policy tag from tools/lib/csp.mjs.
 *
 *   node tools/sync-csp.mjs           # rewrite the pages
 *   node tools/sync-csp.mjs --check   # exit 1 if a page's tag is missing or out of date
 *
 * Run it after adding a page, or after changing what a page loads. The full check (inline scripts,
 * event handlers) is tools/check-csp.mjs, part of `npm test`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strictOptions } from './lib/args.mjs';
import { applyCsp, servedPages } from './lib/csp.mjs';

strictOptions(['check']);
const CHECK = process.argv.includes('--check');
const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const changed = [];
for (const path of servedPages(SITE)) {
  const before = readFileSync(join(SITE, path), 'utf8');
  const after = applyCsp(before, path);
  if (after === before) continue;
  changed.push(path);
  if (!CHECK) writeFileSync(join(SITE, path), after);
}
if (CHECK && changed.length) {
  console.error(`sync-csp: out of date: ${changed.join(', ')}. Run: node tools/sync-csp.mjs`);
  process.exit(1);
}
console.log(`sync-csp: ${CHECK ? 'every page is up to date' : `${changed.length} page(s) rewritten`}`);
