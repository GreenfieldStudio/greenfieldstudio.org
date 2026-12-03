// The site's Content-Security-Policy. GitHub Pages sends no custom headers, so every served page
// carries it as a <meta> tag, right after <meta charset> (a meta policy covers only what follows it).
//
// policyFor() is the ONE place that says what a page may load. tools/sync-csp.mjs writes its result
// into the pages, the page generators call applyCsp(), and tools/check-csp.mjs fails on any page
// whose tag differs. To allow something new, change policyFor(), not a page.
//
// /play/ (the game build) is not covered: it is generated elsewhere and never committed here.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CLOUDFLARE_BEACON_TOKEN, BEACON_HOSTS } from '../analytics.mjs';
import { SIGNUP } from '../signup.mjs';

export const PLAYER_ORIGIN = 'https://www.youtube-nocookie.com';
/** The visitor counter: where its script comes from and where it reports to. Hosts, not the script's
    full address: tools/deploy.mjs refuses a page whose source already holds that address. */
export const [COUNTER_SCRIPT, COUNTER_REPORT] = BEACON_HOSTS.map((h) => `https://${h}`);
/** <script type="..."> values that are data, never run. Anything else inline is refused. */
const DATA_TYPES = new Set(['application/ld+json']);

/**
 * The start tags of a page: [{ name, attrs: Map(lower-case name -> raw value), text }] (text: the body
 * of <script> and <style>). Comments are skipped. `broken` names markup that cannot be read; a page
 * with it is not proven safe. <noscript>, <title> and <textarea> are read as markup (the stricter way).
 */
export function readTags(html) {
  const tags = [];
  const at = (re, pos) => { re.lastIndex = pos; return re.exec(html); };
  let i = 0;
  while ((i = html.indexOf('<', i)) !== -1) {
    if (html.startsWith('<!--', i)) {
      const end = at(/--!?>/g, i + 2);
      if (!end) return { tags, broken: 'a comment that never closes' };
      i = end.index + end[0].length;
      continue;
    }
    const c = html[i + 1] || '';
    if (c === '!' || c === '?' || c === '/') {
      const end = html.indexOf('>', i + 1);
      if (end < 0) return { tags, broken: 'a tag that never closes' };
      i = end + 1;
      continue;
    }
    if (!/[a-zA-Z]/.test(c)) { i++; continue; }
    const name = at(/[^\s/>]*/y, i + 1)[0];
    let j = i + 1 + name.length;
    const attrs = new Map();
    for (;;) {
      j += at(/[\s/]*/y, j)[0].length;
      if (j >= html.length) return { tags, broken: `<${name}> never closes` };
      if (html[j] === '>') { j++; break; }
      const key = at(/[^\s/>][^\s/>=]*/y, j)[0];
      j += key.length;
      let value = '';
      const eq = at(/\s*=\s*/y, j);
      if (eq) {
        j += eq[0].length;
        const v = at(/"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*)/y, j);
        if (v) { value = v[1] ?? v[2] ?? v[3]; j += v[0].length; } else if (html[j] !== '>') return { tags, broken: `<${name}> has an unreadable ${key} value` };
      }
      const k = key.toLowerCase();
      if (!attrs.has(k)) attrs.set(k, value); // the browser keeps the first of two
    }
    const tag = { name: name.toLowerCase(), attrs, text: '' };
    tags.push(tag);
    if (tag.name === 'script' || tag.name === 'style') {
      const end = at(new RegExp(`</${tag.name}(?=[\\s/>])`, 'gi'), j);
      if (!end) return { tags, broken: `<${tag.name}> has no closing tag` };
      tag.text = html.slice(j, end.index);
      j = end.index;
    }
    i = j;
  }
  return { tags, broken: '' };
}

const isPolicyTag = (t) => t.name === 'meta' && (t.attrs.get('http-equiv') || '').toLowerCase() === 'content-security-policy';
const isSignupForm = (t) => t.name === 'form' && (t.attrs.get('class') || '').split(/\s+/).includes('signup');
const originOf = (url) => { try { const u = new URL(url); return u.protocol === 'https:' ? u.origin : ''; } catch { return ''; } };

/**
 * The policy of one page. `path` is relative to the site root, with forward slashes. What differs by page:
 * frames only where the page has a player (YouTube, on a click) or the game stage (/play/, same origin);
 * data: images only on the live scenes (ui.css draws a tick with one); a form target only for the email
 * box of tools/signup.mjs while it is on.
 */
export function policyFor(path, html, { counter = !!CLOUDFLARE_BEACON_TOKEN, signup = SIGNUP } = {}) {
  const { tags } = readTags(html);
  const has = (attr) => tags.some((t) => t.attrs.has(attr));
  const frames = [];
  if (has('data-stage')) frames.push("'self'");
  if (has('data-embed') || has('data-player')) frames.push(PLAYER_ORIGIN);
  const form = signup && tags.some(isSignupForm) ? originOf(signup.action) : '';
  return [
    ['default-src', "'self'"],
    ['script-src', "'self'", ...(counter ? [COUNTER_SCRIPT] : [])],
    ['connect-src', "'self'", ...(counter ? [COUNTER_REPORT] : [])],
    ['img-src', "'self'", ...(path.startsWith('ambience/live/') ? ['data:'] : [])],
    ['style-src', "'self'", "'unsafe-inline'"],
    ['font-src', "'self'"],
    ['frame-src', ...(frames.length ? frames : ["'none'"])],
    ['worker-src', "'none'"],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', form || "'none'"],
  ].map((d) => d.join(' ')).join('; ');
}

const OLD_TAG = /^[ \t]*<meta http-equiv="Content-Security-Policy"[^>\r\n]*>\r?\n/gim;

/** The page with its policy tag (re)written on the line after <meta charset="utf-8">. Throws without that line. */
export function applyCsp(html, path, options) {
  const bare = html.replace(OLD_TAG, '');
  const m = /^([ \t]*)<meta charset="utf-8">(\r?\n)/im.exec(bare);
  if (!m) throw new Error(`${path}: no line holding only <meta charset="utf-8">, so the Content-Security-Policy tag has no place`);
  const end = m.index + m[0].length;
  return `${bare.slice(0, end)}${m[1]}<meta http-equiv="Content-Security-Policy" content="${policyFor(path, bare, options)}">${m[2]}${bare.slice(end)}`;
}

// A URL as the browser reads its scheme: character references decoded, spaces and control characters dropped.
const plainUrl = (v) => v
  .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
  .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
  .replace(/&colon;/g, ':').replace(/&(tab|newline);/gi, '')
  .replace(/[\u0000- ]/g, '').toLowerCase();

/** What is wrong with one page: a list of sentences, empty when it passes. */
export function cspProblems(path, html, options) {
  const { tags, broken } = readTags(html);
  if (broken) return [`unreadable markup (${broken})`];
  const out = [];
  const policies = tags.filter(isPolicyTag);
  if (!policies.length) out.push('no Content-Security-Policy tag');
  else if (policies.length > 1) out.push('more than one Content-Security-Policy tag');
  else {
    const first = tags.filter((t) => t.name !== 'html');
    if (!(first[0]?.name === 'head' && first[1]?.name === 'meta' && first[1].attrs.has('charset') && first[2] === policies[0])) {
      out.push('the Content-Security-Policy tag must be the first element after <meta charset>');
    }
    if (policies[0].attrs.get('content') !== policyFor(path, html, options)) out.push('the Content-Security-Policy tag differs from tools/lib/csp.mjs');
  }
  const form = /(?:^|; )form-action ([^;]*)/.exec(policyFor(path, html, options))[1];
  for (const t of tags) {
    if (t.name === 'script' && !t.attrs.has('src') && !DATA_TYPES.has((t.attrs.get('type') || '').trim().toLowerCase())) {
      out.push(`inline script (${t.text.trim().slice(0, 40) || 'empty'})`);
    }
    for (const [k, v] of t.attrs) {
      if (/^on[a-z]/.test(k)) out.push(`inline event handler ${k} on <${t.name}>`);
      if (/^(href|src|action|formaction|xlink:href|data)$/.test(k) && plainUrl(v).startsWith('javascript:')) out.push(`javascript: address in ${k} on <${t.name}>`);
    }
    if (t.name === 'iframe') out.push('an <iframe> in the page source: frames are added by assets/js/site.js on a click');
    if (t.name === 'form' && (t.attrs.get('method') || '').toLowerCase() !== 'dialog' && originOf(t.attrs.get('action') || '') !== form) {
      out.push(`a <form> the policy would block (action ${t.attrs.get('action') || 'none'})`);
    }
  }
  return out;
}

/** Top-level folders that never ship (tools/deploy.mjs), plus the generated game build. */
const NOT_PAGES = new Set(['.git', '.github', '.deploy', '.live', '.audit', '.claude', 'tools', 'node_modules', 'drafts', 'play']);

/** Every served HTML page under `site` that must carry the policy, as forward-slash relative paths. */
export function servedPages(site, dir = '') {
  const out = [];
  for (const e of readdirSync(join(site, dir), { withFileTypes: true })) {
    if (!dir && NOT_PAGES.has(e.name)) continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...servedPages(site, rel));
    else if (/\.x?html?$/i.test(e.name)) out.push(rel);
  }
  return out.sort();
}
