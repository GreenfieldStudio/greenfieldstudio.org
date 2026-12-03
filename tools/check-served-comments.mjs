#!/usr/bin/env node
/**
 * check-served-comments.mjs — what visitors can download carries technical notes only: no remarks
 * about the people behind the site and no review scores. Say what the code does and why in technical
 * terms; a bare work id may stay.
 *
 * Reads the whole text (comments, strings and shader source alike) of every file under ambience/live/
 * and of every other served script and style sheet. /play/ is generated elsewhere and not covered.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const REMARKS = [
  ['a remark about the owner', /\bowner(?:'s|s)?\b/i],
  ['a remark about the CEO', /\bceo(?:'s)?\b/i],
  ['a rating', /\brat(?:ed|ings?)\b|(?<![\w./])[0-5]\/5(?![\w./])|\b[0-5] (?:of|out of) 5\b|(?<![\w./])\d{1,3}\/100(?![\w./])/i],
];
/** The remarks in one file's text: ["line 3: a rating", ...]. */
export function remarks(text) {
  return text.split('\n').flatMap((line, i) => REMARKS.filter(([, re]) => re.test(line)).map(([what]) => `line ${i + 1}: ${what}`));
}

// ── the rules ─────────────────────────────────────────────────────────────────
for (const s of ['// (owner Dec 2: less grain)', "// after the Owner's note", '/* CEO order */', '// rated 4 of 5', '// (3/5, Nov 24)', 'float x; // 1 of 5', '// scored 82/100']) {
  assert.equal(remarks(s).length > 0, true, s);
}
for (const s of ['// WR-826: stays on the film page', 'el.ownerDocument; mixer.own();', 'float a = 1.0 / 5.0;', 'x = i / 5;', '// generated, 2 of 50', '// accelerate', 'path/5/6']) {
  assert.deepEqual(remarks(s), [], s);
}

// ── what ships ────────────────────────────────────────────────────────────────
const SKIP_TOP = new Set(['.git', '.github', '.deploy', '.live', '.audit', '.claude', 'tools', 'node_modules', 'drafts', 'play']);
const TEXT = /\.(?:js|mjs|css|html|json|md|txt|svg|xml)$/i;
const CODE = /\.(?:js|mjs|css)$/i;
const LICENCE = /(?:^|\/)LICENSE[^/]*\.txt$/; // third-party licence texts, shipped word for word
function walk(dir = '') {
  return readdirSync(join(SITE, dir), { withFileTypes: true }).flatMap((e) => {
    if (!dir && SKIP_TOP.has(e.name)) return [];
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return walk(rel);
    if (dir === '' && /^(?:package\.json|README\.md|CLAUDE\.md|PLAN-CONVERSION\.md)$/.test(e.name)) return []; // not published
    const covered = rel.startsWith('ambience/live/') ? TEXT.test(rel) : CODE.test(rel);
    return covered && !LICENCE.test(rel) ? [rel] : [];
  });
}
const files = walk();
for (const must of ['ambience/live/candlelit-study/scene.js', 'ambience/live/shared/funnel.js', 'assets/js/site.js']) assert.ok(files.includes(must), `the walk missed ${must}`);
const found = files.flatMap((f) => remarks(readFileSync(join(SITE, f), 'utf8')).map((r) => `${f} ${r}`));
if (found.length) {
  console.error(`check-served-comments: reword these as technical notes:\n  ${found.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-served-comments: ok (${files.length} files)`);
