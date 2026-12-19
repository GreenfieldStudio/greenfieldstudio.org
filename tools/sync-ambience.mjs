#!/usr/bin/env node
/**
 * sync-ambience.mjs — list Greenfield Ambience's public films on /ambience/.
 *
 *   node tools/sync-ambience.mjs            # read the channel's public feed, then rewrite the page
 *   node tools/sync-ambience.mjs --offline  # rewrite the page from assets/media/ambience/films/films.json only
 *   node tools/sync-ambience.mjs --check    # offline; exit 1 if the page differs from films.json (the audit runs this)
 *
 * Reads the channel's public Atom feed (no API key; it lists public videos only, so an unlisted or
 * processing upload stays off the site by itself), self-hosts each film's thumbnail as WebP (so the
 * page requests nothing from YouTube until a film is played), reads its length from the watch page,
 * and records all of it in films.json. Then it rewrites the block between `<!-- films:start -->` /
 * `<!-- films:end -->` in ambience/index.html and the VideoObject data between
 * `<!-- films-ld:start -->` / `-end -->`, and the planned films of tools/upcoming-films.json between
 * `<!-- upcoming:start -->` / `-end -->` (each until its go-live time). The daily GitHub Action (.github/workflows/videos.yml)
 * runs this, so a film shows up on the site by itself; run it by hand to see the result sooner.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strictOptions } from './lib/args.mjs';
import { readFeed, dropDuplicateEntries, FeedUnavailableError, feedOutage, refreshThumbSafe, thumbSkipSummary, lengthSeconds, isGone, filmMeta, readBudget, pruneThumbs, esc, clock, matchEol } from './lib/youtube.mjs';
import { displayTitle, ensureSlugs, secondsOf, syncFilmPages, gateCfg, passIdsNear, softenTitle, firstLine, ownText, LOOP_WORDS, HEALTH_WORDS } from './lib/film-pages.mjs';
import { spawnSync } from 'node:child_process';
import { signupSection, privacyBlock, privacyDate } from './signup.mjs';
import { applyCsp } from './lib/csp.mjs';

strictOptions(['offline', 'check']);
const CHECK = process.argv.includes('--check');
const OFFLINE = CHECK || process.argv.includes('--offline');
const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHANNEL_ID = 'UCelrQ1cVscJobF_mzsRv8_w';
const CHANNEL = 'https://www.youtube.com/@Greenfield.Ambience';
const DIR = join(SITE, 'assets', 'media', 'ambience', 'films');
const DB = join(DIR, 'films.json');
const PAGE = join(SITE, 'ambience', 'index.html');
const PRIVACY = join(SITE, 'privacy', 'index.html');
const WALLPAPERS = join(SITE, 'wallpapers', 'index.html');
const CFG = join(SITE, 'tools', 'film-pages.json'); // hand-written: per-film facts a description can't prove (the repeat check)
const UPCOMING = join(SITE, 'tools', 'upcoming-films.json'); // hand-written: planned films with no public video yet

mkdirSync(DIR, { recursive: true });
const db = existsSync(DB) ? JSON.parse(readFileSync(DB, 'utf8')) : { films: [] };
const slugsAdded = ensureSlugs(db); // a film's slug is set once and never changes: it is its page's address

if (!OFFLINE) {
  // A Short on this channel is not a film: this list is the long-form ones.
  // An empty feed is far more likely a bad response than every film having been removed. An unreadable or
  // empty feed ends the run here (exit 75, nothing written): tools/refresh-videos.mjs keeps the lists as they are.
  const inFeed = new Set(); // every id the feed named, also the entries dropped below
  const entries = await readFeed(CHANNEL_ID).then((all) => {
    for (const f of all) inFeed.add(f.id);
    const films = all.filter((f) => !f.short);
    if (!films.length && db.films.length) throw new FeedUnavailableError('the feed listed no films; refusing to empty the page');
    return dropDuplicateEntries(films); // repeated "Live:" placeholders never become pages (WR-121)
  }).catch(feedOutage);

  const skippedThumbs = [];
  let thumbsTried = 0; // films that got as far as the thumbnail step (an untitled entry never does)
  for (const f of entries) {
    const known = db.films.find((k) => k.id === f.id) || {};
    const film = { ...known, ...f };
    delete film.short;
    // a partial feed entry (empty title, description or date) must not blank a film's page: keep what we had
    for (const k of ['title', 'description', 'published']) if (!f[k] && known[k]) film[k] = known[k];
    if (!film.title) { console.log(`sync-ambience: ${f.id} has no title in the feed; skipping it this run`); continue; }
    // thumbnails: the largest YouTube has, self-hosted in two sizes
    // (re-read every run: a changed YouTube thumbnail replaces the files and drops the old share image)
    thumbsTried++;
    const th = await refreshThumbSafe(DIR, f.id, known.thumbSha);
    if (th.failed) { skippedThumbs.push(f.id); continue; } // WR-121: one film's thumbnail problem skips that film this run, never the whole refresh
    if (th.sha) film.thumbSha = th.sha;
    if (th.changed) console.log(`sync-ambience: new thumbnail for ${f.id}`);
    // length: not in the feed. If the watch page can't be read, the card goes up without one and
    // the next run tries again.
    if (!film.seconds) {
      const s = await lengthSeconds(f.id);
      if (s) film.seconds = s;
    }
    db.films = db.films.filter((k) => k.id !== f.id).concat(film);
  }
  thumbSkipSummary(skippedThumbs, thumbsTried); // every film failing is a systemic fault (ffmpeg, CDN): fail loudly, nothing written
  // The feed only reaches back ~15 videos, so a film missing from it is not necessarily gone. Ask
  // YouTube about each one before it leaves the site (made private or deleted); otherwise it stays.
  // A film that stays is re-read too, so a retitle reaches the site; its slug (its address) never changes.
  const unread = [], noDesc = [];
  const budget = readBudget(); // 2 min in all, 3 empty reads in a row: the Shorts refresh and the deploy keep their time
  for (const k of db.films.filter((k) => !entries.some((f) => f.id === k.id))) {
    if (inFeed.has(k.id)) continue; // in the feed but refused above (a duplicate title): don't adopt that title by another route
    // out of time: the film stays with its stored text. This comes BEFORE isGone: with no time left nothing may be
    // read as "gone", and isGone's own request counts against the same total. Misses in a row do not stop isGone
    // (a refused watch page says nothing about oEmbed); they stop only the watch-page reads below.
    if (budget.left() <= 0) { unread.push(k.id); continue; }
    if (await isGone(k.id, { timeoutMs: budget.left() })) { console.log(`sync-ambience: ${k.id} is no longer public; removing it`); db.films = db.films.filter((x) => x.id !== k.id); continue; }
    if (!budget.open()) { unread.push(k.id); continue; } // too many misses in a row, or the time ran out during isGone
    const before = k.seconds ? 0 : secondsOf(k); // the length as the stored title/description state it, if `seconds` is not stored
    const meta = await filmMeta(k.id, { id: CHANNEL_ID, url: CHANNEL }, { timeoutMs: budget.left() });
    // A page that was read and says "unlisted" or "private" is a successful read: no miss, no warning, its own line.
    // Only a failed fetch, or a page without usable videoDetails, is a miss.
    budget.record(meta.state !== 'failed');
    if (meta.state === 'notpublic') { console.log(`sync-ambience: ${k.id} is unlisted or private on its page; kept the stored text`); continue; }
    for (const key of ['title', 'description']) {
      // whitespace at the ends differs between the feed and the watch page: not a change
      if (meta[key] === undefined || meta[key].trim() === String(k[key] || '').trim()) continue;
      if (key === 'title') {
        // the same title as another film would give two identical cards (the feed filter refuses that too)
        if (db.films.some((x) => x !== k && String(x.title).trim().toLowerCase() === meta.title.trim().toLowerCase())) { console.log(`sync-ambience: ${k.id} would get the title of another film; kept its title`); continue; }
      }
      k[key] = meta[key];
      console.log(`sync-ambience: new ${key} for ${k.id}`);
    }
    // An edit must not drop the film's length: without `seconds` it is read from "3 Hours" in the title or the
    // description. Pinned only when the new texts state none; one that states a length (also a corrected one) is the truth.
    if (before && !k.seconds && !secondsOf(k)) k.seconds = before;
    if (meta.title === undefined && meta.description === undefined) unread.push(k.id); // nothing usable: failed or implausible
    else if (meta.description === undefined && k.description) noDesc.push(k.id); // a title came, the description did not: the old text stays
  }
  // cloud runners are sometimes refused the watch page: say so, or stale text looks like a clean run
  if (unread.length) console.log(`::warning::sync-ambience: could not read the title or description of ${unread.length} film(s) outside the feed (or out of time); kept the stored text: ${unread.join(', ')}`);
  if (noDesc.length) console.log(`::warning::sync-ambience: read the title but no description of ${noDesc.length} film(s) outside the feed; kept the stored description: ${noDesc.join(', ')}`);
  pruneThumbs(DIR, [...db.films.map((f) => f.id), 'coming-reef']); // coming-reef-*.webp is the no-film placeholder
  ensureSlugs(db); // a film the feed just brought in has no slug yet: without this its card links to "undefined/"
  db.films.sort((a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : 0));
  writeFileSync(DB, JSON.stringify(db, null, 2) + '\n');
} else if (!CHECK && slugsAdded) {
  writeFileSync(DB, JSON.stringify(db, null, 2) + '\n'); // --offline still records new slugs
}

// Only what the film's own description states: "4K" and the frame rate.
// (ownText: never from a line that links to another film)
const specOf = (f) => {
  const d = ownText(f);
  const out = [];
  if (/3840\s*[×x]\s*2160|\b4K\b/i.test(d)) out.push('4K');
  const fps = /(\d{2,3})\s*(?:fps|frames per second)/i.exec(d);
  if (fps) out.push(`${fps[1]} fps`);
  return out;
};
const length = (s) => (s < 5400 ? `${Math.round(s / 60)} min` : `${String(+(s / 3600).toFixed(1))} h`);
const iso = (s) => `PT${Math.floor(s / 3600)}H${Math.floor((s % 3600) / 60)}M${s % 60}S`;
const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4.5 2.6v10.8l8.8-5.4z" fill="currentColor"/></svg>';

let block;
if (db.films.length) {
  block = `<div class="films${db.films.length === 1 ? ' films--featured' : ''}" style="margin-top:32px">\n${db.films.map((f) => `          <a class="film" href="${f.slug}/">
            <span class="film-media">
              <img src="../assets/media/ambience/films/${f.id}-640.webp" srcset="../assets/media/ambience/films/${f.id}-640.webp 640w, ../assets/media/ambience/films/${f.id}-1280.webp 1280w" sizes="(max-width: 520px) 100vw, (max-width: 860px) 50vw, 380px" width="1280" height="720" loading="lazy" decoding="async" alt="">
              <span class="film-play" aria-hidden="true"><span class="play-disc">${PLAY}</span></span>${secondsOf(f) ? `\n              <span class="film-len">${clock(secondsOf(f))}</span>` : ''}
            </span>
            <h3>${esc(displayTitle(f))}</h3>
            <span class="anno">${[secondsOf(f) ? length(secondsOf(f)) : '', ...specOf(f), 'watch'].filter(Boolean).join(' · ')}</span>
          </a>`).join('\n')}
        </div>`;
} else {
  // nothing public yet: the first film, as it will look on YouTube
  block = `<div class="feature" style="margin-top:32px">
          <div>
            <p class="anno">first film · coming soon</p>
            <h3>Coral Reef Aquarium · 1 hour</h3>
            <p>An hour of calm coral reef in 4K 60fps, with the reef's own soundscape and no music. It's being prepared on YouTube now.</p>
            <div class="btn-row" style="margin-top:20px"><a class="btn" href="${CHANNEL}?sub_confirmation=1" rel="noopener">Subscribe to see it first</a></div>
          </div>
          <figure class="spec">
            <img src="../assets/media/ambience/films/coming-reef-640.webp" srcset="../assets/media/ambience/films/coming-reef-640.webp 640w, ../assets/media/ambience/films/coming-reef-1280.webp 1280w" sizes="(max-width: 860px) 100vw, 620px" width="1280" height="720" loading="lazy" decoding="async" alt="Thumbnail of the first film: a blue tang close up on the reef, titled Coral Reef Ambience, 4K 60 fps, 1 hour, no music">
            <figcaption class="anno">fig. 01a — the first film's thumbnail</figcaption>
          </figure>
        </div>`;
}

// Planned films (tools/upcoming-films.json): text-only "coming soon" entries under the list, no link and no
// video. Each one drops off on the first run after its go-live time; by then the feed lists the real film.
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "Fri Oct 30 · 19:00 GMT+7", in the time zone the entry was written in (so the weekday is computed, never typed)
const when = (live) => {
  const [, sign, hh, mm] = /([+-])(\d{2}):(\d{2})$/.exec(live);
  const off = (sign === '-' ? -1 : 1) * (+hh * 60 + +mm);
  const t = new Date(Date.parse(live) + off * 60000);
  const zone = `GMT${sign}${+hh}${+mm ? `:${mm}` : ''}`;
  return `${DAYS[t.getUTCDay()]} ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()} · ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')} ${zone}`;
};
const upcoming = (existsSync(UPCOMING) ? JSON.parse(readFileSync(UPCOMING, 'utf8')).films || [] : []).filter((u) => {
  if (!u.title || !u.text || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?[+-]\d{2}:\d{2}$/.test(u.live || '')) throw new Error(`upcoming-films.json: "${u.title || '?'}" needs a title, a text and a live time with its offset (2026-10-30T19:00:00+07:00)`);
  const words = [u.title, u.text, ...(u.specs || [])].join('\n');
  // a planned film has no repeat check on record yet, and nothing on the site promises a health effect
  if (LOOP_WORDS.test(words)) throw new Error(`upcoming-films.json: "${u.title}" uses loop or repeat wording; a film without a passing repeat check can't say that`);
  if (HEALTH_WORDS.test(words)) throw new Error(`upcoming-films.json: "${u.title}" makes a health claim`);
  return Date.parse(u.live) > Date.now();
}).sort((a, b) => Date.parse(a.live) - Date.parse(b.live));
const upcomingBlock = upcoming.length ? `<div class="upcoming">
          <p class="fig"><span>fig. 01b</span> <b>coming soon</b></p>
          <div class="upcoming-list">
${upcoming.map((u) => `            <article class="upcoming-item">
              <p class="anno">${esc(when(u.live))}</p>
              <h3>${esc(u.title)}</h3>
              <p>${esc(u.text)}</p>${u.specs?.length ? `\n              <span class="anno">${u.specs.map(esc).join(' · ')}</span>` : ''}
            </article>`).join('\n')}
          </div>
          <p class="upcoming-sub"><a class="link-arrow" href="${CHANNEL}?sub_confirmation=1" rel="noopener">Subscribe on YouTube to see ${upcoming.length === 1 ? 'it' : 'them'} first</a></p>
        </div>` : '';

const cfg = gateCfg(existsSync(CFG) ? JSON.parse(readFileSync(CFG, 'utf8')) : {}, passIdsNear(CFG)); // same PASS-list gate as the film pages
const checked = (f) => !!cfg[f.id]?.repeatCheck;
const ld = db.films.length ? `<script type="application/ld+json">
  ${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: db.films.map((f, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'VideoObject',
        // no "no loops" in the structured data either, unless the film's repeat check is on record
        name: checked(f) ? f.title : softenTitle(f.title) || displayTitle(f),
        description: firstLine(f, !checked(f)),
        thumbnailUrl: `https://greenfieldstudio.org/assets/media/ambience/films/${f.id}-1280.webp`,
        uploadDate: f.published,
        ...(secondsOf(f) ? { duration: iso(secondsOf(f)) } : {}),
        url: `https://greenfieldstudio.org/ambience/${f.slug}/`,
        embedUrl: `https://www.youtube-nocookie.com/embed/${f.id}`,
      },
    })),
  }).replace(/</g, '\\u003c')}
  </script>` : '';

const before = readFileSync(PAGE, 'utf8');
let html = before;
const put = (name, body) => {
  const re = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(\\s*<!-- ${name}:end -->)`);
  if (!re.test(html)) throw new Error(`ambience/index.html has no ${name} markers`);
  html = html.replace(re, (_, a, b) => `${a}${body ? `\n        ${body}` : ''}${b}`);
};
put('films', block);
put('upcoming', upcomingBlock);
put('films-ld', ld);
// the optional email box (tools/signup.mjs; empty while switched off) and its paragraph on the privacy page
const putAt = (text, name, body, indent) => {
  const re = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!re.test(text)) throw new Error(`no ${name} markers`);
  return text.replace(re, (_, a, b) => `${a}${body ? `\n${indent}${body}` : ''}\n${indent}${b}`);
};
html = putAt(html, 'signup', signupSection('../'), '    ');
// the Content-Security-Policy follows what the page holds (the email box needs its form target)
html = applyCsp(html, 'ambience/index.html');
const privacyBefore = readFileSync(PRIVACY, 'utf8');
const wallpapersBefore = readFileSync(WALLPAPERS, 'utf8');
// the wallpapers page carries the box too, so its policy is rewritten with it
// Only when the box changed: the daily workflow does not commit this page, so an unrelated policy change must not touch it.
let wallpapersAfter = putAt(wallpapersBefore.replace(/\r\n/g, '\n'), 'signup', signupSection('../'), '    ');
if (wallpapersAfter !== wallpapersBefore.replace(/\r\n/g, '\n')) wallpapersAfter = applyCsp(wallpapersAfter, 'wallpapers/index.html');
let privacyAfter = putAt(privacyBefore.replace(/\r\n/g, '\n'), 'signup', privacyBlock(), '        ');
// while the box is on, the privacy page's date is the day its email paragraph was written (tools/signup.mjs)
if (privacyDate()) privacyAfter = privacyAfter.replace(/(<b>last updated )\d{4}-\d{2}-\d{2}(<\/b>)/, `$1${privacyDate()}$2`);
if (CHECK) {
  // compare with line endings ignored: a Windows checkout may hold CRLF
  const problems = html.replace(/\r/g, '') !== before.replace(/\r/g, '') ? ['ambience/index.html differs from films.json and tools/upcoming-films.json (a planned film past its go-live time drops off), or its policy tag from tools/lib/csp.mjs'] : [];
  if (privacyAfter.replace(/\r/g, '') !== privacyBefore.replace(/\r/g, '')) problems.push('privacy/index.html differs from tools/signup.mjs');
  if (wallpapersAfter.replace(/\r/g, '') !== wallpapersBefore.replace(/\r/g, '')) problems.push('wallpapers/index.html differs from tools/signup.mjs');
  problems.push(...syncFilmPages({ site: SITE, db, cfgFile: CFG, check: true }));
  if (problems.length) {
    console.error(`sync-ambience: ${problems.join('; ')}. Run: node tools/sync-ambience.mjs --offline`);
    process.exit(1);
  }
  process.exit(0);
}
writeFileSync(PAGE, matchEol(html, before));
writeFileSync(PRIVACY, matchEol(privacyAfter, privacyBefore));
writeFileSync(WALLPAPERS, matchEol(wallpapersAfter, wallpapersBefore));
syncFilmPages({ site: SITE, db, cfgFile: CFG, check: false });
// the film pages get the shared menu and footer from tools/sync-chrome.mjs
const chrome = spawnSync(process.execPath, [join(SITE, 'tools', 'sync-chrome.mjs')], { encoding: 'utf8' });
if (chrome.status) throw new Error(`sync-chrome failed: ${chrome.stderr || chrome.stdout}`);
console.log(`sync-ambience: ${db.films.length} public film(s)${db.films.length ? ': ' + db.films.map((f) => displayTitle(f)).join(' | ') : ' (showing the coming-soon card)'}`);
