# web-ambient hand-over 2026-11-26

Package `web-ambient-2026-11-26`, built from web-ambient commit `177f740` (working tree had uncommitted changes).
Live ambient scenes drawn in the browser by our own code (plain HTML/CSS/JS, raw WebGL, AudioWorklet; no build step,
no libraries, no third-party requests). The CEO decides whether and when this is merged (merge = live).

## Where it can live

Suggested path: `/ambience/live/<scene>/` (CEO-approved proposal, Oct 13), with `site/shared/` at `/ambience/live/shared/`
and `site/links.json` at `/ambience/live/links.json`. All paths inside are relative. The film button points to
`../../<film slug>/`, the site's own film page, once installed there.

## Files

28 files to publish (this README included, as the MANIFEST.json list; 262.1 KB); 84 test-only files (`publish: false` in MANIFEST.json: tools/, site/selftest/, site/shared/gputime.js) stay off the site.

- `site/rain-window/`: Rain on the Cabin Window
- Not in this package (later round): candlelit-study, fireplace, reef, snow-window; links.json and the hub list only the scenes above.
- `site/shared/`: loop, clock, WebGL and audio helpers, funnel card, ui.css (site tokens), fonts with their OFL licences
- `site/links.json`: every outbound URL in one place (`null` hides a button)
- `site/index.html`: hub page

## Budgets measured

### rain-window

- Static load estimate (raw bytes, loadsize.mjs): 148.5 KB (budget 300.0 KB)
- Measured 2026-10-19 in Chrome/155.0.8059.80 (headless, this PC):
  - Transferred at load (phone emulation): 88.0 KB; folder on disk 256.6 KB
  - Phone FCP 0.88 s, first live frame 1.68 s (390x844 DPR 3, touch, CPU 4x, 1.6 Mbps / 750 Kbps / 150 ms, cache off)
  - Desktop GPU frame time p50 0.597 ms, p95 3.964 ms at 1920x1080 (EXT_disjoint_timer_query_webgl2); gate: p50 <= 1.5 ms and p95 <= 5 ms: PASS
  - Desktop scene fps 28.9 (headless harness; an empty test page tops out at about 57 fps there, so this is not a device number)
  - Frames while hidden 0, off-screen 0
  - Reduced motion: 0 frames before Start, Start button shown

## Site rules

- Page weight at load ≤ 300 KB: see the numbers above (static estimate per page; transferred bytes where measured).
- No third party: no outbound URL in the published HTML/CSS/JS except the channel link; every other URL is in links.json. No cookies, no trackers. The only tracking parameter: the brass film button of rain-window carries the UTM query from links.json film.utm (CEO order Nov 10, WR-826).
- Stored in the visitor's browser (localStorage, never sent anywhere; every access in try/catch, the page works without it): `wa-mix-rain-window` (sound-mix slider levels). Worth one line on the site's privacy page.
- Reduced motion and Save-Data: the scene never starts by itself; the poster shows with a "Start the scene" button.
- Brass once: only "Watch the full film" carries `wa-btn-brass` (funnel.js); Subscribe and Wallpaper are plain buttons.
- Play-link rule not affected: the package adds no Play links to the film pages; film buttons go to the site's own film pages.
- Copy: every sight and sound named is listed in the scene's contents.json (claims_check.mjs); no "No Loops", no "4K"/"60 fps" about the samples.

## What the Website must add

- Menu and footer via `tools/sync-chrome.mjs`.
- Sitemap entries for each scene page and the hub.
- The pages in the `PAGES` list of `tools/audit.mjs`.
- A "Try it live" link per world on `/ambience/` (and on each matching film page, if wanted).
- Fill or keep the `wallpaper` URLs in links.json (CEO); `null` keeps the button hidden.

## Checking the package

- `node tools/package.mjs --verify .` from the web-ambient project, or compare MANIFEST.json sha256 values yourself.
- `node tools/check.mjs` (and `--browser` under the RENDER-LOCK rules) runs from inside this folder.

# Candlelit Study take-in, 2026-12-02 (WR-1552)

Package `web-ambient-2026-12-02` (scenes candlelit-study and rain-window), built from web-ambient commit `435ad2a`
(PR https://github.com/GreenfieldStudio/web-ambient/pull/2, a draft). What was taken in:

- `ambience/live/candlelit-study/` (20 files incl. the plaster map and nine prop images), `ambience/live/index.html` (hub, two cards) and
  `ambience/live/links.json` (the study entry): the package's files, MANIFEST sha256 verified before committing (git stores text as LF here, the
  package's CRLF text files are LF in the blob; the 2 images and the map are binary and identical).
- NOT taken from the package: `shared/*` and the rest of `rain-window/`. That package was built from a tree that lacks the WR-1272 fixes
  of the 2026-11-26 take-in above (Sound on after Pause all, Resume, mono fold, trail beads), so copying them would have reverted the
  live rain scene. The study runs on the files already here, plus one change to `rain-window/drops.js`: the study's `dropPow` option
  (size-draw exponent, default 2 = the old behaviour, so the rain scene is unchanged; 2 lines, from the package's drops.js) and, from
  WR-1860 (web-ambient PR 2), the `trailW` option (a trail's half width as a share of its drop's radius, default 0.34 = the old
  behaviour; the study passes 0.20). `candle.js` and `scene.js` are the web-ambient PR 2 files after WR-1860.
- `tools/audit.mjs` lists the study page; `tools/check-film-links.mjs` checks it is noindex and not in the sitemap. The study has no film
  (`film: null`), so no film page gets a "Try it live" link.

## Third-party texture

`ambience/live/candlelit-study/textures/plaster_wall.jpg`: study wall plaster map, CC0 1.0 (derived), built by `tools/plaster_map.py` from two files of
Poly Haven (https://polyhaven.com) grey_plaster_03, licence CC0 1.0 (https://polyhaven.com/license), downloaded Fri Nov 27 2026:

- `grey_plaster_03_diff_1k.jpg` (tone detail), 486612 bytes: https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/grey_plaster_03/grey_plaster_03_diff_1k.jpg
- `grey_plaster_03_nor_gl_1k.jpg` (surface normal), 467515 bytes: https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/grey_plaster_03/grey_plaster_03_nor_gl_1k.jpg

Stored in the visitor's browser (never sent anywhere): `wa-mix-candlelit-study` (sound-mix slider levels), same kind as the rain scene's; the privacy page's live-scene line covers it.

# Candlelit Study update, 2026-12-03 (WR-1552, website-ready phase B)

Package `web-ambient-2026-12-03` (scenes candlelit-study and rain-window), built from web-ambient commit `25fb105`
(branch `claude/wr1552-plaster`, PR https://github.com/GreenfieldStudio/web-ambient/pull/2 including PR 4), MANIFEST sha256 verified.

- Taken in: the study files that changed since the last take-in: `candle.js`, `contents.json` (three books), `drawn.md`, `plaster.js` (map on
  texture unit 6, so 8-unit devices draw it) and `scene.js` (desk edge and back lip, shadows, shelf, sill, rainy window). The other study files,
  the hub and `links.json` already equal the package.
- Not taken, as before: `shared/*` and the rest of `rain-window/`. `rain-window/drops.js` is unchanged by this update (its `dropPow`, `trailW`
  and `beads()` additions are already here; it keeps the WR-1272 fixes the package's copy lacks).
- The plaster map is unchanged (sha256 `ab5c19465910d2dc8e2cf4c9b1643a2d0541259b1c1251346d2b57015cb75a1f`), same sources and licence as above.

# Candlelit Study go-live fixes, 2026-12-03 (WR-1893, WR-1552)

From web-ambient `c297013` (branch `claude/wr1893-golive`, PR https://github.com/GreenfieldStudio/web-ambient/pull/5), no new package.

- Copied: `candlelit-study/candle.js`, `scene.js`, `hand.js`, `warm.js` (new) and `share.jpg`.
- By hand: `candlelit-study/index.html` (static cover, loading words, noscript style) and `shared/core.js` (the `!st.shown` condition in
  `tick()`, the cover in `start()`, the context-restore line). The website's `core.js` is newer: do not copy that file.

# Candlelit Study sound, 2026-12-03 (WR-1898, WR-1552)

From web-ambient branch `claude/wr1898-study-rain-c` (PR https://github.com/GreenfieldStudio/web-ambient/pull/6), no new package.

- Copied: `candlelit-study/rain.js` (new: the study's own rain voice, clip C of the owner's listening card), `sound.js`, `scene.js`
  (mixer: Rain and Wind, the Room slider is gone). By hand: one phrase in `candlelit-study/drawn.md` (soft wind).
- Not taken: `shared/*` (the website's `mixer.js` already has the per-layer `def`). `rain-window/` is unchanged; the study no longer
  imports `rain-window/sound.js`.
- Stored in the visitor's browser: still `wa-mix-candlelit-study` (slider levels, now `rain` and `wind`).

# Candlelit Study piano mode, 2026-12-03 (WR-1871, WR-1552)

From web-ambient branch `claude/wr1871-study-piano` (PR https://github.com/GreenfieldStudio/web-ambient/pull/3), no new package.

- Copied: `candlelit-study/composer.js`, `piano.js`, `modes.js` (all new), `sound.js`, `scene.js` and `contents.json`. By hand: one
  sentence in `candlelit-study/drawn.md`; `shared/mixer.js` (`own()`, `box`, `set()`, `keep()`) and `shared/audio.js` (a mix set while the
  worklet loads is sent afterwards). The website's `shared/*` is newer: do not copy those files from web-ambient.
- Nothing recorded or sampled: the piano is our own synthesis and our own rules (web-ambient `LICENSES.md`).
- Weight: `modes.js` is requested after `load`; `piano.js` and `composer.js` come with the sound worklet on the Sound on tap.
- Stored in the visitor's browser: also `wa-mode-candlelit-study` (rain or piano); the privacy page line names it.

# Candlelit Study still and loading words, 2026-12-03 (WR-1895)

From web-ambient branch `claude/wr1895-study-load` (PR https://github.com/GreenfieldStudio/web-ambient/pull/7). Changed here only
after that, to port back to web-ambient before the next take-in:

- `candlelit-study/loadguard.js`: a failed `shared/funnel.js` (the scene runs without it) is not reported as a picture that did not
  load, and while the graphics context is lost the runtime's own words stay. Test: `tools/check-film-links.mjs`.

# Merge-ready review, 2026-12-03 (WR-1552)

Changed here only, to port back to web-ambient before the next take-in:

- `candlelit-study/scene.js`: `window.WAFunnel?.mount(...)`. With `shared/funnel.js` blocked or lost, the top-level call threw,
  `run()` never ran and the loading words stayed for ever. Test: `tools/check-film-links.mjs`. `rain-window/scene.js` has the same
  unguarded call on `main` and is left as it is.

# Page policy and comment wording, 2026-12-03 (WR-1906)

Changed here only, to port back to web-ambient before the next take-in:

- Comment wording (no code change) in `candlelit-study/candle.js`, `composer.js`, `hand.js`, `modes.js`, `piano.js`, `rain.js`,
  `scene.js` (also inside shader source), `sound.js`, `rain-window/sound.js` and `shared/funnel.js`. A straight copy of those files
  brings the old wording back; `tools/check-served-comments.mjs` (in `npm test`) then fails and names the lines.
- The three live `index.html` files carry the site's Content-Security-Policy tag. After copying one from a package, run
  `node tools/sync-csp.mjs`; `tools/check-csp.mjs` fails without the tag, and on inline scripts or inline event handlers.

# Candlelit Study sleep timer, sleep screen and piano fixes, 2026-12-03 (WR-1913)

From web-ambient branch `claude/wr1913-study-sleep` (PR https://github.com/GreenfieldStudio/web-ambient/pull/9).

- Copied: `candlelit-study/night.js` (new), `piano.js`, `composer.js` (the WR-1906 header wording of the last two is ported back
  there). By hand: two lines in `candlelit-study/scene.js` and the `night` hook in `shared/audio.js` (the website's copy is newer:
  do not copy it from web-ambient).
- Weight: `night.js` is requested after `load`; merged with `main` f70077a the study page measures 299.57 KB (phone) and 298.26 KB
  (desktop) of 300, counted as `tools/audit.mjs` counts (Dec 4). A run where `shared/links.json` (1.14 KB) arrives before `load`
  counts it too and goes over on the phone; `main` alone does the same (299.28 KB without it).
- The sleep timer is Off on every visit (owner, Dec 3; the choice is not stored); 30, 45 and 60 min are one tap away. With Off
  no timer ends the sound and the sleep screen never comes by itself.
- Not fixed here: the owner's report (Dec 3) that the piano stops on a locked Android phone. Cause not reproduced.

# Candlelit Study look and timer words, 2026-12-05 (WR-1860 to WR-1867, WR-1936)

From web-ambient PRs https://github.com/GreenfieldStudio/web-ambient/pull/13, /pull/14 and /pull/15 (not merged there yet), no new
package.

- By three-way merge (web-ambient 9d1ee5d to ada8074): `candlelit-study/candle.js`, `scene.js` and `rain-window/drops.js` (the study
  imports it; the Rain Window page runs it too). Where both sides had reworded a comment, the web-ambient text was taken.
- `candlelit-study/night.js`: only the two timer lines of /pull/15. The fade re-lay changes of web-ambient#10 in this file are not
  on the website yet: website PR 41 changes `shared/audio.js` only (the resume hang), not `night.js`. (Dec 5 state. Since
  then the re-lay is on the website, website PR 43: `night.js` here has it, do not port it a second time.)
- Changed here only, to port back to web-ambient before the next take-in: one comment line in `candlelit-study/candle.js` (WR-1860).
- Weight at load, `tools/audit.mjs` (Dec 5): study 296 KB desktop, 297 KB phone, of 300.
- `still-wide.webp`, `still-tall.webp` and `share.jpg` still show the Dec 3 look. (Dec 5 state; replaced on Dec 10, see below.)

# Candlelit Study pictures, 2026-12-10 (WR-2283)

- `still-wide.webp`, `still-tall.webp` and `share.jpg` are new captures of this branch's page (GPU Chrome, stage over the whole
  viewport at 1600x630, 360x485 dpr 2 and 1920x1008, `?holdscale=1&t0=600`), scaled to 800x315, 360x485 and 1200x630.
- Weight at `load`, counted as `tools/audit.mjs` counts, five runs each with `main` merged in: desktop 298.0 to 299.2 KB,
  phone 299.2 KB (`links.json` counted in the higher numbers), of 300. The two stills are smaller than before to stay under.

# Live scene follow-ups, 2026-12-10 (WR-1903)

- Changed here and in web-ambient (draft PR from `claude/wr1903-study-followups`, stacked on the WR-2283 pictures branch):
  `candlelit-study/scene.js` (desk front edge measured from the picture's foot; piano choice held before `modes.js` loads, and
  a line when it does not load), `modes.js` (piano level kept for the visit), `loadguard.js` (paused words), `index.html`
  (high-contrast mark on chosen sound buttons), the hub's study card (the study still) and `rain-window/scene.js`
  (`WAFunnel?.mount`).
- web-ambient PR 21 (Christmas, pickers) edits `scene.js`, `modes.js` and `sound.js` too: take it in by three-way merge.
- Weight is tight: some older comments in the study `index.html` and `loadguard.js` were shortened to pay for the new lines.
