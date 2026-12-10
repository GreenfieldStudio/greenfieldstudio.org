#!/usr/bin/env node
/**
 * check-video-publish.mjs — tests for what the daily "Refresh videos" workflow removes and publishes:
 * an unlisted film leaves the site, view counts are not saved, and a change in any file the job
 * generates (HTML included) is seen as "the live site is behind".
 *
 *   node tools/check-video-publish.mjs
 *
 * Runs the real sync-ambience.mjs and the real step of .github/workflows/videos.yml on a temp copy of
 * the site. fetch is replaced by a fake: no YouTube, no network, nothing in the site is written.
 * Needs bash (Git Bash on Windows) for the workflow step.
 */
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isGone } from './lib/youtube.mjs';
import { CLOUDFLARE_BEACON_TOKEN as TOKEN, beaconTag } from './analytics.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILMS = 'assets/media/ambience/films/films.json';
const ID = 'abcdefghijk';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const temps = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'gs-publish-')); temps.push(d); return d; };
const SKIP = new Set(['.git', '.live', '.deploy', '.audit', 'node_modules']);
const siteCopy = () => { const d = temp(); cpSync(SITE, d, { recursive: true, filter: (p) => !SKIP.has(relative(SITE, p)) }); return d; };
const read = (site, rel) => readFileSync(join(site, rel), 'utf8');
const filmsOf = (site) => JSON.parse(read(site, FILMS)).films;
const tree = (dir, out = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) tree(p, out); else out.push(p); }
  return out;
};
const snapshot = (site) => new Map(tree(site).map((p) => [relative(site, p).replace(/\\/g, '/'), readFileSync(p).toString('base64')]));

// ---- what YouTube would answer
const watchPage = (id, { unlisted = false, extra = '' } = {}) => `<html><script>var ytInitialPlayerResponse = {"playabilityStatus":{"status":"OK"},"videoDetails":{"videoId":"${id}","lengthSeconds":"3600"},${extra}"microformat":{"playerMicroformatRenderer":{"isUnlisted":${unlisted}}}};</script></html>`;
const BOT_CHECK = '<html><script>var ytInitialPlayerResponse = {"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in to confirm you are not a bot"}};</script></html>';

// A stub fetch for isGone: `oembed` is a status or an Error, `watch` is a page, a status or an Error.
const stub = (oembed, watch) => async (url) => {
  const a = String(url).includes('/oembed?') ? oembed : watch;
  if (a instanceof Error) throw a;
  const status = typeof a === 'number' ? a : 200;
  return { ok: status < 300, status, text: async () => (typeof a === 'string' ? a : '') };
};
const withFetch = async (fetch, fn) => { const f = globalThis.fetch; globalThis.fetch = fetch; try { return await fn(); } finally { globalThis.fetch = f; } };
const gone = (oembed, watch) => withFetch(stub(oembed, watch), () => isGone(ID));

test('isGone: an unlisted video (oEmbed 200, watch page says isUnlisted) is gone', async () => {
  assert.equal(await gone(200, watchPage(ID, { unlisted: true })), true);
});

test('isGone: private or deleted (oEmbed 401, 403, 404) is gone, as before', async () => {
  for (const s of [401, 403, 404]) assert.equal(await gone(s, new Error('not asked')), true, String(s));
});

test('isGone: a network error or an unclear answer never removes a film', async () => {
  const cases = {
    'public video': [200, watchPage(ID)],
    'oEmbed network error': [new Error('socket hang up'), watchPage(ID, { unlisted: true })],
    'oEmbed 429': [429, watchPage(ID, { unlisted: true })],
    'oEmbed 500': [500, watchPage(ID, { unlisted: true })],
    'watch page network error': [200, new Error('socket hang up')],
    'watch page 429': [200, 429],
    'watch page 404': [200, 404],
    'bot check': [200, BOT_CHECK],
    'consent page': [200, '<html>Before you continue to YouTube</html>'],
    'empty page': [200, ''],
    'page about another video': [200, watchPage('zzzzzzzzzzz', { unlisted: true })],
    'the words only inside a description': [200, watchPage(ID, { extra: '"shortDescription":"\\"isUnlisted\\":true",' })],
  };
  for (const [name, [o, w]] of Object.entries(cases)) assert.equal(await gone(o, w), false, name);
});

// ---- sync-ambience.mjs itself, on a copy of the site
const FAKE = `import { readFileSync } from 'node:fs';
const world = JSON.parse(readFileSync(process.env.GS_FAKE_WORLD, 'utf8'));
const reply = (status, body = '') => ({ ok: status < 300, status, text: async () => body, arrayBuffer: async () => new ArrayBuffer(0) });
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  if (u.pathname === '/feeds/videos.xml') return reply(200, world.feed);
  if (u.hostname === 'i.ytimg.com') return reply(429); // keeps the thumbnails on disk
  if (u.pathname === '/oembed') return reply(200);
  if (u.pathname === '/watch' && world.watch[u.searchParams.get('v')]) return reply(200, world.watch[u.searchParams.get('v')]);
  throw new Error('fake fetch: unexpected ' + u);
};
`;
const xml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const feedOf = (films, views) => `<feed>${films.map((f) => `<entry><yt:videoId>${f.id}</yt:videoId><title>${xml(f.title)}</title><published>${f.published}T12:00:00+00:00</published><link rel="alternate" href="https://www.youtube.com/watch?v=${f.id}"/><media:group><media:description>${xml(f.description)}</media:description><media:community><media:statistics views="${views}"/></media:community></media:group></entry>`).join('')}</feed>`;
function sync(site, feed, watch = {}) {
  const box = temp();
  writeFileSync(join(box, 'fake.mjs'), FAKE);
  writeFileSync(join(box, 'world.json'), JSON.stringify({ feed, watch }));
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(box, 'fake.mjs')).href, join(site, 'tools', 'sync-ambience.mjs')],
    { encoding: 'utf8', env: { ...process.env, GS_FAKE_WORLD: join(box, 'world.json') }, timeout: 60000 });
  assert.equal(r.status, 0, `sync-ambience failed: ${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

test('sync-ambience: a film switched to Unlisted leaves films.json, its page, the list and the sitemap', async () => {
  const site = siteCopy();
  const all = filmsOf(site);
  const [victim, ...rest] = all;
  assert.ok(rest.length, 'needs at least two films');
  assert.ok(existsSync(join(site, 'ambience', victim.slug, 'index.html')));
  sync(site, feedOf(rest, 5), { [victim.id]: watchPage(victim.id, { unlisted: true }) });
  assert.deepEqual(filmsOf(site).map((f) => f.id).sort(), rest.map((f) => f.id).sort());
  assert.ok(!existsSync(join(site, 'ambience', victim.slug)), 'film page still there');
  assert.ok(!read(site, 'sitemap.xml').includes(`/ambience/${victim.slug}/`), 'still in the sitemap');
  assert.ok(!read(site, 'ambience/index.html').includes(victim.id), 'still on /ambience/');
});

test('sync-ambience: a public film missing from the feed, or one the watch page is unclear about, stays', async () => {
  for (const page of [watchPage, () => BOT_CHECK]) {
    const site = siteCopy();
    const [victim, ...rest] = filmsOf(site);
    sync(site, feedOf(rest, 5), { [victim.id]: page(victim.id) });
    assert.ok(filmsOf(site).some((f) => f.id === victim.id));
    assert.ok(existsSync(join(site, 'ambience', victim.slug, 'index.html')));
  }
});

test('sync-ambience: view counts are not saved, so a new count changes no file', async () => {
  const site = siteCopy();
  const [old, ...rest] = filmsOf(site); // `old` is not in the feed and carries a count from an earlier run
  const db = JSON.parse(read(site, FILMS));
  db.films.find((f) => f.id === old.id).views = 3;
  writeFileSync(join(site, FILMS), JSON.stringify(db, null, 2) + '\n');
  const watch = { [old.id]: watchPage(old.id) };
  sync(site, feedOf(rest, 5), watch);
  assert.deepEqual(filmsOf(site).filter((f) => 'views' in f).map((f) => f.id), []);
  const first = snapshot(site);
  sync(site, feedOf(rest, 9), watch);
  const second = snapshot(site);
  const changed = [...new Set([...first.keys(), ...second.keys()])].filter((k) => first.get(k) !== second.get(k));
  assert.deepEqual(changed, []);
});

// ---- the workflow's "Is the live site behind main?" step itself
function stepScript(site) {
  const lines = read(site, '.github/workflows/videos.yml').split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === '- name: Is the live site behind main?');
  assert.ok(at > -1, 'the step is not in videos.yml');
  const run = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const indent = lines[run].indexOf('run:');
  const body = [];
  for (const l of lines.slice(run + 1)) { if (l.trim() && l.search(/\S/) <= indent) break; body.push(l.slice(indent + 2)); }
  return body.join('\n');
}
const GIT_BASH = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.platform === 'win32' && existsSync(GIT_BASH) ? GIT_BASH : 'bash';
// the live branch: main's files as tools/deploy.mjs publishes them (the counter before </body>)
function liveCopy(site) {
  const live = join(site, '.live');
  mkdirSync(live);
  for (const p of ['index.html', 'sitemap.xml', 'ambience', 'assets/media']) cpSync(join(site, p), join(live, p), { recursive: true });
  for (const p of tree(live)) {
    if (!p.endsWith('.html')) continue;
    const html = readFileSync(p, 'utf8');
    const at = html.lastIndexOf('</body>');
    if (TOKEN && at > -1) writeFileSync(p, html.slice(0, at) + beaconTag(TOKEN) + '\n' + html.slice(at));
  }
}
function stale(change) {
  const site = siteCopy();
  liveCopy(site);
  change(site);
  const out = join(temp(), 'output').replace(/\\/g, '/');
  writeFileSync(out, '');
  const r = spawnSync(BASH, ['-e', '-o', 'pipefail', '-c', stepScript(site)], { cwd: site, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out }, timeout: 60000 });
  assert.equal(r.status, 0, `the step failed: ${r.error || ''} ${r.stdout}\n${r.stderr}`);
  const m = /^stale=(true|false)$/m.exec(readFileSync(out, 'utf8'));
  assert.ok(m, `no stale output: ${r.stdout}`);
  return m[1] === 'true';
}
const slug = () => filmsOf(SITE)[0].slug;
const append = (rel) => (site) => appendFileSync(join(site, rel), '<!-- changed -->\n');

test('live check: what was just published is not stale', async () => {
  assert.equal(stale(() => {}), false);
});

test('live check: line endings alone, or the stamp of the last read, are not stale', async () => {
  assert.equal(stale((site) => {
    const p = join(site, 'ambience', 'index.html');
    const lf = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    writeFileSync(p, read(site, 'ambience/index.html').includes('\r\n') ? lf : lf.replace(/\n/g, '\r\n'));
    appendFileSync(join(site, 'tools', 'videos-last-ok.json'), '\n');
  }), false);
});

test('live check: an HTML-only change on /ambience/ (an expired "coming soon") is published', async () => {
  assert.equal(stale(append('ambience/index.html')), true);
});

test('live check: a change in a film page, the home page or the sitemap is published', async () => {
  for (const rel of [`ambience/${slug()}/index.html`, 'index.html', 'sitemap.xml']) assert.equal(stale(append(rel)), true, rel);
});

test('live check: a film list change is published, as before', async () => {
  assert.equal(stale(append(FILMS)), true);
});

test('live check: a page or thumbnail added or removed on main is published', async () => {
  assert.equal(stale((site) => rmSync(join(site, 'ambience', slug()), { recursive: true })), true, 'removed page');
  assert.equal(stale((site) => rmSync(join(site, '.live', 'ambience', slug()), { recursive: true })), true, 'new page');
  assert.equal(stale((site) => appendFileSync(join(site, 'assets/media/ambience/films', `${filmsOf(site)[0].id}-640.webp`), 'x')), true, 'thumbnail');
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n${e.message || e}`); }
}
for (const d of temps) rmSync(d, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${tests.length} failed.` : `\nall ${tests.length} passed.`);
process.exit(failed ? 1 : 0);
