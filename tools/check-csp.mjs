#!/usr/bin/env node
/**
 * check-csp.mjs — every served page (all but /play/) carries the Content-Security-Policy of
 * tools/lib/csp.mjs and has no inline script or inline event handler; the film page generator
 * writes the tag too. Offline, no browser.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyCsp, cspProblems, policyFor, readTags, servedPages, PLAYER_ORIGIN, COUNTER_SCRIPT } from './lib/csp.mjs';
import { renderFilmPage } from './lib/film-pages.mjs';
import { BEACON_SRC } from './analytics.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.error(`FAIL ${name}\n     ${e.message.split('\n').join('\n     ')}`); }
};

const OFF = { counter: true, signup: null };
const bare = (body = '', head = '') => `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <title>t</title>\n${head}</head>\n<body>\n${body}\n</body>\n</html>\n`;
const page = (body, head, path = 'x/index.html', options = OFF) => cspProblems(path, applyCsp(bare(body, head), path, options), options);
const refused = (body, why) => {
  const got = page(body);
  assert.ok(got.some((p) => p.includes(why)), `${JSON.stringify(body)} gave ${JSON.stringify(got)}, expected "${why}"`);
};

test('every served page has the policy and no inline script or handler', () => {
  const pages = servedPages(SITE);
  for (const must of ['index.html', '404.html', 'privacy/index.html', 'ambience/index.html', 'ambience/live/index.html', 'ambience/live/rain-window/index.html', 'ambience/live/candlelit-study/index.html']) {
    assert.ok(pages.includes(must), `the page walk missed ${must}`);
  }
  assert.ok(!pages.some((p) => p.startsWith('play/')), '/play/ is not covered');
  const bad = pages.flatMap((p) => cspProblems(p, readFileSync(join(SITE, p), 'utf8')).map((why) => `${p}: ${why}`));
  assert.deepEqual(bad, [], `${bad.join('\n')}\nRun: node tools/sync-csp.mjs`);
});

test('no page source holds the counter script address (deploy.mjs would refuse to publish)', () => {
  assert.deepEqual(servedPages(SITE).filter((p) => readFileSync(join(SITE, p), 'utf8').includes(BEACON_SRC)), []);
});

test('a page without the tag fails', () => {
  assert.deepEqual(cspProblems('x/index.html', bare(), OFF), ['no Content-Security-Policy tag']);
  // a tag inside a comment is no tag
  assert.deepEqual(cspProblems('x/index.html', bare('', '  <!-- <meta http-equiv="Content-Security-Policy" content="x"> -->\n'), OFF), ['no Content-Security-Policy tag']);
});

test('a tag that is looser, late or doubled fails', () => {
  const good = applyCsp(bare(), 'x/index.html', OFF);
  assert.deepEqual(cspProblems('x/index.html', good, OFF), []);
  assert.deepEqual(cspProblems('x/index.html', good.replace("object-src 'none'", 'object-src *'), OFF), ['the Content-Security-Policy tag differs from tools/lib/csp.mjs']);
  const tag = /^.*Content-Security-Policy.*\n/m.exec(good)[0];
  assert.ok(cspProblems('x/index.html', good.replace(tag, '').replace('</head>', `${tag}</head>`), OFF).some((p) => p.includes('first element after')));
  assert.ok(cspProblems('x/index.html', good.replace(tag, tag + tag), OFF).includes('more than one Content-Security-Policy tag'));
});

test('inline scripts fail, data blocks and script files pass', () => {
  refused('<script>alert(1)</script>', 'inline script');
  refused('<SCRIPT type="module">import "./a.js"</SCRIPT >', 'inline script');
  refused('<script type="importmap">{}</script>', 'inline script');
  refused('<noscript><script>1</script></noscript>', 'inline script');
  refused('<svg><script href="a.js"></script></svg>', 'inline script');
  assert.deepEqual(page('<script type="application/ld+json">{"a":"<b onclick=x>"}</script><script src="a.js"></script>'), []);
});

test('inline event handlers and javascript: addresses fail, however spelt', () => {
  refused('<button onclick="go()">x</button>', 'inline event handler onclick');
  refused('<img src="a.png" ONERROR=go()>', 'inline event handler onerror');
  refused('<svg/onload=go()></svg>', 'inline event handler onload');
  refused('<a title=">" onfocus = \'go()\'>x</a>', 'inline event handler onfocus');
  refused('<a href="javascript:go()">x</a>', 'javascript: address');
  refused('<a href=" JaVa&#x53;cript&colon;go()">x</a>', 'javascript: address');
  assert.deepEqual(page('<p data-on="1">on = true</p><!-- <b onclick=x> --><a href="one/">x</a>'), []);
});

test('markup that cannot be read is not passed', () => {
  assert.match(cspProblems('x/index.html', '<html><head><a b="never closed></a>', OFF)[0], /^unreadable markup/);
  assert.equal(readTags('<script>x').broken, '<script> has no closing tag');
});

test('frames, data: images and form targets only where the page needs them', () => {
  const of = (body, path = 'x/index.html', options = OFF) => Object.fromEntries(policyFor(path, bare(body), options).split('; ').map((d) => [d.split(' ')[0], d.slice(d.indexOf(' ') + 1)]));
  assert.equal(of('')['frame-src'], "'none'");
  assert.equal(of('<a data-embed="abc">x</a>')['frame-src'], PLAYER_ORIGIN);
  assert.equal(of('<div data-stage></div><dialog data-player></dialog>')['frame-src'], `'self' ${PLAYER_ORIGIN}`);
  assert.equal(of('')['img-src'], "'self'");
  assert.equal(of('', 'ambience/live/x/index.html')['img-src'], "'self' data:");
  assert.equal(of('')['script-src'], `'self' ${COUNTER_SCRIPT}`);
  assert.equal(of('', 'x/index.html', { counter: false, signup: null })['script-src'], "'self'");
  const signup = { action: 'https://buttondown.com/api/emails/embed-subscribe/list' };
  const form = `<form class="signup" action="${signup.action}" method="post"></form>`;
  assert.equal(of(form, 'x/index.html', { counter: true, signup })['form-action'], 'https://buttondown.com');
  assert.equal(of(form)['form-action'], "'none'");
  assert.deepEqual(page(form, '', 'x/index.html', { counter: true, signup }), []);
  refused(form, 'would block');
  refused('<form action="https://example.com/" method="post"></form>', 'would block');
});

test('a list refresh never rewrites a page the daily workflow does not commit, even with a stale tag', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-csp-'));
  try {
    // everything the two sync tools read: the tools, the film data, every page (sync-chrome rewrites them all)
    for (const p of ['tools', 'assets/media/ambience/films', 'ambience', 'sitemap.xml', ...servedPages(SITE)]) cpSync(join(SITE, p), join(root, p), { recursive: true });
    const page = join(root, 'wallpapers', 'index.html');
    const stale = readFileSync(page, 'utf8').replace("object-src 'none'", 'object-src *');
    writeFileSync(page, stale);
    const r = spawnSync(process.execPath, [join(root, 'tools', 'sync-ambience.mjs'), '--offline'], { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.equal(readFileSync(page, 'utf8') === stale, true, 'wallpapers/index.html was rewritten');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the film page generator writes the tag', () => {
  const db = JSON.parse(readFileSync(join(SITE, 'assets/media/ambience/films/films.json'), 'utf8'));
  const films = db.films.filter((f) => f.slug);
  assert.ok(films.length, 'no films to render');
  for (const f of films) {
    const path = `ambience/${f.slug}/index.html`;
    const html = renderFilmPage(f, films.filter((o) => o !== f));
    assert.deepEqual(cspProblems(path, html), [], path);
    assert.ok(policyFor(path, html).includes(`frame-src ${PLAYER_ORIGIN};`), path);
  }
});

if (failed) { console.error(`check-csp: ${failed} failed`); process.exit(1); }
