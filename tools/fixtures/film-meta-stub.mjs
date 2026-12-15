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
    // "gonelast": the watch page is refused for every film; oEmbed says the oldest film AAAAAAAAAAA is gone
    if (process.env.META_MODE === 'gonelast' && url.searchParams.get('url').endsWith('AAAAAAAAAAA')) return no; // the oldest film
    return process.env.META_MODE === 'down' ? new Response('not json') : new Response('{}');
  }
  if (url.pathname === '/watch') {
    console.log(`film-meta-stub: watch-request ${url.searchParams.get('v')}`);
    if (process.env.META_MODE === 'down' || process.env.META_MODE === 'gonelast') return new Response('', { status: 429 });
    // "notitlehours": the new title no longer says how long the film is
    // "sametitle": the new title is the title of the feed film
    // "corrected": the new title states another length ("2 Hours")
    // "nodesc": the page has a title and an empty description
    // "unlistedfirst": every other film's page says "unlisted"; only the oldest film's page is public
    const mode = process.env.META_MODE;
    const v = url.searchParams.get('v');
    const page = mode === 'notitlehours' ? watch.replace(', 3 Hours', '')
      : mode === 'corrected' ? watch.replace(', 3 Hours', ', 2 Hours')
      : mode === 'nodesc' ? watch.replace(/"shortDescription":".*?","thumbnail"/, '"shortDescription":"","thumbnail"')
      : mode === 'sametitle' ? watch.replace('New Title | Rain & Fire, 3 Hours', 'Feed film, 1 Hour') : watch;
    if (mode === 'unlistedfirst' && v !== 'AAAAAAAAAAA') return new Response(watch.replaceAll('AAAAAAAAAAA', v).replace('"isUnlisted":false', '"isUnlisted":true'));
    return v === 'AAAAAAAAAAA' ? new Response(page) : no;
  }
  throw new Error(`film-meta-stub: unexpected request ${url}`);
};
