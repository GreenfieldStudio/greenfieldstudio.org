// Preloaded by check-film-meta.mjs (node --import) before the real sync-ambience.mjs: replaces fetch so the
// run uses fixtures and never touches the network. META_MODE: "page" (watch page readable), "down" (every
// watch page and oEmbed title request fails; oEmbed still says the video is public), "dup" (see below).
import { readFileSync } from 'node:fs';

const feedFilm = process.env.META_FEED_ID;
const watch = readFileSync(new URL('./film-meta-watch.html', import.meta.url), 'utf8');

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const no = new Response('', { status: 404 });
  if (url.pathname === '/feeds/videos.xml') {
    const entry = (id, title) => `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title>`
      + '<published>2030-01-01T00:00:00Z</published><media:description>From the feed.</media:description></entry>';
    // "dup": the old film and another video share a title, so the feed filter drops both
    const dups = process.env.META_MODE === 'dup' ? entry('AAAAAAAAAAA', 'Same Name') + entry('BBBBBBBBBBB', 'Same Name') : '';
    return new Response(`<feed>${entry(feedFilm, 'Feed film, 1 Hour')}${dups}</feed>`);
  }
  if (url.hostname === 'i.ytimg.com') return no; // the committed thumbnails are kept
  if (url.pathname === '/oembed') {
    return process.env.META_MODE === 'down' ? new Response('not json') : new Response('{}');
  }
  if (url.pathname === '/watch') {
    console.log(`film-meta-stub: watch-request ${url.searchParams.get('v')}`);
    if (process.env.META_MODE === 'down') return new Response('', { status: 429 });
    // "notitlehours": the new title no longer says how long the film is
    // "sametitle": the new title is the title of the feed film
    const page = process.env.META_MODE === 'notitlehours' ? watch.replace(', 3 Hours', '')
      : process.env.META_MODE === 'sametitle' ? watch.replace('New Title | Rain & Fire, 3 Hours', 'Feed film, 1 Hour') : watch;
    return url.searchParams.get('v') === 'AAAAAAAAAAA' ? new Response(page) : no;
  }
  throw new Error(`film-meta-stub: unexpected request ${url}`);
};
