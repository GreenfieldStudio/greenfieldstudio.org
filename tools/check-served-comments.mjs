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

const WORDS = [
  ['a remark about the owner', /\bowner(?:'s|s)?\b/i],
  ['a remark about the CEO', /\bceo(?:'s)?\b/i],
  ['a rating', /\brat(?:ed|ings?)\b|\b[0-5] (?:of|out of) 5\b/i],
];
// A bare "3/5" or "82/100" is also arithmetic and CSS (aspect-ratio: 4/5), so in scripts and style
// sheets it counts only inside a comment.
const SCORE = /(?<![\w./])(?:[0-5]\/5|\d{1,3}\/100)(?![\w./])/;
const commentsOnly = (text) => {
  const found = [...text.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)];
  const lines = text.split('\n').map(() => '');
  for (const m of found) {
    const at = text.slice(0, m.index).split('\n').length - 1;
    m[0].split('\n').forEach((part, i) => { lines[at + i] += ` ${part}`; });
  }
  return lines;
};
/** The remarks in one file's text: ["line 3: a rating", ...]. `code`: a script or style sheet. */
export function remarks(text, code = true) {
  const notes = code ? commentsOnly(text) : text.split('\n');
  return text.split('\n').flatMap((line, i) => {
    const hits = WORDS.filter(([, re]) => re.test(line)).map(([what]) => what);
    if (SCORE.test(notes[i]) && !hits.includes('a rating')) hits.push('a rating');
    return hits.map((what) => `line ${i + 1}: ${what}`);
  });
}

// ── the rules ─────────────────────────────────────────────────────────────────
for (const s of ['// (owner Dec 2: less grain)', "// after the Owner's note", '/* CEO order */', '// rated 4 of 5', '// (3/5, Nov 24)', 'float x; // 1 of 5', '// scored 82/100', '/* round two\n   3/5 */', 'const s = "rated";']) {
  assert.equal(remarks(s).length > 0, true, s);
}
for (const s of ['// WR-826: stays on the film page', 'el.ownerDocument; mixer.own();', 'float a = 1.0 / 5.0;', 'x = i / 5;', '// generated, 2 of 50', '// accelerate', 'path/5/6', 'a { aspect-ratio: 4/5; grid-column: 2/5; }', 'const step = 3/5;']) {
  assert.deepEqual(remarks(s), [], s);
}
assert.deepEqual(remarks('Sound: 3/5', false), ['line 1: a rating'], 'in a text file the whole line counts');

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
const found = files.flatMap((f) => remarks(readFileSync(join(SITE, f), 'utf8'), CODE.test(f)).map((r) => `${f} ${r}`));
if (found.length) {
  console.error(`check-served-comments: reword these as technical notes:\n  ${found.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-served-comments: ok (${files.length} files)`);
