#!/usr/bin/env node
/**
 * check-film-claims.mjs — a film page may claim "No Loops" only for a film with a film_gate PASS row.
 *
 *   node tools/check-film-claims.mjs
 *
 * Studio rule (FILM-CLAIMS-REGISTER.md, rung L2): "No Loops" needs film_gate.py exit 0 on the exact
 * master (audio AND visual evidence), not the audio repeat check alone. tools/film-gate-pass.json lists
 * the film ids that have such a PASS row in the register; every active entry of tools/film-pages.json
 * must be on that list. No network, nothing written.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderFilmPage, gateCfg, passIdsNear, ownText, firstLine } from './lib/film-pages.mjs';

const read = (n) => JSON.parse(readFileSync(fileURLToPath(new URL(n, import.meta.url)), 'utf8'));
const cfg = read('./film-pages.json');
const pass = new Set(read('./film-gate-pass.json').pass);
const active = Object.keys(cfg).filter((k) => !k.startsWith('_'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('every active film-pages.json entry has a film_gate PASS id', () => {
  const bad = active.filter((id) => !pass.has(id));
  assert.deepEqual(bad, [], `film-pages.json gives "loops: none" to ${bad.join(', ')} without a PASS row in KNOWLEDGE/FILM-CLAIMS-REGISTER.md (add the row and the id to tools/film-gate-pass.json first)`);
});

test('every PASS id is a real 11-character YouTube id', () => {
  for (const id of pass) assert.match(id, /^[A-Za-z0-9_-]{11}$/);
});

const film = { id: 'abcdefghijk', slug: 'x', title: 'Rain Cabin 3 Hours (No Loops)', published: '2026-10-01', seconds: 10800,
  description: 'Rain on the roof. No loops, so nothing repeats.\n\nNo music, no loops.' };

test('a page without a repeatCheck entry shows no loop claim', () => {
  const html = renderFilmPage(film, [], undefined);
  assert.ok(!/<dt>loops<\/dt>/.test(html));
  assert.ok(!/repeat check passed/.test(html));
  assert.ok(!/no loops/i.test(html.replace(/<!--[\s\S]*?-->/g, '')));
});

test('gateCfg drops a repeatCheck entry that is not on the PASS list, so the page has no claim', () => {
  const cfg = gateCfg({ [film.id]: { repeatCheck: '2026-10-01' } }, new Set());
  assert.deepEqual(cfg, {});
  const html = renderFilmPage(film, [], cfg[film.id]);
  assert.ok(!/<dt>loops<\/dt>/.test(html) && !/repeat check passed/.test(html));
});

test('gateCfg keeps the entry of a PASS film, and the page shows loops: none', () => {
  const cfg = gateCfg({ [film.id]: { repeatCheck: '2026-10-01' } }, new Set([film.id]));
  assert.ok(/<dt>loops<\/dt>/.test(renderFilmPage(film, [], cfg[film.id])));
});

test('sync-ambience reads film-pages.json only through gateCfg (index cards and film pages must agree)', () => {
  const src = readFileSync(fileURLToPath(new URL('./sync-ambience.mjs', import.meta.url)), 'utf8');
  const line = src.split('\n').find((l) => /^const cfg = /.test(l));
  assert.ok(line && /gateCfg\(/.test(line) && /passIdsNear\(/.test(line), `sync-ambience.mjs: ${line}`);
});

test('passIdsNear reads film-gate-pass.json next to the config', () => {
  assert.deepEqual([...passIdsNear(fileURLToPath(new URL('./film-pages.json', import.meta.url)))], [...pass]);
});

const page = (n) => readFileSync(fileURLToPath(new URL(`../${n}`, import.meta.url)), 'utf8');
const NO_MUSIC = /no music|music(?: in the films)?<\/dt><dd>none/i;
// evidence of a blanket claim is a whole-film statement: "no music in the first hour" is not one
const WHOLE = /\bno music\b(?!\s+(?:in|during|until|for|before|after|at)\b)|music(?: in the films)?<\/dt><dd>none/i;

// A blanket sentence is allowed only if it holds for every listed film (FILM-CLAIMS-REGISTER.md, rule 1). The
// Snowy Castle film (OqrXncgG1eo) has "No Music" BLOCKED, and its own text does not say it.
test('no shared or site-wide sentence says "no music" while a listed film does not', () => {
  const films = read('../assets/media/ambience/films/films.json').films;
  if (films.every((f) => WHOLE.test(ownText(f)))) return;
  const strip = page('tools/sync-chrome.mjs').split('\n').filter((l) => l.includes('watch-strip-text'));
  assert.ok(strip.length === 1 && !NO_MUSIC.test(strip[0]), `sync-chrome watch strip: ${strip}`);
  for (const n of ['index.html', 'ambience/index.html']) {
    // generated film lists speak per film; "world 1" is the Coral Reef card, and every reef film has no music
    const hand = page(n).replace(/<!-- (films|films-ld|upcoming):start -->[\s\S]*?<!-- \1:end -->/g, '');
    const bad = hand.split('\n').filter((l) => NO_MUSIC.test(l) && !l.includes('class="anno">world 1 ·'));
    assert.deepEqual(bad.map((l) => l.trim()), [], `${n} covers every film with "no music"`);
  }
});

test('licensing says "no music" only about the Cabin films', () => {
  const bad = page('licensing/index.html').split('\n').filter((l) => /no music/i.test(l) && !/cabin/i.test(l) && !l.includes('watch-strip-text'));
  assert.deepEqual(bad.map((l) => l.trim()), []);
});

const pointing = { id: 'abcdefghijk', slug: 'x', title: 'Winter Castle 3 Hours', published: '2026-12-01', seconds: 10800,
  description: 'Snow on a castle.\n\nA river runs in the valley below. Also from the studio, linked below: another film. Model credits are at the end of this description.\n\n- the full list is in the description\n- a bell\n\nLinked below, in this order: two films.\n\nCredits\n3D models (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/):\n- "A" by B - https://example.com/a' };

test('a film page drops sentences that point at the description, and keeps the rest', () => {
  const html = renderFilmPage(pointing, []);
  assert.ok(!/linked below|this description|in the description|in this order/i.test(html), 'a pointing sentence is still on the page');
  assert.ok(html.includes('<p>A river runs in the valley below.</p>'), 'a plain "below" sentence was lost');
  assert.ok(html.includes('<li>a bell</li>'));
  assert.ok(!/<p><\/p>/.test(html), 'an emptied line left an empty paragraph');
});

test('a film with a Credits heading links to them on YouTube and prints no credit names', () => {
  const html = renderFilmPage(pointing, []);
  assert.ok(html.includes('<p>Credits for this film are in <a href="https://www.youtube.com/watch?v=abcdefghijk" rel="noopener">its description on YouTube</a>.</p>'), 'no credits link');
  assert.ok(!html.includes('3D models'));
  assert.ok(!renderFilmPage(film, []).includes('Credits for this film'), 'a film without credits got the link');
});

test('a first paragraph that is only a pointer falls back to the film name, on the page and in the hub data', () => {
  const f = { ...pointing, description: 'Links are below.' };
  assert.ok(renderFilmPage(f, []).includes('<p class="lede">Winter Castle 3 Hours</p>'));
  assert.equal(firstLine(f, true), 'Winter Castle 3 Hours');
});

test('a sentence that only looks like a pointer is film copy and stays', () => {
  for (const s of ['A river passes below the bridge and links two lakes.', 'The paths link the lake below.', 'The streams link below the old bridge.', 'See the reeds in the description of the lake.', 'Mist hangs below, and the lights are listed in the old log.']) {
    const f = { ...pointing, description: `${s}\n\n${s}\n\nSecond paragraph.` };
    const html = renderFilmPage(f, []);
    assert.ok(html.includes(`<p class="lede">${s}</p>`) || html.includes(s), `lost: ${s}`);
    assert.ok(html.includes(`<p>${s}</p>`), `lost from the body: ${s}`);
    assert.equal(firstLine(f, false), s);
  }
});

test('a list whose introduction is dropped goes with it, also in the next block', () => {
  for (const sep of ['\n', '\n\n']) {
    const f = { ...pointing, description: `Snow on a castle.\n\nLinked below:${sep}- Castle Night\n- Christmas Cabin\n\nThe fire crackles.` };
    const html = renderFilmPage(f, []);
    assert.ok(!/Castle Night|Christmas Cabin|Linked below/.test(html), `an orphan list is left (separator ${JSON.stringify(sep)})`);
    assert.ok(html.includes('<p>The fire crackles.</p>'));
  }
  const f = { ...pointing, description: 'Snow on a castle.\n\nWhat you hear:\n- a bell\n- an owl' };
  assert.ok(renderFilmPage(f, []).includes('<li>a bell</li>'), 'a list under a kept introduction was lost');
});

test('a pointer to another film is no evidence that THIS film says "no music"', () => {
  const f = { ...pointing, description: 'Snow on a castle.\n\nLinked below: the Christmas Cabin film, with no music.' };
  assert.ok(!NO_MUSIC.test(ownText(f)), 'the cross-reference counts as this film\'s own claim');
  assert.ok(NO_MUSIC.test(ownText({ ...pointing, description: 'Snow on a castle. No music.' })));
});

test('credit names without a link are never printed either', () => {
  const f = { ...pointing, description: 'Snow on a castle.\n\nThe fire crackles.\n\nCredits\n- Owl model by Studio A\n- Bell by Studio B\n\nMore text after credits.' };
  const html = renderFilmPage(f, []);
  assert.ok(!/Studio A|Studio B|Owl model/.test(html), 'a credit line is on the page');
  assert.ok(html.includes('Credits for this film are in'));
  assert.ok(html.includes('<p>The fire crackles.</p>'));
});

test('a Credits heading in the first block, and chapters after the credits, are handled', () => {
  const f = { ...pointing, description: 'Snow on a castle.\nCredits\n- Owl model by Studio A\n\n0:00 Start\n1:00 Middle\n2:00 End' };
  const html = renderFilmPage(f, []);
  assert.ok(!/Studio A|Owl model/.test(html), 'a credit line is on the page');
  assert.ok(html.includes('Credits for this film are in'));
  assert.ok(html.includes('1:00') && html.includes('Middle'), 'the chapters after the credits were lost');
  assert.equal(firstLine(f, false), 'Snow on a castle.');
});

test('other pointer wordings go, a sentence after a closing bracket stays, and a worded Credits heading counts', () => {
  const f = { ...pointing, description: 'Snow on a castle.\n\nFull credits are below. The other films are listed below. The valley below is white.\n\nSnow falls (links below.) The fire crackles.\n\nModel credits (CC BY 4.0):\n- "A" by B - https://example.com/a' };
  const html = renderFilmPage(f, []);
  assert.ok(html.includes('<p>The valley below is white.</p>'), 'credits/listed pointers are still on the page');
  assert.ok(html.includes('<p>The fire crackles.</p>'), 'the sentence after the bracket was lost');
  assert.ok(html.includes('Credits for this film are in'), 'a worded Credits heading got no link');
});

test('Codex round 3 shapes: prose after credits stays, a pointer line keeps the line before it, an intro ending the first block drops its list, a partial "no music" is no evidence', () => {
  const a = renderFilmPage({ ...pointing, description: 'Snow on a castle.\n\nCredits\n- Owl model by Studio A\n\nThe picture dims after the first hour.' }, []);
  assert.ok(a.includes('The picture dims after the first hour.') && !/Studio A/.test(a), 'prose after the credits was lost');
  assert.equal(firstLine({ ...pointing, description: 'Snow falls over the castle\nLinks below.' }, false), 'Snow falls over the castle');
  const b = renderFilmPage({ ...pointing, description: 'Snow falls over the castle\nLinks below.\n\nIt is quiet.' }, []);
  assert.ok(b.includes('Snow falls over the castle'), 'the summary line was swallowed');
  const c = renderFilmPage({ ...pointing, description: 'Snow falls over the castle. Linked below:\n\n- Castle Night\n- Christmas Cabin\n\nIt is quiet.' }, []);
  assert.ok(!/<li>Castle Night/.test(c), 'an orphan list stayed');
  assert.ok(!WHOLE.test('There is no music in the first hour. The score starts at 1:00:00.') && WHOLE.test('No music. Just rain.'));
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n${e.stack || e}`); }
}
console.log(failed ? `\n${failed} of ${tests.length} failed.` : `\nall ${tests.length} passed.`);
process.exit(failed ? 1 : 0);
