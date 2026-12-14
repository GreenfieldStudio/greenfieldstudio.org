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
    assert.deepEqual(await meta(page, undefined), {});
    assert.deepEqual(await meta(page, new Error('offline')), {});
    assert.deepEqual(await meta(page, '<html>no</html>'), {});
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

test('without the watch page the title comes from oEmbed, from our channel only', async () => {
  assert.deepEqual(await meta(undefined, oembed('From oEmbed')), { title: 'From oEmbed' });
  assert.deepEqual(await meta(undefined, oembed('From oEmbed', 'https://www.youtube.com/@Someone')), {});
  assert.deepEqual(await meta(undefined, oembed('')), {});
});

/** Run the real sync on a copy of the site whose films.json holds one old film (outside the feed). */
function sync(mode) {
  const root = mkdtempSync(join(tmpdir(), 'check-film-meta-'));
  try {
    cpSync(SITE, root, { recursive: true, filter: (p) => !/[\\/](\.git|\.deploy|\.live|\.audit|\.claude|play|node_modules|press[\\/]files)$/.test(p) });
    const db = join(root, 'assets', 'media', 'ambience', 'films', 'films.json');
    const films = JSON.parse(readFileSync(db, 'utf8')).films;
    const [feed, old] = [films[0], films[1]];
    // the fixture's video id stands in for the old film, with its thumbnails
    for (const size of ['640.webp', '1280.webp', 'og.jpg']) {
      const from = join(dirname(db), `${old.id}-${size}`);
      if (existsSync(from)) cpSync(from, join(dirname(db), `${ID}-${size}`));
    }
    const stored = { ...old, id: ID, title: 'Old Title, 3 Hours', description: 'Old description.', slug: 'old-title', published: '2020-01-01' };
    delete stored.displayTitle;
    writeFileSync(db, JSON.stringify({ films: [feed, stored] }, null, 2));
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'tools', 'fixtures', 'film-meta-stub.mjs')).href, join(root, 'tools', 'sync-ambience.mjs')],
      { encoding: 'utf8', timeout: 60000, env: { ...process.env, META_MODE: mode, META_FEED_ID: feed.id } });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return {
      out: r.stdout,
      film: JSON.parse(readFileSync(db, 'utf8')).films.find((f) => f.id === ID),
      page: readFileSync(join(root, 'ambience', 'old-title', 'index.html'), 'utf8'),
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

test('a film the feed names but the duplicate filter refuses is not re-read', () => {
  const { film, out } = sync('dup');
  assert.equal(film.title, 'Old Title, 3 Hours');
  assert.doesNotMatch(out, /new title/);
});
