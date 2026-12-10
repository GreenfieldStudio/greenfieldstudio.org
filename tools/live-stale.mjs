#!/usr/bin/env node
/**
 * live-stale.mjs — is the live site behind main in anything the daily workflow generates?
 *
 *   node tools/live-stale.mjs <checkout of gh-pages>
 *
 * Compares the film and Short lists and thumbnails, every page under ambience/, the home page and the
 * sitemap. Line endings are ignored, and so is the visitor counter tools/deploy.mjs adds to the published
 * pages. Prints each file that differs and writes stale=true|false to $GITHUB_OUTPUT (or prints it).
 */
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLOUDFLARE_BEACON_TOKEN as TOKEN, beaconTag } from './analytics.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!process.argv[2]) { console.error('live-stale: needs the folder of the published site.'); process.exit(2); }
const LIVE = resolve(process.argv[2]);
// a wrong or empty folder must not read as "everything differs"
if (!existsSync(join(LIVE, 'index.html'))) { console.error(`live-stale: ${LIVE} is not a checkout of the published site.`); process.exit(1); }

const DIRS = ['ambience', 'assets/media/ambience/films', 'assets/media/shorts'];
const FILES = ['index.html', 'sitemap.xml'];
const list = (root, rel) => (existsSync(join(root, rel)) ? readdirSync(join(root, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? list(root, `${rel}/${e.name}`) : [`${rel}/${e.name}`])) : []);
const content = (root, rel) => {
  if (!existsSync(join(root, rel))) return null;
  const bytes = readFileSync(join(root, rel));
  if (!/\.(?:html|xml|json)$/.test(rel)) return bytes;
  let text = bytes.toString('utf8').replace(/\r\n/g, '\n');
  if (root === LIVE && TOKEN && rel.endsWith('.html')) text = text.replace(`${beaconTag(TOKEN)}\n`, '');
  return Buffer.from(text);
};

const names = new Set([...FILES, ...DIRS.flatMap((d) => [...list(SITE, d), ...list(LIVE, d)])]);
let stale = false;
for (const rel of [...names].sort()) {
  const a = content(SITE, rel), b = content(LIVE, rel);
  if (a === null ? b === null : b !== null && a.equals(b)) continue;
  console.log(`${rel} differs from the live site`);
  stale = true;
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `stale=${stale}\n`);
else console.log(`stale=${stale}`);
