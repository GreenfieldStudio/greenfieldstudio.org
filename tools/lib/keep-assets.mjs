// Keep the previous game build's hashed asset files published, one generation back.
//
// The game's file names carry a content hash, and GitHub Pages lets a browser reuse the old
// play/index.html for ten minutes. A page loaded just before a publish then asks for chunks of the
// build before it, so those must still be there. play/assets-manifest.json says which files belong to
// the live build (`current`) and which are kept from the one before (`carried`). The next game build
// carries `current` only, so the folder never holds more than two builds.
//
// This is the only place that decides what is kept. It reads nothing and writes nothing.

export const ASSET_DIR = 'play/assets';
export const MANIFEST = 'play/assets-manifest.json';

// A bare file name with a Vite content hash. No slash, so nothing outside play/assets/ can be named.
const HASHED = /^[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(?:js|css|woff2?|png|jpg|svg|webp|mp3|ogg|wasm|json)$/;
const hashed = (list) => list.filter((n) => typeof n === 'string' && HASHED.test(n));

// null for anything that is not {current: [...], carried: [...]}.
function parse(text) {
  try {
    const m = JSON.parse(text);
    return Array.isArray(m?.current) && Array.isArray(m?.carried) ? { current: hashed(m.current), carried: hashed(m.carried) } : null;
  } catch (_) {
    return null;
  }
}

/**
 * @param {string[]} newNames          files in the assembled play/assets/
 * @param {string|null} borrowedText   manifest that came in with play/ (`--base`), null after a fresh sync-game
 * @param {string|null} liveText       manifest on the live site, null if it has none
 * @param {string[]} liveNames         files in the live play/assets/
 * @returns {{restore: string[], remove: string[], manifest: {current: string[], carried: string[]}|null, unreadable: boolean}}
 *   restore: take these from the live site; remove: drop these from the assembled site;
 *   manifest: null means do not write one.
 */
export function planKeep({ newNames, borrowedText, liveText, liveNames }) {
  const assembled = new Set(hashed(newNames));
  const live = new Set(hashed(liveNames));
  const came = borrowedText === null ? null : parse(borrowedText);
  // An unreadable manifest came in with play/: which files are the build's own cannot be told, so none
  // are recorded and that file stays as it is. The next fresh game build then carries nothing.
  const ownUnknown = borrowedText !== null && came === null;
  const borrowed = came?.carried ?? [];
  const own = new Set([...assembled].filter((n) => !borrowed.includes(n))); // the new build itself

  const known = liveText === null ? { current: [...live], carried: [] } : parse(liveText);
  const unreadable = known === null;
  let carried = [];
  if (!unreadable) {
    const previous = new Set(known.current);
    const sameBuild = own.size === previous.size && [...own].every((n) => previous.has(n));
    carried = [...new Set(sameBuild ? known.carried : previous)]
      .filter((n) => !own.has(n) && (live.has(n) || assembled.has(n)));
  }
  return {
    restore: carried.filter((n) => !assembled.has(n)),
    // What a --base copy had carried and is not kept now goes, also when the live list is unreadable:
    // a file left in neither list would count as part of the build on the next redeploy.
    remove: borrowed.filter((n) => assembled.has(n) && !carried.includes(n)),
    manifest: !ownUnknown && (own.size || carried.length) ? { current: [...own].sort(), carried: carried.sort() } : null,
    unreadable,
  };
}
