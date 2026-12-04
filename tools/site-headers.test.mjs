// WR-1906: node tests of the three header checks and the page policy, run on a throwaway copy of the site.
//   node --test tools/site-headers.test.mjs
// tools/ is never published (tools/deploy.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyCsp, cspProblems, policyFor, readTags } from './lib/csp.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flips = JSON.parse(readFileSync(join(SITE, 'tools/fixtures/site-headers-covered.json'), 'utf8'));
const COPY = mkdtempSync(join(tmpdir(), 'site-headers-'));
const MEDIA = /\.(?:png|jpe?g|webp|gif|mp4|webm|mp3|ogg|wav|zip|woff2?)$/i;
cpSync(SITE, COPY, { recursive: true, filter: (from) => !/^(?:\.git|\.deploy|\.live|\.audit|node_modules|play)(?:[\\/]|$)/.test(relative(SITE, from)) && !MEDIA.test(from) });
after(() => rmSync(COPY, { recursive: true, force: true }));

const read = (p) => readFileSync(join(COPY, p), 'utf8');
const put = (p, text) => writeFileSync(join(COPY, p), text);
const OPTS = { encoding: 'utf8', timeout: 60000 };
const bare = (body) => `<!doctype html>\n<html>\n<head>\n  <meta charset="utf-8">\n</head>\n<body>\n${body}\n</body>\n</html>\n`;

test('sync-csp --check names every covered page that lost its policy', () => {
  const before = new Map(flips.policyPages.map((p) => [p, read(p)]));
  try {
    for (const [p, html] of before) put(p, html.replace(/^.*Content-Security-Policy.*\r?\n/m, ''));
    const r = spawnSync(process.execPath, [join(COPY, 'tools/sync-csp.mjs'), '--check'], OPTS);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const named = /out of date: (.*)\. Run:/.exec(r.stderr)[1].split(', ');
    assert.deepEqual(flips.policyPages.filter((p) => !named.includes(p)), []);
  } finally {
    for (const [p, html] of before) put(p, html);
  }
});

test('check-served-comments names every covered file that gains a remark', () => {
  const before = new Map(flips.commentFiles.map((p) => [p, read(p)]));
  const run = () => spawnSync(process.execPath, [join(COPY, 'tools/check-served-comments.mjs')], OPTS);
  assert.equal(run().status, 0, run().stderr);
  try {
    for (const [p, text] of before) put(p, `${text}\n/* the owner said so */\n`);
    const r = run();
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.deepEqual(flips.commentFiles.filter((p) => !r.stderr.includes(`${p} line `)), []);
  } finally {
    for (const [p, text] of before) put(p, text);
  }
});

test('check-served-comments reads a bare score in a comment and leaves dotted, pathy and junk look-alikes', () => {
  const file = 'assets/js/site.js';
  const text = read(file);
  const run = (line) => { put(file, `${text}\n${line}\n`); return spawnSync(process.execPath, [join(COPY, 'tools/check-served-comments.mjs')], OPTS); };
  try {
    const hit = run('// 3/5');
    assert.equal(hit.status, 1);
    assert.match(hit.stderr, /assets\/js\/site\.js line \d+: a rating/);
    for (const clean of ['// 1.3/5.0', '// path/3/5', '// v3/5x', 'const step = 3/5;']) {
      const r = run(clean);
      assert.equal(r.status, 0, `${clean}: ${r.stderr}`);
    }
  } finally {
    put(file, text);
  }
});

test('check-security-txt accepts a date inside the year and refuses bare, dotted, pathy, junk, past and doubled ones', () => {
  const file = '.well-known/security.txt';
  const text = read(file);
  const run = (expires) => { put(file, text.replace(/^Expires:.*$/m, expires)); return spawnSync(process.execPath, [join(COPY, 'tools/check-security-txt.mjs')], OPTS); };
  const soon = new Date(Date.now() + 200 * 86400000).toISOString();
  try {
    const good = run(`Expires: ${soon}`);
    assert.equal(good.status, 0, good.stderr);
    for (const bad of ['2027', '2027.06.01', '2027/06/01', 'next spring']) {
      const r = run(`Expires: ${bad}`);
      assert.equal(r.status, 1, bad);
      assert.match(r.stderr, /is not a date and time/, bad);
    }
    for (const impossible of ['2027-02-29T00:00:00Z', '2027-04-31T00:00:00+07:00', '2027-06-01T24:00:00Z']) {
      assert.match(run(`Expires: ${impossible}`).stderr, /is not a date and time/, impossible);
    }
    assert.match(run('Expires: 2020-01-01T00:00:00Z').stderr, /expired on/);
    assert.match(run(`Expires: ${soon}\nExpires: ${soon}`).stderr, /2 Expires lines/);
    assert.match(run('').stderr, /0 Expires lines/);
  } finally {
    put(file, text);
  }
});

test('the page reader takes bare, dotted and pathy attribute values and refuses junk markup', () => {
  for (const value of ['a', 'a.js', '../x/a.js']) {
    const { tags, broken } = readTags(`<script src=${value}></script>`);
    assert.equal(broken, '', value);
    assert.equal(tags[0].attrs.get('src'), value);
  }
  const junk = cspProblems('x/index.html', '<html><head><a b="never closed></a>', { counter: false, signup: null });
  assert.equal(junk.length, 1);
  assert.match(junk[0], /^unreadable markup/);
  assert.equal(readTags('<p><!-- never closed').broken, 'a comment that never closes');
});

test('an unreadable or non-https signup address opens no form target, and its form is reported', () => {
  for (const action of ['buttondown', 'buttondown.com', '/api/subscribe', 'https://', 'http://buttondown.com/x']) {
    const options = { counter: false, signup: { action } };
    const html = bare(`<form class="signup" action="${action}" method="post"></form>`);
    assert.match(policyFor('x/index.html', html, options), /form-action 'none'$/, action);
    const got = cspProblems('x/index.html', applyCsp(html, 'x/index.html', options), options);
    assert.equal(got.length, 1, `${action}: ${got}`);
    assert.match(got[0], /a <form> the policy would block/);
  }
});
