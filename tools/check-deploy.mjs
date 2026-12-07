#!/usr/bin/env node
/**
 * check-deploy.mjs — tests for tools/deploy.mjs --push against local bare repos (DEPLOY_REMOTE).
 *
 *   node tools/check-deploy.mjs
 *
 * Builds a tiny fake site in a temp folder (copy of the real tools/ + a few pages), then publishes it
 * to a bare repo standing in for GitHub. Covers: first publish, second publish with changes, no-op
 * publish, source-only change, a remote that refuses non-fast-forward updates (pre-receive hook, like
 * the repo's ruleset), a remote that refuses everything, a remote that cannot be reached, and the
 * dry run. The ancestry guard (WS-01) is covered by: a stale checkout, a checkout that left main, a
 * deploy that would drop the live source, a folder that is not a git checkout, a remote without main,
 * a gh-pages tip without a source line, and a shallow (CI-style) checkout that must still pass.
 * The "assets:" tests cover keeping the previous game build's hashed files (tools/lib/keep-assets.mjs).
 * Nothing here touches GitHub, the real .deploy/ folder or the real gh-pages branch.
 */
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PRIVACY_MARKER, BEACON_SRC, CLOUDFLARE_BEACON_TOKEN } from './analytics.mjs';
import { SIGNUP, PRIVACY_SIGNUP_MARKER } from './signup.mjs';

const REAL = resolve(dirname(fileURLToPath(import.meta.url)));
const ROOT = mkdtempSync(join(tmpdir(), 'check-deploy-'));
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'tester', GIT_AUTHOR_EMAIL: 'tester@example.invalid',
  GIT_COMMITTER_NAME: 'tester', GIT_COMMITTER_EMAIL: 'tester@example.invalid',
  GIT_TERMINAL_PROMPT: '0',
};
delete ENV.DEPLOY_REMOTE;

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };

// ── a fake site that passes deploy.mjs's preconditions ──────────────────────────
const SITE = join(ROOT, 'site');
function installTools(dir) {
  mkdirSync(join(dir, 'tools'), { recursive: true });
  for (const f of ['deploy.mjs', 'analytics.mjs', 'signup.mjs']) cpSync(join(REAL, f), join(dir, 'tools', f));
  cpSync(join(REAL, 'lib'), join(dir, 'tools', 'lib'), { recursive: true });
}
installTools(SITE);
const privacy = `<html><body>privacy ${CLOUDFLARE_BEACON_TOKEN ? PRIVACY_MARKER : ''} ${SIGNUP ? PRIVACY_SIGNUP_MARKER : ''}</body></html>\n`;
function writeSite(extra = {}, dir = SITE) {
  put(join(dir, 'index.html'), `<html><body>home ${extra.home || 'v1'}</body></html>\n`);
  put(join(dir, '404.html'), '<html><body>404</body></html>\n');
  put(join(dir, 'CNAME'), 'greenfieldstudio.org\n');
  put(join(dir, '.nojekyll'), '');
  put(join(dir, 'privacy', 'index.html'), privacy);
  put(join(dir, 'play', 'index.html'), '<html><body>game</body></html>\n');
  put(join(dir, 'play', 'BUILD.txt'), 'commit 0123456789abcdef\n');
  put(join(dir, 'press', 'greenfield-studio-presskit.zip'), 'zip');
  put(join(dir, 'README.md'), `readme ${extra.readme || 'v1'}\n`); // excluded from the deploy
  rmSync(join(dir, 'journal'), { recursive: true, force: true });
  if (extra.journal) put(join(dir, 'journal', 'index.html'), `<html><body>${extra.journal}</body></html>\n`);
}

// The site folder is a git checkout (deploy.mjs refuses anything else). Its commits are empty: only
// the history matters to the ancestry guard, the files come from the folder as before.
git(['init', '-q', '-b', 'main', SITE]);
const head = (dir = SITE) => git(['rev-parse', 'HEAD'], dir);
const commit = (msg, dir = SITE) => { git(['commit', '-q', '--allow-empty', '-m', msg], dir); return head(dir); };
const moveTo = (sha, dir = SITE) => git(['checkout', '-q', '--detach', sha], dir);
const pushMain = (remote, dir = SITE) => git(['push', '-q', remote, 'HEAD:refs/heads/main'], dir);
commit('base');

// A bare repo standing in for GitHub. Its `main` starts at the site's current commit (as on GitHub,
// where gh-pages is deployed from a main that exists) unless seed is false.
function bare(name, hook, seed = true) {
  const dir = join(ROOT, name + '.git');
  git(['init', '-q', '--bare', '-b', 'main', dir]);
  if (seed) pushMain(dir);
  if (hook) { const p = join(dir, 'hooks', 'pre-receive'); writeFileSync(p, hook); chmodSync(p, 0o755); }
  return dir;
}
// Refuses any update that is not a fast-forward, and any deletion (what the repo's ruleset says).
const NO_FORCE_HOOK = `#!/bin/sh
zero=0000000000000000000000000000000000000000
while read old new ref; do
  [ "$new" = "$zero" ] && { echo "GH013: deletion refused" >&2; exit 1; }
  [ "$old" = "$zero" ] && continue
  git merge-base --is-ancestor "$old" "$new" || { echo "GH013: Cannot force-push to this branch" >&2; exit 1; }
done
`;
const REFUSE_ALL_HOOK = '#!/bin/sh\necho "GH013: Repository rule violations found" >&2\nexit 1\n';

function deploy(remote, args = ['--push'], site = SITE, env = {}) {
  const r = spawnSync(process.execPath, [join(site, 'tools', 'deploy.mjs'), ...args], {
    cwd: site, encoding: 'utf8', env: { ...ENV, ...env, ...(remote ? { DEPLOY_REMOTE: remote } : {}) }, timeout: 120000,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const tip = (remote) => { try { return git(['rev-parse', '--verify', '-q', 'refs/heads/gh-pages'], remote); } catch (_) { return ''; } };
const count = (remote) => Number(git(['rev-list', '--count', 'gh-pages'], remote));
const files = (remote) => git(['ls-tree', '-r', '--name-only', 'gh-pages'], remote).split('\n').sort();
const show = (remote, p) => git(['show', `gh-pages:${p}`], remote);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('first publish creates gh-pages with the site, CNAME and .nojekyll', () => {
  writeSite();
  const remote = bare('first', NO_FORCE_HOOK);
  const r = deploy(remote);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /new branch/);
  assert.equal(count(remote), 1);
  assert.deepEqual(files(remote), ['.nojekyll', '404.html', 'CNAME', 'index.html', 'play/BUILD.txt', 'play/index.html', 'press/greenfield-studio-presskit.zip', 'privacy/index.html']);
  assert.equal(show(remote, 'CNAME'), 'greenfieldstudio.org');
  if (CLOUDFLARE_BEACON_TOKEN) assert.ok(show(remote, 'index.html').includes(BEACON_SRC), 'counter added to the deployed page');
  assert.ok(!existsSync(join(SITE, '.deploy', '.git')), 'scratch repo removed');
});

test('the .well-known folder (security.txt) is published to gh-pages', () => {
  writeSite();
  put(join(SITE, '.well-known', 'security.txt'), 'Contact: mailto:someone@example.invalid\n');
  const remote = bare('wellknown', NO_FORCE_HOOK);
  try {
    const r = deploy(remote);
    assert.equal(r.code, 0, r.out);
    assert.ok(files(remote).includes('.well-known/security.txt'), files(remote).join(', '));
  } finally {
    rmSync(join(SITE, '.well-known'), { recursive: true, force: true });
  }
});

test('second publish with changes is one normal commit on top, history kept', () => {
  writeSite();
  const remote = bare('second', NO_FORCE_HOOK);
  assert.equal(deploy(remote).code, 0);
  const first = tip(remote);
  writeSite({ home: 'v2', journal: 'new page' });
  const r = deploy(remote);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /fast-forward from/);
  assert.equal(count(remote), 2);
  assert.equal(git(['rev-parse', 'gh-pages~1'], remote), first, 'the old tip is the parent');
  assert.ok(show(remote, 'index.html').includes('home v2'));
  assert.ok(files(remote).includes('journal/index.html'));
  assert.equal(show(remote, 'CNAME'), 'greenfieldstudio.org');
  assert.ok(files(remote).includes('.nojekyll'));
  // A file that left the site leaves the branch, too.
  writeSite({ home: 'v2' });
  assert.equal(deploy(remote).code, 0);
  assert.equal(count(remote), 3);
  assert.ok(!files(remote).includes('journal/index.html'));
});

test('publishing the same site again makes no commit and no push', () => {
  writeSite();
  const remote = bare('noop', NO_FORCE_HOOK);
  assert.equal(deploy(remote).code, 0);
  const before = tip(remote);
  const r = deploy(remote);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /nothing to publish/);
  assert.doesNotMatch(r.out, /pushing to/);
  assert.equal(tip(remote), before);
  assert.equal(count(remote), 1);
});

test('a change only in files the deploy leaves out makes no commit', () => {
  writeSite();
  const remote = bare('excluded', NO_FORCE_HOOK);
  assert.equal(deploy(remote).code, 0);
  const before = tip(remote);
  writeSite({ readme: 'v2' });
  const r = deploy(remote);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /nothing to publish/);
  assert.equal(tip(remote), before);
});

test('the no-force hook is real: a force-push of a rewritten gh-pages is refused', () => {
  writeSite();
  const remote = bare('hook', NO_FORCE_HOOK);
  assert.equal(deploy(remote).code, 0);
  const before = tip(remote);
  const orphan = join(ROOT, 'orphan');
  git(['init', '-q', '-b', 'gh-pages', orphan]);
  put(join(orphan, 'x'), 'x');
  git(['add', '-A'], orphan);
  git(['commit', '-q', '-m', 'orphan'], orphan);
  const r = spawnSync('git', ['push', '--force', remote, 'gh-pages'], { cwd: orphan, encoding: 'utf8', env: ENV });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Cannot force-push/);
  assert.equal(tip(remote), before);
  rmSync(orphan, { recursive: true, force: true });
});

test('a remote that refuses the push: exit 1, says so, gh-pages untouched, never "done"', () => {
  writeSite();
  const remote = bare('refuse');
  assert.equal(deploy(remote).code, 0);
  const before = tip(remote);
  const hook = join(remote, 'hooks', 'pre-receive');
  writeFileSync(hook, REFUSE_ALL_HOOK);
  chmodSync(hook, 0o755);
  writeSite({ home: 'v2' });
  const r = deploy(remote);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /push failed/);
  assert.match(r.out, /GH013/);
  assert.doesNotMatch(r.out, /deploy: done/);
  assert.equal(tip(remote), before);
  assert.ok(!existsSync(join(SITE, '.deploy', '.git')), 'scratch repo removed after a failed push, too');
});

// Code lines only (comment-only lines dropped, the harmless rmSync option `force: true` removed).
const forceIn = (text) => text.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
  .map((l) => l.replace(/\bforce: true\b/g, '')).filter((l) => /force|['"]-f\w*['"]|['"]\+|`\+|\+HEAD|\+refs/i.test(l));
test('the push never carries --force (no force flag, "-f" or "+" refspec in the code)', () => {
  assert.deepEqual(forceIn(readFileSync(join(REAL, 'deploy.mjs'), 'utf8')), []);
  // and the detector does fire on the usual spellings
  for (const bad of ["x(['push', '--force', r])", "x(['push', '-f', r])", "x(['push', r, '+HEAD:refs/heads/gh-pages'])", "x(['push', '--force-with-lease'])"]) {
    assert.equal(forceIn(bad).length, 1, bad);
  }
});

test('an unreachable remote fails loudly and the token in its URL never reaches the output', () => {
  writeSite();
  const r = deploy('https://x-access-token:SECRETTOKEN123@127.0.0.1:9/none/none.git');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /reading gh-pages failed/);
  assert.doesNotMatch(r.out, /SECRETTOKEN123/);
});

test('dry run assembles but never touches the remote', () => {
  writeSite();
  const remote = bare('dry');
  const r = deploy(remote, []);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /dry run/);
  assert.equal(tip(remote), '');
});

// ── ancestry guard (WS-01) ─────────────────────────────────────────────────────
// A refused deploy: exit 1, says why, pushes nothing (gh-pages tip and history unchanged), leaves no scratch repo.
function assertRefused(r, remote, before, why) {
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /refusing to publish/);
  assert.match(r.out, why);
  assert.doesNotMatch(r.out, /pushing to|deploy: done/);
  assert.equal(tip(remote), before, 'gh-pages must not move');
  assert.ok(!existsSync(join(SITE, '.deploy', '.git')), 'scratch repo removed');
}

test('WS-01: a checkout behind main is refused (the stale-checkout rollback), gh-pages untouched', () => {
  writeSite();
  const remote = bare('stale', NO_FORCE_HOOK);
  const old = head();
  commit('main moves on'); pushMain(remote);
  assert.equal(deploy(remote).code, 0, 'an up-to-date checkout still deploys');
  const before = tip(remote);
  commit('main moves on again'); pushMain(remote);
  moveTo(old);
  writeSite({ home: 'old' });
  assertRefused(deploy(remote), remote, before, /does not contain the current main/);
  assert.equal(count(remote), 1);
});

test('WS-01: a checkout on a branch that left main is refused', () => {
  writeSite();
  const remote = bare('sibling', NO_FORCE_HOOK);
  const base = head();
  commit('main moves on'); pushMain(remote);
  moveTo(base); commit('side branch');
  assertRefused(deploy(remote), remote, '', /does not contain the current main/);
});

test('WS-01: a checkout ahead of main deploys, but main alone then cannot roll it back (the live source must be contained)', () => {
  writeSite();
  const remote = bare('source', NO_FORCE_HOOK);
  const mainTip = head();
  commit('work not yet on main');
  assert.equal(deploy(remote).code, 0, 'a descendant of main may deploy');
  const before = tip(remote);
  moveTo(mainTip); // == remote main, but without the commit the live site was built from
  writeSite({ home: 'v2' });
  assertRefused(deploy(remote), remote, before, /source of the live gh-pages tip/);
});

test('WS-01: a folder that is not a git checkout is refused', () => {
  writeSite();
  const remote = bare('nogit', NO_FORCE_HOOK);
  renameSync(join(SITE, '.git'), join(SITE, '.git-off'));
  try {
    assertRefused(deploy(remote, ['--push'], SITE, { GIT_CEILING_DIRECTORIES: ROOT }), remote, '', /not a git checkout/);
  } finally {
    renameSync(join(SITE, '.git-off'), join(SITE, '.git'));
  }
});

test('WS-01: a remote without a main branch is refused', () => {
  writeSite();
  const remote = bare('nomain', NO_FORCE_HOOK, false);
  assertRefused(deploy(remote), remote, '', /no main branch/);
});

test('WS-01: a gh-pages tip that names no source commit is refused', () => {
  writeSite();
  const remote = bare('nosource', NO_FORCE_HOOK);
  const hand = join(ROOT, 'hand');
  git(['init', '-q', '-b', 'gh-pages', hand]);
  put(join(hand, 'x'), 'x');
  git(['add', '-A'], hand);
  git(['commit', '-q', '-m', 'made by hand'], hand);
  git(['push', '-q', remote, 'gh-pages'], hand);
  rmSync(hand, { recursive: true, force: true });
  assertRefused(deploy(remote), remote, tip(remote), /does not name its source commit/);
});

test('WS-01: core.abbrev=6 (short ids of 6 characters): two deploys in a row both pass, and the Source line carries the full id', () => {
  writeSite();
  const remote = bare('abbrev', NO_FORCE_HOOK);
  git(['config', 'core.abbrev', '6'], SITE);
  try {
    assert.equal(deploy(remote).code, 0);
    assert.ok(git(['log', '-1', '--format=%B', 'gh-pages'], remote).includes(`Source: main@${head()}.`), 'full id in the Source line');
    writeSite({ home: 'v2' });
    const r = deploy(remote);
    assert.equal(r.code, 0, r.out);
    assert.equal(count(remote), 2);
  } finally {
    git(['config', '--unset', 'core.abbrev'], SITE);
  }
});

test('WS-01: a live tip written with a 6-character source id (old or core.abbrev=6 deploys) is still understood', () => {
  writeSite();
  const remote = bare('shortsrc', NO_FORCE_HOOK);
  const hand = join(ROOT, 'hand-short');
  git(['init', '-q', '-b', 'gh-pages', hand]);
  put(join(hand, 'x'), 'x');
  git(['add', '-A'], hand);
  git(['commit', '-q', '-m', `Deploy site\n\nPublished by tools/deploy.mjs. Source: main@${head().slice(0, 6)}. Game build: x.`], hand);
  git(['push', '-q', remote, 'gh-pages'], hand);
  rmSync(hand, { recursive: true, force: true });
  const r = deploy(remote);
  assert.equal(r.code, 0, r.out);
  assert.equal(count(remote), 2);
});

test('WS-01: a shallow checkout (CI) at main still deploys when the live source is older than its history', () => {
  writeSite();
  const remote = bare('shallow', NO_FORCE_HOOK);
  assert.equal(deploy(remote).code, 0); // live source = the seed commit
  commit('second'); commit('third'); pushMain(remote);
  const ci = join(ROOT, 'ci');
  git(['clone', '-q', '--depth', '1', '--branch', 'main', pathToFileURL(remote).href, ci]);
  assert.equal(git(['rev-parse', '--is-shallow-repository'], ci), 'true');
  installTools(ci);
  writeSite({ home: 'v2' }, ci);
  const r = deploy(remote, ['--push'], ci);
  assert.equal(r.code, 0, r.out);
  assert.equal(count(remote), 2);
  assert.ok(show(remote, 'index.html').includes('home v2'));
  rmSync(ci, { recursive: true, force: true });
});

// ── the previous game build's hashed assets stay published (one generation) ────
const MANIFEST = 'play/assets-manifest.json';
const A = 'MultiTab-AAAAaaaa.js';
const B = 'MultiTab-BBBBbbbb.js';
const C = 'MultiTab-CC-c_ccc.js';
const SHARED = 'en.rest-SSSSssss.css';
// CRLF and non-UTF-8 bytes: a carried file must come back byte for byte, not through a text pipe.
const body = (name) => Buffer.concat([Buffer.from(`// ${name}\r\n`), Buffer.from([0xff, 0x00, 0x20, 0x0a, 0x0a])]);
// What sync-game does: play/ is removed and replaced by the new build.
function syncGame(names) {
  rmSync(join(SITE, 'play'), { recursive: true, force: true });
  writeSite();
  put(join(SITE, 'press', 'files', 'logo.txt'), 'logo'); // `--base` insists on press downloads, too
  mkdirSync(join(SITE, 'play', 'assets'), { recursive: true });
  for (const n of names) writeFileSync(join(SITE, 'play', 'assets', n), body(n));
}
const assets = (remote) => files(remote).filter((f) => f.startsWith('play/assets/')).map((f) => f.slice('play/assets/'.length)).sort();
const manifest = (remote) => JSON.parse(show(remote, MANIFEST));
const blob = (remote, name) => git(['rev-parse', `gh-pages:play/assets/${name}`], remote);
function publish(remote, names) {
  if (names) syncGame(names);
  const r = deploy(remote);
  assert.equal(r.code, 0, r.out);
  return r;
}
// A checkout of the live gh-pages branch, as .github/workflows/videos.yml makes it.
function liveCopy(remote, name) {
  const dir = join(ROOT, name);
  git(['clone', '-q', '-c', 'core.autocrlf=false', '--branch', 'gh-pages', remote, dir]);
  return dir;
}
// `--base`: the site folder has no play/, so it is taken from the given checkout.
function redeployFrom(remote, base) {
  rmSync(join(SITE, 'play'), { recursive: true, force: true });
  return deploy(remote, ['--push', '--base', base]);
}
// Change the live tree by hand, keeping a source line the ancestry guard accepts.
function tamper(remote, name, change) {
  const dir = liveCopy(remote, name);
  change(dir);
  git(['add', '-A'], dir);
  git(['commit', '-q', '-m', `by hand\n\nSource: main@${head()}.`], dir);
  git(['push', '-q', 'origin', 'gh-pages'], dir);
}

test('assets: the previous build\'s chunks stay published, byte for byte, when a new game build goes out', () => {
  const remote = bare('keep', NO_FORCE_HOOK);
  publish(remote, [A, SHARED]);
  const before = blob(remote, A);
  const r = publish(remote, [B, SHARED]);
  assert.deepEqual(assets(remote), [A, B, SHARED].sort());
  assert.equal(blob(remote, A), before);
  assert.deepEqual(manifest(remote), { current: [B, SHARED].sort(), carried: [A] });
  assert.match(r.out, /kept 1 asset file\(s\) of the previous game build/);
});

test('assets: exactly one generation back, so the folder cannot grow without limit', () => {
  const remote = bare('onegen', NO_FORCE_HOOK);
  publish(remote, [A]);
  publish(remote, [B]);
  publish(remote, [C]);
  assert.deepEqual(assets(remote), [B, C].sort());
  assert.deepEqual(manifest(remote), { current: [C], carried: [B] });
});

test('assets: the same build published again keeps the carried files and makes no commit', () => {
  const remote = bare('samebuild', NO_FORCE_HOOK);
  publish(remote, [A]);
  publish(remote, [B]);
  const before = tip(remote);
  const r = publish(remote, [B]);
  assert.match(r.out, /nothing to publish/);
  assert.equal(tip(remote), before);
  assert.deepEqual(assets(remote), [A, B].sort());
});

test('assets: a --base redeploy of the live site (daily videos job) keeps the carried files and the manifest', () => {
  const remote = bare('basejob', NO_FORCE_HOOK);
  publish(remote, [A]);
  publish(remote, [B]);
  const before = tip(remote);
  const live = liveCopy(remote, 'basejob-live');
  const r = redeployFrom(remote, live);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /nothing to publish/);
  assert.equal(tip(remote), before);
  assert.deepEqual(manifest(remote), { current: [B], carried: [A] });
});

test('assets: a rollback with --base keeps the live build\'s chunks and drops what the old copy had carried', () => {
  const remote = bare('rollback', NO_FORCE_HOOK);
  publish(remote, [A]);
  publish(remote, [B]);
  const older = liveCopy(remote, 'rollback-older');
  publish(remote, [C]);
  const r = redeployFrom(remote, older);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(assets(remote), [B, C].sort());
  assert.deepEqual(manifest(remote), { current: [B], carried: [C] });
});

test('assets: a live site without a manifest (the first run) has its chunks carried', () => {
  const remote = bare('bootstrap', NO_FORCE_HOOK);
  publish(remote, [A]);
  tamper(remote, 'bootstrap-hand', (dir) => rmSync(join(dir, MANIFEST), { force: true }));
  publish(remote, [B]);
  assert.deepEqual(assets(remote), [A, B].sort());
  assert.deepEqual(manifest(remote), { current: [B], carried: [A] });
});

test('assets: only hashed file names that really are in play/assets/ are restored from the live manifest', () => {
  const remote = bare('hostile', NO_FORCE_HOOK);
  publish(remote, [A]);
  tamper(remote, 'hostile-hand', (dir) => {
    put(join(dir, 'play', 'old-page.html'), 'old');
    put(join(dir, 'play', 'assets', 'plain.js'), 'no hash');
    put(join(dir, 'play', 'assets', 'sub', 'deep-DDDDdddd.js'), 'deep');
    put(join(dir, 'play', 'stray-EEEEeeee.js'), 'outside assets');
    const current = [A, '../old-page.html', '../stray-EEEEeeee.js', 'plain.js', 'sub/deep-DDDDdddd.js', 'gone-FFFFffff.js', 7, null];
    writeFileSync(join(dir, MANIFEST), JSON.stringify({ current, carried: [] }));
  });
  publish(remote, [B]);
  assert.deepEqual(assets(remote), [A, B].sort());
  assert.ok(!files(remote).includes('play/old-page.html'));
  assert.ok(!files(remote).includes('play/stray-EEEEeeee.js'));
  assert.deepEqual(manifest(remote), { current: [B], carried: [A] });
});

test('assets: an unreadable live manifest warns, carries nothing and still publishes', () => {
  for (const [i, text] of ['{nope', '[]', '{"current":"x","carried":[]}', 'null'].entries()) {
    const remote = bare(`corrupt${i}`, NO_FORCE_HOOK);
    publish(remote, [A]);
    tamper(remote, `corrupt${i}-hand`, (dir) => writeFileSync(join(dir, MANIFEST), text));
    const r = publish(remote, [B]);
    assert.match(r.out, /warning: play\/assets-manifest\.json on the live site is unreadable; no previous asset files are kept this time/, text);
    assert.deepEqual(assets(remote), [B], text);
    assert.deepEqual(manifest(remote), { current: [B], carried: [] }, text);
  }
});

test('assets: a --base redeploy over an unreadable manifest does not record two builds as one', () => {
  const remote = bare('corruptbase', NO_FORCE_HOOK);
  publish(remote, [A]);
  publish(remote, [B]);
  tamper(remote, 'corruptbase-hand', (dir) => writeFileSync(join(dir, MANIFEST), '{nope'));
  const before = tip(remote);
  const r = redeployFrom(remote, liveCopy(remote, 'corruptbase-live'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /nothing to publish/);
  assert.equal(tip(remote), before);
  publish(remote, [C]);
  assert.deepEqual(assets(remote), [C]);
  assert.deepEqual(manifest(remote), { current: [C], carried: [] });
});

test('assets: a rollback with --base over an unreadable live manifest leaves no file that neither list names', () => {
  const remote = bare('corruptrollback', NO_FORCE_HOOK);
  publish(remote, [A]);
  publish(remote, [B]);
  const older = liveCopy(remote, 'corruptrollback-older'); // B, carrying A
  publish(remote, [C]);
  tamper(remote, 'corruptrollback-hand', (dir) => writeFileSync(join(dir, MANIFEST), '{nope'));
  const r = redeployFrom(remote, older);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /no previous asset files are kept this time/);
  assert.deepEqual(assets(remote), [B]);
  assert.deepEqual(manifest(remote), { current: [B], carried: [] });
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n${e.stack || e}`); }
}
rmSync(ROOT, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${tests.length} failed.` : `\nall ${tests.length} passed.`);
process.exit(failed ? 1 : 0);
