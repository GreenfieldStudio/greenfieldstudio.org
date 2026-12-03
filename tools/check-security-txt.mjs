#!/usr/bin/env node
/**
 * check-security-txt.mjs — /.well-known/security.txt (RFC 9116) is complete and not near its end.
 *
 *   node tools/check-security-txt.mjs
 *
 * Warns from 90 days before the Expires date (exit 0), fails once it has passed, and fails on a date
 * more than a year away. To renew: move Expires forward in .well-known/security.txt (under a year).
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WARN_DAYS = 90;
const CONTACT = 'mailto:greenfieldstudiodev@gmail.com';
const CANONICAL = 'https://greenfieldstudio.org/.well-known/security.txt';

/** Date.parse rolls an impossible day or hour over (29 February 2027 reads as 1 March), so the written date and time must read back unchanged. */
const onCalendar = (stamp) => {
  const written = stamp.slice(0, 19);
  const t = Date.parse(`${written}Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 19) === written;
};

/** { problems: [...], warnings: [...] } for the file's text at the time `now`. */
export function judge(text, now) {
  const problems = [], warnings = [];
  const fields = (name) => text.split(/\r?\n/).filter((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`)).map((l) => l.slice(name.length + 1).trim());
  if (!fields('Contact').includes(CONTACT)) problems.push(`no "Contact: ${CONTACT}" line`);
  if (!fields('Canonical').includes(CANONICAL)) problems.push(`no "Canonical: ${CANONICAL}" line`);
  const expires = fields('Expires');
  if (expires.length !== 1) problems.push(`${expires.length} Expires lines; exactly one is needed`);
  else if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(expires[0]) || Number.isNaN(Date.parse(expires[0])) || !onCalendar(expires[0])) problems.push(`Expires "${expires[0]}" is not a date and time like 2027-01-31T00:00:00Z`);
  else {
    const days = (Date.parse(expires[0]) - now) / 86400000;
    if (days <= 0) problems.push(`expired on ${expires[0]}`);
    else if (days > 366) problems.push(`Expires ${expires[0]} is more than a year away`);
    else if (days <= WARN_DAYS) warnings.push(`expires in ${Math.ceil(days)} day(s), on ${expires[0]}: renew .well-known/security.txt now`);
  }
  return { problems, warnings };
}

// ── the rules, at fixed times ─────────────────────────────────────────────────
const sample = (expires) => `Contact: ${CONTACT}\r\nExpires: ${expires}\r\nCanonical: ${CANONICAL}\r\n`;
const NOW = Date.parse('2027-01-01T00:00:00Z');
assert.deepEqual(judge(sample('2027-12-01T00:00:00Z'), NOW), { problems: [], warnings: [] });
assert.deepEqual(judge(sample('2027-04-02T00:00:00Z'), NOW).warnings, [], '91 days left: quiet');
assert.match(judge(sample('2027-04-01T00:00:00Z'), NOW).warnings[0], /expires in 90 day/);
assert.match(judge(sample('2027-01-01T00:00:00Z'), NOW).problems[0], /^expired on/);
assert.match(judge(sample('2028-06-01T00:00:00Z'), NOW).problems[0], /more than a year/);
assert.match(judge(sample('next spring'), NOW).problems[0], /is not a date/);
assert.match(judge(`${sample('2027-06-01T00:00:00Z')}Expires: 2027-07-01T00:00:00Z\n`, NOW).problems[0], /2 Expires lines/);
assert.equal(judge('', NOW).problems.length, 3);

// ── the file that ships ───────────────────────────────────────────────────────
const file = join(SITE, '.well-known', 'security.txt');
assert.ok(existsSync(file), '.well-known/security.txt is missing');
const { problems, warnings } = judge(readFileSync(file, 'utf8'), Date.now());
for (const w of warnings) console.warn(`${process.env.GITHUB_ACTIONS ? '::warning::' : 'WARNING '}security.txt ${w}`);
if (problems.length) { console.error(`check-security-txt: ${problems.join('; ')}`); process.exit(1); }
console.log('check-security-txt: ok');
