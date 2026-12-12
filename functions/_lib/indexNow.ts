/**
 * IndexNow: tell search engines a URL changed, instead of waiting to be crawled.
 *
 * https://www.bing.com/indexnow/getstarted
 *
 * The protocol is small: host a text file containing a key at the site root, then
 * POST that key plus the changed URLs to api.indexnow.org. Bing, Yandex, Seznam
 * and Naver share one endpoint, so a single call reaches all of them. Google does
 * not participate.
 *
 * Two rules from the guidance matter more than the mechanics:
 *
 *  - Submit only URLs that changed (added, updated, deleted). Backfilling last
 *    year's URLs is explicitly discouraged, and every submission spends crawl
 *    quota.
 *  - Submitting does not guarantee indexing. It raises the priority of the URLs
 *    the engines already know about; it is not a request for inclusion.
 */

/** The key. Public by design - it is served at /<key>.txt and must match. */
export const INDEXNOW_KEY = 'c6a4732b67ba8f252f4c5b84c498d139';

/** Hosts are restricted to the site's own origin, so a caller cannot submit elsewhere. */
export function indexNowKeyPath(key = INDEXNOW_KEY): string {
  return `/${key}.txt`;
}

/**
 * Submit changed URLs to the shared IndexNow endpoint.
 *
 * Never throws. A profile or advert save must not fail because a search engine
 * was unreachable or rate-limited; the save is the user's work and indexing is
 * best effort. The outcome is returned so it can be recorded and inspected.
 */
export async function submitIndexNow(
  origin: string,
  paths: string[],
  options: { key?: string; fetchImpl?: typeof fetch } = {},
): Promise<{ ok: boolean; status: number; submitted: number; error?: string }> {
  const key = options.key || INDEXNOW_KEY;
  const fetchImpl = options.fetchImpl || fetch;

  let canonicalOrigin = '';
  try {
    canonicalOrigin = new URL(origin).origin;
  } catch {
    canonicalOrigin = '';
  }
  const host = canonicalOrigin ? new URL(canonicalOrigin).host : '';

  /* Same origin only.
     The endpoint answers 422 for a URL on another host, but by then the site has
     already named someone else's domain in a submission made in its own name.
     Filtering here makes that impossible rather than merely unlikely. */
  const keyFile = indexNowKeyPath(key);
  const urlList = [...new Set(
    paths
      .map(path => {
        try {
          return new URL(path, canonicalOrigin || origin);
        } catch {
          return null;
        }
      })
      .filter((url): url is URL => Boolean(url))
      .filter(url => url.origin === canonicalOrigin)
      // The key file proves ownership; it is not a page to index.
      .filter(url => url.pathname !== keyFile)
      .map(url => `${url.origin}${url.pathname}${url.search}`),
  )];

  if (!host || !urlList.length) {
    return { ok: false, status: 0, submitted: 0, error: 'No same-origin URLs to submit.' };
  }

  // IndexNow accepts at most 10,000 URLs per request.
  if (urlList.length > 10000) {
    return { ok: false, status: 0, submitted: 0, error: 'Too many URLs for one request.' };
  }

  try {
    const response = await fetchImpl('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host,
        key,
        keyLocation: `${canonicalOrigin}${keyFile}`,
        urlList,
      }),
    });
    return { ok: response.ok, status: response.status, submitted: urlList.length };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      submitted: 0,
      error: error instanceof Error ? error.message : 'IndexNow request failed.',
    };
  }
}
