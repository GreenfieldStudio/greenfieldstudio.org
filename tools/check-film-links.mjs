#!/usr/bin/env node
/**
 * check-film-links.mjs — every generated film page carries ONE onward link to its world's page
 * (Cabin films → /licensing/, reef films → /wallpapers/#reef, castle films → /wallpapers/#castle), and
 * only to a page and an anchor that exist. The licensing page lists every Cabin film.
 *
 *   node tools/check-film-links.mjs
 *
 * No network, nothing written.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as lib from './lib/film-pages.mjs';
import { renderFilmPage, worldLink, WORLD_LINKS } from './lib/film-pages.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const db = JSON.parse(readFileSync(join(ROOT, 'assets/media/ambience/films/films.json'), 'utf8'));
const films = db.films.filter((f) => f.slug);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const arrows = (html) => [...html.matchAll(/<a class="link-arrow" href="([^"]*)">([^<]*)<\/a>/g)].map((m) => ({ href: m[1], text: m[2] }));
// the film page lives at /ambience/<slug>/, so '../../x/' is /x/
const target = (href) => { const [p, hash] = href.split('#'); return { file: join(ROOT, p.replace(/^(\.\.\/)+/, ''), 'index.html'), hash }; };

test('there are film pages to check', () => assert.ok(films.length >= 9, `only ${films.length} films`));

test('every film in films.json gets exactly one world link, besides the two "all films" links', () => {
  for (const f of films) {
    const html = renderFilmPage(f, [], undefined);
    const extra = arrows(html).filter((a) => a.href !== '../');
    assert.equal(extra.length, worldLink(f) ? 1 : 0, `${f.slug}: ${JSON.stringify(extra)}`);
  }
});

test('the world of each live film is the expected one (fixture of the 11 films on main)', () => {
  const want = {
    'cozy-halloween-cabin-ambience': 'cabin', 'cozy-halloween-cabin-sleep': 'cabin', 'christmas-cabin-ambience': 'cabin',
    'coral-reef-aquarium': 'reef', 'sunlit-coral-reef': 'reef', 'moonlit-aquarium': 'reef', 'haunted-coral-reef': 'reef',
    'clownfish-hideaway-anemone-aquarium': 'reef', '8-hours-coral-reef-at-night-for-sleep': 'reef',
    'dragon-over-the-enchanted-castle': 'castle', 'castle-at-night-for-sleep': 'castle',
  };
  for (const f of films) if (want[f.slug]) assert.equal(worldLink(f)?.world, want[f.slug], f.slug);
});

test('a film of no known world gets no extra link', () => {
  const f = { id: 'abcdefghijk', slug: 'meadow-at-dawn', title: 'Meadow at Dawn 4K | 1 Hour (No Music)', published: '2026-11-01', seconds: 3600, description: 'A meadow.' };
  assert.equal(worldLink(f), null);
  assert.ok(!/wallpapers\/|licensing\//.test(renderFilmPage(f, [], undefined).split('<footer')[0]));
});

test('a title that names two worlds gets no link (never a wrong licence or wallpaper pitch)', () => {
  for (const title of ['Cabin Window Over the Coral Reef 4K', 'Haunted Castle Cabin 4K', 'Castle Aquarium 4K']) {
    const f = { id: 'abcdefghijk', slug: 'x', title, published: '2026-11-01', description: 'A film.' };
    assert.equal(worldLink(f), null, title);
    assert.ok(!/wallpapers\/|licensing\//.test(renderFilmPage(f, [], undefined).split('<footer')[0]), title);
  }
});

test('the link is the same with a repeat-check entry on the film', () => {
  const f = films.find((x) => worldLink(x)?.world === 'cabin');
  assert.ok(renderFilmPage(f, [], { repeatCheck: '2026-10-01' }).includes(`<a class="link-arrow" href="${worldLink(f).href}">`));
});

test('every link target is a page on this site and every anchor in it exists', () => {
  for (const w of WORLD_LINKS) {
    const { file, hash } = target(w.href);
    assert.ok(existsSync(file), `${w.world}: ${w.href} -> ${file} does not exist`);
    if (hash) assert.ok(new RegExp(`id="${hash}"`).test(readFileSync(file, 'utf8')), `${w.world}: no id="${hash}" in ${file}`);
  }
});

test('link text makes no loop claim, names no store that is not live, and says "coming" for a wallpaper that is not out', () => {
  for (const w of WORLD_LINKS) {
    assert.ok(!/loop|repeat|itch|gumroad/i.test(w.text), w.text);
    if (w.href.includes('wallpapers')) assert.match(w.text, /coming/);
  }
});

test('the committed film pages match the generator (a stale page fails here, not only in sync-ambience --check)', () => {
  for (const f of films) {
    const p = join(ROOT, 'ambience', f.slug, 'index.html');
    const w = worldLink(f);
    const html = readFileSync(p, 'utf8');
    if (w) assert.equal(html.split(`<a class="link-arrow" href="${w.href}">${w.text}</a>`).length - 1, 1, `${f.slug}: page lacks the link ${w.href} once, with its text`);
    else assert.ok(!/href="\.\.\/\.\.\/(?:wallpapers|licensing)\/"/.test(html.split('<footer')[0]), f.slug);
  }
});

test('the licensing page lists every Cabin film, with a link to its page', () => {
  const lic = readFileSync(join(ROOT, 'licensing/index.html'), 'utf8');
  const cabin = films.filter((f) => worldLink(f)?.world === 'cabin');
  assert.ok(cabin.length >= 3, `cabin films: ${cabin.map((f) => f.slug)}`);
  for (const f of cabin) assert.ok(lic.includes(`<a class="link-arrow" href="../ambience/${f.slug}/">`), `licensing page does not list ${f.slug}`);
});

// ── the live scene (ambience/live/, WR-1272) ──────────────────────────────────
const TRY = '<a class="btn btn--lg" href="../live/rain-window/">Try it live: rain window</a>';

test('exactly the two cabin pages the scene package names carry one "Try it live" link, with no tracking', () => {
  const have = films.filter((f) => readFileSync(join(ROOT, 'ambience', f.slug, 'index.html'), 'utf8').includes('Try it live')).map((f) => f.slug).sort();
  assert.deepEqual(have, ['cozy-halloween-cabin-ambience', 'cozy-halloween-cabin-sleep']);
  for (const slug of have) assert.equal(readFileSync(join(ROOT, 'ambience', slug, 'index.html'), 'utf8').split(TRY).length - 1, 1, slug);
});

test('syncFilmPages writes that link itself, so the daily refresh keeps it', () => {
  const problems = lib.syncFilmPages({ site: ROOT, db, cfgFile: join(ROOT, 'tools', 'film-pages.json'), check: true });
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(lib.liveScenesBySlug(ROOT)).sort(), ['cozy-halloween-cabin-ambience', 'cozy-halloween-cabin-sleep']);
});

test('no link without the package or its scene page; a broken links.json fails loudly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'live-'));
  try {
    assert.deepEqual(lib.liveScenesBySlug(dir), {});
    mkdirSync(join(dir, 'ambience', 'live', 'rain-window'), { recursive: true });
    const links = join(dir, 'ambience', 'live', 'links.json');
    writeFileSync(links, JSON.stringify({ scenes: { 'rain-window': { film: { slug: 'a' } } } }));
    assert.deepEqual(lib.liveScenesBySlug(dir), {}, 'a scene with no page');
    writeFileSync(join(dir, 'ambience', 'live', 'rain-window', 'index.html'), '<!doctype html>');
    assert.deepEqual(lib.liveScenesBySlug(dir), { a: 'rain-window' });
    writeFileSync(links, '{ not json');
    assert.throws(() => lib.liveScenesBySlug(dir), SyntaxError);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a live page marked noindex is not in the sitemap, and the footer links the hub', () => {
  const sitemap = readFileSync(join(ROOT, 'sitemap.xml'), 'utf8');
  for (const p of ['ambience/live/', 'ambience/live/rain-window/', 'ambience/live/candlelit-study/']) {
    const noindex = /<meta name="robots" content="[^"]*noindex/.test(readFileSync(join(ROOT, p, 'index.html'), 'utf8'));
    if (noindex) assert.ok(!sitemap.includes(`<loc>https://greenfieldstudio.org/${p}</loc>`), `${p} is noindex but listed in the sitemap`);
  }
  assert.ok(readFileSync(join(ROOT, 'index.html'), 'utf8').includes('<a href="ambience/live/">Live scenes</a>'), 'home footer');
});

test('the study scene goes on when shared/funnel.js did not load, and mounts its card when it did', () => {
  const src = readFileSync(join(ROOT, 'ambience/live/candlelit-study/scene.js'), 'utf8');
  const call = src.split('\n').find((l) => l.startsWith('window.WAFunnel'));
  assert.ok(call, 'scene.js mounts the funnel card at top level');
  const run = new Function('window', 'document', call);
  const doc = { getElementById: (id) => id };
  // a throw here would stop the module before run(): the loading words would stand for ever
  assert.doesNotThrow(() => run({}, doc));
  const mounted = [];
  run({ WAFunnel: { mount: (...a) => mounted.push(a) } }, doc);
  assert.deepEqual(mounted.map((a) => a.slice(0, 2)), [['card', 'candlelit-study']]);
});

// the study's loading guard (WR-1895), run as the browser runs it, on a fake page and a fake second timer
function loadGuard() {
  const msg = { textContent: '' }, winOn = {}, canvasOn = {};
  let tick = () => {};
  const canvas = { addEventListener: (k, f) => { canvasOn[k] = f; } };
  const document = { hidden: false, getElementById: (id) => (id === 'scene' ? canvas : { getElementsByClassName: () => [msg] }) };
  const window = { document, location: { origin: 'https://example.test' }, addEventListener: (k, f) => { winOn[k] = f; },
    setInterval: (f) => { tick = f; return 1; }, clearInterval: () => {} };
  runInNewContext(readFileSync(join(ROOT, 'ambience/live/candlelit-study/loadguard.js'), 'utf8'), { window });
  return {
    msg, canvasOn,
    failedScript: (path) => winOn.error({ target: { src: `https://example.test/ambience/live/${path}` } }),
    health: (h) => { window.WA = { health: () => ({ firstFrameMs: null, errors: [], gated: false, running: true, ...h }) }; },
    seconds: (n) => { for (let i = 0; i < n; i++) tick(); },
  };
}

test('a blocked shared/funnel.js, which the study runs without, is not reported as a picture that did not load', () => {
  const g = loadGuard();
  g.failedScript('shared/funnel.js');
  assert.equal(g.msg.textContent, '');
  g.health();
  g.seconds(30);
  assert.match(g.msg.textContent, /Still building/);
  for (const needed of ['candlelit-study/scene.js', 'shared/core.js']) {
    const f = loadGuard();
    f.failedScript(needed);
    assert.match(f.msg.textContent, /did not load/, needed);
  }
});

test('while the study\'s graphics context is lost, the runtime\'s own words stay', () => {
  const g = loadGuard();
  g.health();
  g.seconds(31);
  g.canvasOn.webglcontextlost();
  g.msg.textContent = 'the runtime\'s words';
  g.health({ running: false });
  g.seconds(60);
  assert.equal(g.msg.textContent, 'the runtime\'s words');
  g.canvasOn.webglcontextrestored({ stopImmediatePropagation: () => assert.fail('one loss is rebuilt') });
  g.health();
  g.msg.textContent = '';
  g.seconds(1);
  assert.match(g.msg.textContent, /Still building/);
  // a second loss before the first picture is still said, and not rebuilt
  g.canvasOn.webglcontextlost();
  g.health({ running: false });
  g.seconds(1);
  assert.match(g.msg.textContent, /stopped twice/);
  let stopped = false;
  g.canvasOn.webglcontextrestored({ stopImmediatePropagation: () => { stopped = true; } });
  assert.ok(stopped);
});

test('the privacy page and its sitemap date are not older than its live-scene line', () => {
  const page = readFileSync(join(ROOT, 'privacy/index.html'), 'utf8');
  if (!page.includes('../ambience/live/')) return;
  assert.ok(page.includes('sound-mix sliders'), 'only the mix sliders are stored, not the volume slider');
  const updated = (/<b>last updated (\d{4}-\d{2}-\d{2})<\/b>/.exec(page) || [])[1];
  const lastmod = (/<loc>https:\/\/greenfieldstudio\.org\/privacy\/<\/loc><lastmod>([^<]+)</.exec(readFileSync(join(ROOT, 'sitemap.xml'), 'utf8')) || [])[1];
  assert.ok(updated >= '2026-12-01', `page says last updated ${updated}`);
  assert.ok(lastmod >= updated, `sitemap lastmod ${lastmod} is older than the page date ${updated}`);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n${e.stack || e}`); }
}
console.log(failed ? `\n${failed} of ${tests.length} failed.` : `\nall ${tests.length} passed.`);
process.exit(failed ? 1 : 0);
