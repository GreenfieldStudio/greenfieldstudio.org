// Shared by tools/sync-ambience.mjs and tools/sync-shorts.mjs: read a channel's public Atom feed
// (no API key; it lists public videos only, newest first), self-host thumbnails as WebP, and turn a
// feed's text into HTML-safe strings. Nothing here writes to the site.
import { writeFileSync, rmSync, readdirSync, existsSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const UA = { 'user-agent': 'Mozilla/5.0 (greenfieldstudio.org video sync)', 'accept-language': 'en' };

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/* YouTube sometimes answers a valid, public feed URL with HTTP 404 (or 5xx / 429) for a while, mostly to
   requests from cloud runners: the daily workflow failed with "feed UCelrQ1c...: HTTP 404" on 2026-10-21, -22
   and -23 at 05:34 UTC, while the same URL answered 200 for runs a few hours later and from the PC. So these
   statuses and network errors are retried a few times, with growing pauses (5+15+30+60 s), before giving up. */
const RETRY_STATUS = (s) => s === 404 || s === 429 || s >= 500;
export const FEED_PAUSES_MS = [5000, 15000, 30000, 60000];

/** The feed could not be read (or answered with something that is not a usable feed). The sync tools
 *  treat this as "keep what we have, try again tomorrow", never as a broken run: see feedOutage and
 *  tools/refresh-videos.mjs. Any other error is a real fault and stays loud. */
export class FeedUnavailableError extends Error {
  constructor(message) { super(message); this.name = 'FeedUnavailableError'; }
}
/** A film has no usable thumbnail (none fetched, or none converted) and none on disk. refreshThumbSafe turns
 *  exactly this into a skipped film; any other error (disk full, a bug) stays loud. */
export class ThumbnailUnavailableError extends Error {
  constructor(message) { super(message); this.name = 'ThumbnailUnavailableError'; }
}
/** Exit status of a sync tool that stopped because the feed was unavailable (EX_TEMPFAIL). Nothing was written. */
export const FEED_OUTAGE_EXIT = 75;
/** `await readFeed(id).catch(feedOutage)`: on an outage print one line and exit 75 before anything is written. */
export async function feedOutage(e) {
  if (!(e instanceof FeedUnavailableError)) throw e;
  console.warn(`feed unavailable: ${e.message}`);
  // let the HTTP client close its socket first: on Windows, Node 24 aborts (libuv assertion) when process.exit()
  // runs while a fetch connection is still closing, and the exit status would not be 75
  await new Promise((r) => setTimeout(r, 250));
  process.exit(FEED_OUTAGE_EXIT);
}

// Tests only: point the feed at a local server (and skip the pauses). Ignored unless the URL is on 127.0.0.1.
export function feedBase(env = process.env) {
  try {
    const u = new URL(env.GS_FEED_BASE || '');
    if (u.protocol === 'http:' && u.hostname === '127.0.0.1' && !u.username && !u.password) return env.GS_FEED_BASE;
  } catch (_) { /* not a URL: use YouTube */ }
  return 'https://www.youtube.com/feeds/videos.xml';
}
const testPauses = () => (process.env.GS_FEED_PAUSES_MS && feedBase().startsWith('http://127.0.0.1') ? process.env.GS_FEED_PAUSES_MS.split(',').map(Number) : null);

/** The channel's public feed: [{ id, title, published: 'YYYY-MM-DD', description, short }] newest first.
 *  `io` is for tests: { fetch, sleep, pauses }. A failure after the last try throws a FeedUnavailableError,
 *  naming every status seen. */
export async function readFeed(channelId, io = {}) {
  const doFetch = io.fetch || fetch;
  const sleep = io.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const pauses = io.pauses || testPauses() || FEED_PAUSES_MS;
  const seen = [];
  let xml = null;
  for (let i = 0; ; i++) {
    let why;
    let fatal = null; // a status that is not worth retrying
    try {
      const res = await doFetch(`${feedBase()}?channel_id=${channelId}`, { headers: UA });
      if (res.ok) { xml = await res.text(); break; }
      why = `HTTP ${res.status}`;
      seen.push(why);
      try { await res.text(); } catch (_) { /* drain the body so the connection is released before a retry or an exit */ }
      if (!RETRY_STATUS(res.status)) fatal = why;
    } catch (e) {
      why = `network error (${e.message})`;
      seen.push(why);
    }
    if (fatal) throw new FeedUnavailableError(`feed ${channelId}: ${fatal}`);
    if (i >= pauses.length) throw new FeedUnavailableError(`feed ${channelId}: ${why} after ${seen.length} tries (${seen.join(', ')})`);
    console.warn(`feed ${channelId}: ${why}; trying again in ${pauses[i] / 1000} s (${i + 2}/${pauses.length + 1})`);
    await sleep(pauses[i]);
  }
  if (!xml.includes('<feed')) throw new FeedUnavailableError(`feed ${channelId}: not an Atom feed`);
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    id: (/<yt:videoId>([^<]+)<\/yt:videoId>/.exec(e) || [])[1],
    title: unxml((/<title>([^<]*)<\/title>/.exec(e) || [])[1] || ''),
    published: ((/<published>([^<]+)<\/published>/.exec(e) || [])[1] || '').slice(0, 10),
    description: unxml((/<media:description>([\s\S]*?)<\/media:description>/.exec(e) || [])[1] || ''),
    // the feed links a Short to /shorts/<id> and everything else to /watch?v=<id>
    short: /<link rel="alternate" href="https:\/\/www\.youtube\.com\/shorts\//.test(e),
    // <media:statistics views="N"/>; null when the entry carries none
    views: (() => { const m = /<media:statistics[^>]*\sviews="(\d+)"/.exec(e); return m ? Number(m[1]) : null; })(),
  })).filter((f) => /^[A-Za-z0-9_-]{11}$/.test(f.id || ''));
}

/**
 * Feed entries that must not become site pages (WR-121, CEO): an entry whose title is identical to another
 * entry's title in the same feed (repeated live-stream placeholders), and a "Live:" entry with no views
 * (views missing or 0). Returns the entries to keep; `log` is told about each skipped one.
 */
export function dropDuplicateEntries(entries, log = console.log) {
  const norm = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const count = new Map();
  for (const f of entries) if (norm(f.title)) count.set(norm(f.title), (count.get(norm(f.title)) || 0) + 1);
  return entries.filter((f) => {
    const dup = norm(f.title) && count.get(norm(f.title)) > 1;
    const liveNoViews = /^live:/i.test(String(f.title || '').trim()) && !f.views;
    if (dup || liveNoViews) { log(`sync-ambience: skipped duplicate ${f.id} (${dup ? 'same title as another entry' : 'Live: entry with no views'}): ${f.title}`); return false; }
    return true;
  });
}

/** Download a YouTube thumbnail and write it as WebP. `vf` is the ffmpeg filter chain. */
export async function webp(url, out, vf) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) return false;
  return ffmpegWebp(Buffer.from(await r.arrayBuffer()), out, vf);
}

/** Convert image bytes to a WebP file with an ffmpeg filter; true when ffmpeg succeeded. */
export function ffmpegWebp(buf, out, vf) {
  const tmp = join(tmpdir(), `gs-thumb-${process.pid}.jpg`);
  writeFileSync(tmp, buf);
  const x = spawnSync('ffmpeg', webpArgs(tmp, out, vf));
  rmSync(tmp, { force: true });
  // say why: a silent false made the WR-121 failure undiagnosable ("no thumbnail" with no cause)
  if (x.status !== 0) console.error(`ffmpeg webp conversion failed for ${out}: ${x.error ? x.error.message : String(x.stderr || '').trim().slice(0, 300)}`);
  return x.status === 0;
}

/**
 * ffmpeg arguments for one JPEG -> WebP conversion. `-f webp` is required: refreshThumb writes to
 * `<id>-1280.webp.new` first, and ffmpeg cannot pick a muxer from a ".new" name ("Unable to choose an
 * output format"), so every first-time thumbnail failed and stopped the daily refresh (WR-121).
 */
export const webpArgs = (input, out, vf) => ['-v', 'error', '-y', '-i', input, '-vf', vf, '-c:v', 'libwebp', '-quality', '82', '-f', 'webp', out];

const scaleTo = (w) => `scale=${w}:-2:flags=lanczos`;
/**
 * Keep a film's self-hosted thumbnails (1280 and 640 WebP) and its share image in step with YouTube. The
 * source JPEG is fetched every run and compared by SHA-1 with `prevSha` (kept in films.json): when the owner
 * changes the thumbnail, or YouTube's larger size appears later, both WebPs are rewritten and the old
 * `<id>-og.jpg` is deleted so syncFilmPages makes a new one. Comparing the source (not the WebP) keeps a
 * different ffmpeg build on the PC and on the runner from rewriting files forever. A fetch or convert that
 * fails keeps what is on disk; only a film with no thumbnail at all throws.
 * Returns { sha, changed }. `io` is for tests: { fetch, convert(buf, out, vf) }.
 */
export async function refreshThumb(dir, id, prevSha, io = {}) {
  const get = io.fetch || fetch;
  const convert = io.convert || ffmpegWebp;
  const big = join(dir, `${id}-1280.webp`), small = join(dir, `${id}-640.webp`);
  const have = existsSync(big) && existsSync(small);
  const SIZES = ['maxresdefault', 'sddefault', 'hqdefault'];
  const prevSize = SIZES.indexOf(String(prevSha || '').split(':')[0]); // the stored value is "<size>:<sha1>"; -1 = unknown (older record)
  for (const name of SIZES) {
    // a smaller size than the one on record is never swapped in over a good pair (a glitch on maxresdefault)
    if (have && prevSize >= 0 && SIZES.indexOf(name) > prevSize) return { sha: prevSha, changed: false };
    let buf;
    try {
      const r = await get(`https://i.ytimg.com/vi/${id}/${name}.jpg`, { headers: UA });
      if (!r.ok) {
        if (have && (r.status === 429 || r.status >= 500)) return { sha: prevSha, changed: false }; // an outage must not swap in a smaller size
        continue;
      }
      buf = Buffer.from(await r.arrayBuffer());
    } catch (_) {
      if (have) return { sha: prevSha, changed: false };
      continue;
    }
    const sha = `${name}:${createHash('sha1').update(buf).digest('hex')}`;
    if (have && sha === prevSha) return { sha, changed: false };
    // write beside the old files first, so a failed second conversion leaves the old pair untouched
    const nb = `${big}.new`, ns = `${small}.new`;
    if (!(convert(buf, nb, scaleTo(1280)) && convert(buf, ns, scaleTo(640)))) { rmSync(nb, { force: true }); rmSync(ns, { force: true }); continue; }
    renameSync(nb, big); renameSync(ns, small);
    rmSync(join(dir, `${id}-og.jpg`), { force: true });
    return { sha, changed: true };
  }
  if (have) return { sha: prevSha, changed: false };
  throw new ThumbnailUnavailableError(`no thumbnail for ${id}`);
}

/**
 * refreshThumb for the daily run: a thumbnail that cannot be had for ONE film must not stop the refresh of
 * every other film and the licensing page deploy behind it (WR-121: one failing film kept the whole site
 * stale for days). Returns { failed: true, reason } instead of throwing; the caller skips that film this
 * run (its record and old thumbnails stay as they are) and the next run tries again.
 */
export async function refreshThumbSafe(dir, id, prevSha, io = {}) {
  try {
    return { ...(await refreshThumb(dir, id, prevSha, io)), failed: false };
  } catch (e) {
    if (!(e instanceof ThumbnailUnavailableError)) throw e; // a disk error or a bug is not "this film has no thumbnail"
    const reason = e.message;
    console.warn(`WARNING: thumbnail for ${id} failed (${reason}); skipping this film for this run, keeping what is on the site`);
    return { sha: prevSha, changed: false, failed: true, reason };
  }
}

/**
 * End-of-loop report for refreshThumbSafe: names the skipped films, and throws when ALL of the films failed
 * (a broken ffmpeg or an image CDN outage, not one bad film), so that case still turns the run red.
 */
export function thumbSkipSummary(skippedIds, total) {
  if (!skippedIds.length) return;
  console.warn(`WARNING: ${skippedIds.length} of ${total} film(s) skipped this run because of their thumbnail: ${skippedIds.join(', ')}`);
  if (total > 0 && skippedIds.length >= total) throw new Error(`thumbnails failed for every film (${total}); not publishing a refresh with nothing in it`);
}

/**
 * Is this video really gone (deleted or made private)? The feed lists only a channel's newest ~15
 * videos, so "not in the feed" means nothing by itself. oEmbed answers 200 for a public video and
 * 401/403/404 for a private or deleted one. A network error or anything else counts as NOT gone:
 * a film stays on the page unless YouTube says it has left.
 */
export async function isGone(id, { timeoutMs = 15000 } = {}) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`, { headers: UA, signal: AbortSignal.timeout(Math.max(1, timeoutMs)) });
    return r.status === 401 || r.status === 403 || r.status === 404;
  } catch (_) { return false; }
}

/** Delete thumbnails in `dir` whose name starts with an id that is no longer listed (files that match no id are left alone). */
export function pruneThumbs(dir, keepIds) {
  for (const f of readdirSync(dir)) {
    const id = /^([A-Za-z0-9_-]{11})(?:-(?:\d+|og))?\.(?:webp|jpg)$/.exec(f)?.[1];
    if (id && !keepIds.includes(id)) rmSync(join(dir, f), { force: true });
  }
}

/** The length in seconds, from the watch page (the feed doesn't carry it). null if unavailable. */
export async function lengthSeconds(id) {
  try {
    const page = await (await fetch(`https://www.youtube.com/watch?v=${id}`, { headers: UA })).text();
    const m = /"lengthSeconds":"(\d+)"/.exec(page);
    return m ? Number(m[1]) : null;
  } catch (_) { return null; }
}

// YouTube's limits: 100 characters for a title, 5000 for a description, no angle brackets in either.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/;
const plausible = (s, max) => typeof s === 'string' && !!s.trim() && [...s].length <= max && !CONTROL.test(s);
const plausibleTitle = (s) => plausible(s, 100) && !/[\n\r\t]/.test(s);

/** The `<key>` object embedded in a watch page whose `idField` is `id`; null otherwise. */
function embedded(page, key, idField, id) {
  for (const m of page.matchAll(new RegExp(`"${key}":(?=\\{)`, 'g'))) {
    // walk to the matching brace, stepping over strings (they may hold braces)
    const token = /"(?:[^"\\]|\\.)*"|[{}]/g;
    const start = token.lastIndex = m.index + m[0].length;
    let depth = 0, t;
    while ((t = token.exec(page))) {
      if (t[0] === '{') depth++;
      else if (t[0] === '}' && --depth === 0) {
        try {
          const d = JSON.parse(page.slice(start, token.lastIndex));
          if (d[idField] === id) return d;
        } catch (_) { /* cut off or not JSON: try the next one */ }
        break;
      }
    }
  }
  return null;
}

/**
 * A listed film's current title and description, for films the feed no longer reaches. Public data, no key:
 * the watch page carries both. Each is returned only when it is plausible and belongs to this video and this channel, so the result may
 * hold both, one, or neither ({}): the caller keeps its stored value for whatever is missing.
 * `channel` is { id, url }. `io` is for tests: { fetch }.
 */
export async function filmMeta(id, channel, io = {}) {
  const get = io.fetch || fetch;
  const read = async (url) => {
    try {
      // `io.timeoutMs`: what is left of the caller's total budget, so no request runs past it
      const r = await get(url, { headers: UA, signal: AbortSignal.timeout(Math.max(1, Math.min(10000, io.timeoutMs ?? 10000))) });
      return r.ok ? await r.text() : '';
    } catch (_) { return ''; }
  };
  const page = await read(`https://www.youtube.com/watch?v=${id}`);
  const out = {};
  // What the read was, for the caller (not enumerable, so the result still compares as {title, description}):
  // 'failed' = the fetch failed or the page has no usable videoDetails (a miss); 'notpublic' = the page was read
  // and says the film is unlisted or private (a successful read, nothing to take); 'ok' = read and public.
  const state = (s) => Object.defineProperty(out, 'state', { value: s, enumerable: false, configurable: true });
  const d = embedded(page, 'videoDetails', 'videoId', id);
  state('failed');
  if (d && d.channelId === channel.id) {
    const m = embedded(page, 'playerMicroformatRenderer', 'externalVideoId', id);
    if (d.isPrivate || (m && m.isUnlisted === true)) state('notpublic');
    else if (m && m.isUnlisted === false) state('ok');
  }
  // Language: the stored text is English; accept-language en is sent in UA, so a translated variant is not expected.
  // Text of a film that is not shown to be public is never taken over (an unlisted film stays on the site,
  // because oEmbed still answers for it, but edits made after it left the feed are not published). The page
  // must say so itself: microformat.isUnlisted === false for this video. A missing or odd value is "cannot
  // tell", which means "keep the stored text". oEmbed cannot answer this, so it is not a source for the title.
  const mf = embedded(page, 'playerMicroformatRenderer', 'externalVideoId', id);
  if (d && d.channelId === channel.id && !d.isPrivate && mf && mf.isUnlisted === false) {
    if (plausibleTitle(d.title)) out.title = d.title;
    // An explicitly empty description is NOT taken as "the owner deleted it": a degraded response can also
    // carry an empty value, and a deletion cannot be told from that here. The stored text stays (as before).
    if (plausible(d.shortDescription, 5000)) out.description = d.shortDescription.replace(/\r\n?/g, '\n');
  }
  return out;
}

/**
 * A small budget for the per-film reads of one run: stop reading when `ms` have passed or `misses` reads in a
 * row gave nothing (the watch page is refused or down), so the Shorts refresh and the deploy keep their time.
 * `now` is for tests.
 */
export function readBudget({ ms = 120000, misses = 3, now = Date.now } = {}) {
  const end = now() + ms;
  let missed = 0;
  return {
    open: () => missed < misses && now() < end,
    left: () => Math.max(0, end - now()), // ms of the total that remain: the timeout of the next request is capped by it
    record(gotSomething) { missed = gotSomething ? 0 : missed + 1; },
  };
}

export const clock = (s) => {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

/** Give `html` the line endings of `ref`, so a regenerated page doesn't churn a CRLF or LF file. */
export const matchEol = (html, ref) => (ref.includes('\r\n') ? html.replace(/\r?\n/g, '\r\n') : html.replace(/\r\n/g, '\n'));
