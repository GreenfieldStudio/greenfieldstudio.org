// Preloaded by check-film-meta.mjs (node --import) before the real sync-ambience.mjs: replaces fetch so the
// run uses fixtures and never touches the network. META_MODE: "page" (watch page readable), "down" (every
// watch page and oEmbed title request fails; oEmbed still says the video is public).
import { readFileSync } from 'node:fs';

const feedFilm = process.env.META_FEED_ID;
const watch = readFileSync(new URL('./film-meta-watch.html', import.meta.url), 'utf8');

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const no = new Response('', { status: 404 });
  if (url.pathname === '/feeds/videos.xml') {
    return new Response(`<feed><entry><yt:videoId>${feedFilm}</yt:videoId><title>Feed film, 1 Hour</title>`
      + '<published>2030-01-01T00:00:00Z</published><media:description>From the feed.</media:description></entry></feed>');
  }
  if (url.hostname === 'i.ytimg.com') return no; // the committed thumbnails are kept
  if (url.pathname === '/oembed') {
    return process.env.META_MODE === 'down' ? new Response('not json') : new Response('{}');
  }
  if (url.pathname === '/watch') {
    if (process.env.META_MODE === 'down') return new Response('', { status: 429 });
    return url.searchParams.get('v') === 'AAAAAAAAAAA' ? new Response(watch) : no;
  }
  throw new Error(`film-meta-stub: unexpected request ${url}`);
};
