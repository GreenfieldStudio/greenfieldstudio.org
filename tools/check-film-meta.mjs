// Title and description of listed films the feed no longer reaches (filmMeta, and the real sync-ambience.mjs
// run on a copy of the site). No network: fetch is a stub over tools/fixtures/.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as youtube from './lib/youtube.mjs';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const SITE = resolve(TOOLS, '..');
const PAGE = readFileSync(join(TOOLS, 'fixtures', 'film-meta-watch.html'), 'utf8');
const ID = 'AAAAAAAAAAA';
const CH = { id: 'UCelrQ1cVscJobF_mzsRv8_w', url: 'https://www.youtube.com/@Greenfield.Ambience' };
const NEW_TITLE = 'New Title | Rain & Fire, 3 Hours';
const NEW_DESC = 'A new first line with "quotes" and a } brace.\n\nSecond paragraph.';

const meta = (page, oembed) => youtube.filmMeta(ID, CH, {
  fetch: async (url) => {
    const body = url.includes('/oembed') ? oembed : page;
    if (body instanceof Error) throw body;
    return body === undefined ? new Response('', { status: 429 }) : new Response(body);
  },
});
const oembed = (title, author = CH.url) => JSON.stringify({ title, author_url: author });

test('a readable watch page gives the title and the whole description', async () => {
  assert.deepEqual(await meta(PAGE), { title: NEW_TITLE, description: NEW_DESC });
});

test('a failed, refused or unreadable fetch gives nothing', async () => {
  for (const page of [undefined, new Error('offline'), '<html>Before you continue to YouTube</html>', PAGE.slice(0, PAGE.indexOf('Second'))]) {
    assert.deepEqual(await meta(page), {});
  }
});

test('a page about another video, another channel or a private video is not used', async () => {
  for (const page of [PAGE.replace(ID, 'BBBBBBBBBBB'), PAGE.replace(CH.id, 'UCsomeoneElse'), PAGE.replace('"isPrivate":false', '"isPrivate":true')]) {
    assert.deepEqual(await meta(page), {});
  }
});

test('an implausible value is dropped on its own; the other one is kept', async () => {
  for (const bad of ['', '   ', 'x'.repeat(101), 'a <b> title', 'two\\nlines']) {
    assert.deepEqual(await meta(PAGE.replace(/"title":"[^"]*"/, () => `"title":"${bad}"`)), { description: NEW_DESC }, JSON.stringify(bad));
  }
  for (const bad of ['', ' \\n ', 'x'.repeat(5001), 'see <script>']) {
    assert.deepEqual(await meta(PAGE.replace(/"shortDescription":".*?","thumbnail"/, () => `"shortDescription":"${bad}","thumbnail"`)), { title: NEW_TITLE }, bad.slice(0, 20));
  }
});

test('oEmbed is not a source for the title: it cannot say whether the film is unlisted', async () => {
  assert.deepEqual(await meta(undefined, oembed('From oEmbed')), {});
});

test('an unlisted film, or one whose page does not say it is public, gives nothing', async () => {
  const mf = (s) => PAGE.replace('"isUnlisted":false', s);
  for (const page of [mf('"isUnlisted":true'), mf('"isUnlisted":"false"'), mf('"isUnlistedX":false'), mf('"isUnlisted":null'),
    PAGE.replace('"playerMicroformatRenderer"', '"otherRenderer"'), // no microformat at all
    PAGE.replace('"externalVideoId":"AAAAAAAAAAA"', '"externalVideoId":"BBBBBBBBBBB"')]) { // microformat of another video
    assert.deepEqual(await meta(page, oembed('From oEmbed')), {}, page.slice(page.indexOf('microformat'), page.indexOf('microformat') + 90));
  }
});

test('an explicitly empty description is kept as "cannot tell" (stored text stays)', async () => {
  const page = PAGE.replace(/"shortDescription":".*?","thumbnail"/, () => '"shortDescription":"","thumbnail"');
  assert.deepEqual(await meta(page), { title: NEW_TITLE });
});

test('the read budget stops after 3 empty reads in a row, or when the time is spent', () => {
  let t = 0;
  const b = youtube.readBudget({ ms: 1000, misses: 3, now: () => t });
  b.record(false); b.record(false); b.record(true); b.record(false); b.record(false);
  assert.equal(b.open(), true, 'a read in between resets the count');
  b.record(false);
  assert.equal(b.open(), false);
  const c = youtube.readBudget({ ms: 1000, misses: 3, now: () => t });
  t = 999; assert.equal(c.open(), true);
  t = 1000; assert.equal(c.open(), false);
});

/**
 * Run the real sync on a copy of the site whose films.json holds old films outside the feed (`extra` more than
 * the first, each unreadable in "down" mode). `keepSeconds: false` stores the film without a length.
 */
function sync(mode, { extra = 0, keepSeconds = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'check-film-meta-'));
  try {
    cpSync(SITE, root, { recursive: true, filter: (p) => !/[\\/](\.git|\.deploy|\.live|\.audit|\.claude|play|node_modules|press[\\/]files)$/.test(p) });
    const db = join(root, 'assets', 'media', 'ambience', 'films', 'films.json');
    const films = JSON.parse(readFileSync(db, 'utf8')).films;
    const [feed, old] = [films[0], films[1]];
    // the fixture's video id stands in for the old film, with its thumbnails
    const ids = [ID, ...Array.from({ length: extra }, (_, i) => `ZZZZZZZZZZ${i}`)];
    const olds = ids.map((id, i) => {
      for (const size of ['640.webp', '1280.webp', 'og.jpg']) {
        const from = join(dirname(db), `${old.id}-${size}`);
        if (existsSync(from)) cpSync(from, join(dirname(db), `${id}-${size}`));
      }
      const stored = { ...old, id, title: i ? `Other Title ${i}, 3 Hours` : 'Old Title, 3 Hours', description: 'Old description.',
        slug: i ? `other-title-${i}` : 'old-title', published: `2020-01-0${i + 1}` };
      delete stored.displayTitle;
      if (!keepSeconds) delete stored.seconds;
      return stored;
    });
    // "unlistedfirst": the public film is read LAST (the loop follows the file order)
    writeFileSync(db, JSON.stringify({ films: [feed, ...(mode === 'unlistedfirst' || mode === 'gonelast' ?[...olds.slice(1), olds[0]] : olds)] }, null, 2));
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'tools', 'fixtures', 'film-meta-stub.mjs')).href, join(root, 'tools', 'sync-ambience.mjs')],
      { encoding: 'utf8', timeout: 60000, env: { ...process.env, META_MODE: mode, META_FEED_ID: feed.id } });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return {
      out: r.stdout,
      film: JSON.parse(readFileSync(db, 'utf8')).films.find((f) => f.id === ID),
      page: existsSync(join(root, 'ambience', 'old-title', 'index.html')) ? readFileSync(join(root, 'ambience', 'old-title', 'index.html'), 'utf8') : '',
    };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('sync-ambience re-reads a film outside the feed and keeps its slug', () => {
  const { film, page, out } = sync('page');
  assert.equal(film.title, NEW_TITLE);
  assert.equal(film.description, NEW_DESC);
  assert.equal(film.slug, 'old-title');
  assert.match(page, /New Title/);
  assert.match(out, /new title for AAAAAAAAAAA/);
  assert.doesNotMatch(out, /could not read/);
});

test('sync-ambience keeps the stored text when the fetch fails, and says so', () => {
  const { film, out } = sync('down');
  assert.equal(film.title, 'Old Title, 3 Hours');
  assert.equal(film.description, 'Old description.');
  assert.match(out, /::warning::sync-ambience: could not read .* 1 film\(s\).*AAAAAAAAAAA/);
});

test('a retitle that drops the length from the title keeps the length (it was only in the title)', () => {
  const { film, page } = sync('notitlehours', { keepSeconds: false });
  assert.equal(film.title, 'New Title | Rain & Fire'); // no hours in the new title ...
  assert.equal(film.seconds, 10800); // ... but the old title's "3 Hours" was pinned before the swap
  assert.match(page, /PT3H0M0S/);
});

test('a retitle to the title of another film is refused; nothing is pinned for a title that did not change', () => {
  const { film, out } = sync('sametitle', { keepSeconds: false });
  assert.equal(film.title, 'Old Title, 3 Hours');
  assert.equal(film.description, NEW_DESC); // the description is still taken
  assert.equal(film.seconds, undefined);
  assert.match(out, /would get the title of another film/);
});

test('filmMeta never asks oEmbed, whatever it would answer', async () => {
  const seen = [];
  const r = await youtube.filmMeta(ID, CH, { fetch: async (url) => { seen.push(url); return url.includes('/oembed') ? new Response(oembed('From oEmbed')) : new Response('', { status: 429 }); } });
  assert.deepEqual(r, {});
  assert.deepEqual(seen.filter((u) => u.includes('oembed')), []);
});

test('sync-ambience stops reading after 3 unreadable films in a row and names the rest', () => {
  const { out } = sync('down', { extra: 4 });
  const warn = out.split('\n').find((l) => l.startsWith('::warning::')) || '';
  assert.match(warn, /5 film\(s\)/);
  for (const id of ['AAAAAAAAAAA', 'ZZZZZZZZZZ0', 'ZZZZZZZZZZ1', 'ZZZZZZZZZZ2', 'ZZZZZZZZZZ3']) assert.ok(warn.includes(id), id);
  assert.equal((out.match(/watch-request (AAAAAAAAAAA|ZZZZZZZZZZ\d)/g) || []).length, 3, 'only 3 reads were tried');
});

test('unlisted films that were read are not misses: a public film behind four of them is still read', () => {
  const { film, out } = sync('unlistedfirst', { extra: 4 });
  assert.equal(film.title, NEW_TITLE);
  assert.match(out, /ZZZZZZZZZZ3 is unlisted or private on its page/);
  assert.ok(out.indexOf('watch-request AAAAAAAAAAA') > out.indexOf('watch-request ZZZZZZZZZZ3'), 'the public film is read last');
  assert.doesNotMatch(out, /::warning::/);
});

test('three failed watch reads in a row do not stop the removal check of a film that is gone', () => {
  const { out } = sync('gonelast', { extra: 4 });
  assert.match(out, /AAAAAAAAAAA is no longer public; removing it/); // the oldest, checked after 3 failed reads
  assert.equal((out.match(/watch-request (AAAAAAAAAAA|ZZZZZZZZZZ\d)/g) || []).length, 3, `the reads still stopped after 3: ${out}`);
});

test('filmMeta says which it was: failed, or read and not public', async () => {
  const pub = (await meta(PAGE)).state;
  const unl = (await meta(PAGE.replace('"isUnlisted":false', '"isUnlisted":true'))).state;
  const priv = (await meta(PAGE.replace(/"isPrivate":\w+/, '"isPrivate":true'))).state;
  assert.deepEqual([pub, unl, priv, (await meta('')).state, (await meta('<html>no data</html>')).state], ['ok', 'notpublic', 'notpublic', 'failed', 'failed']);
});

test('a title that states another length is not overridden by the old length', () => {
  const { film } = sync('corrected', { keepSeconds: false });
  assert.match(film.title, /2 Hours/);
  assert.equal(film.seconds, undefined);
});

test('a title read without a description is named in a warning', () => {
  const { film, out } = sync('nodesc');
  assert.equal(film.title, NEW_TITLE);
  assert.equal(film.description, 'Old description.');
  assert.match(out, /::warning::sync-ambience: read the title but no description of 1 film\(s\).*AAAAAAAAAAA/);
});

test('no request runs past the total budget: a hanging read is cut at the time left, and is not "gone"', async () => {
  const hang = (_u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('aborted'))));
  const t0 = Date.now();
  assert.deepEqual(await youtube.filmMeta(ID, CH, { fetch: hang, timeoutMs: 40 }), {});
  const real = globalThis.fetch;
  globalThis.fetch = hang;
  try { assert.equal(await youtube.isGone(ID, { timeoutMs: 40 }), false); } finally { globalThis.fetch = real; }
  assert.ok(Date.now() - t0 < 3000);
  let t = 0;
  const b = youtube.readBudget({ ms: 1000, now: () => t });
  t = 900; assert.equal(b.left(), 100);
  t = 5000; assert.equal(b.left(), 0);
});

test('a film the feed names but the duplicate filter refuses is not re-read', () => {
  const { film, out } = sync('dup');
  assert.equal(film.title, 'Old Title, 3 Hours');
  assert.doesNotMatch(out, /new title/);
});
