/**
 * Canonical host enforcement.
 *
 * The prerendered HTML and the sitemap are generated at build time with whatever
 * `SITE_URL` the Pages build had. When that value is stale - typically the
 * `*.pages.dev` host from before a custom domain was attached - every
 * `<link rel="canonical">`, `og:url`, JSON-LD URL and sitemap `<loc>` points off
 * the domain the site is actually served on. Google then treats the pages.dev
 * copy as canonical and refuses the custom domain: Search Console reports
 * "URL is not on this site", and sitemap submission is rejected outright.
 *
 * This rewrites any `*.pages.dev` origin inside the response, so a deployment
 * with a misconfigured build variable still serves correct canonicals. It is a
 * safety net, not a substitute for setting `SITE_URL` - the static files should
 * still be built against the right origin.
 *
 * It covers HTML *and* XML. XML matters as much as HTML here: `/sitemap.xml` is
 * the one file Google reads to decide whether the whole site belongs to the
 * property, and a single stale host makes it reject every URL. The rewrite is
 * anchored on the `pages.dev` host itself, so only the host can change and no
 * other byte of the document - element ordering, escaping, `<lastmod>` - can be
 * affected.
 *
 * Scope caveat: `_routes.json` decides which paths invoke the Functions runtime,
 * and this operates inside that invocation. It therefore covers the routes that
 * are already on the quota (`/profile/*`, `/sitemap.xml`, `/api/*`). The
 * prerendered static pages (`/`, `/search/`, `/hashtags/`, `/more/`) are served
 * without invoking Functions, so their canonicals stay wrong until the
 * deployment is rebuilt with the correct `SITE_URL`. That rebuild is the real
 * fix; this keeps the money pages and the sitemap correct in the meantime
 * without putting every page view on the Workers quota.
 *
 * Scoped deliberately:
 *   - only origins whose host ends in `pages.dev` are rewritten, so no other URL
 *     in the document can be mangled;
 *   - only text/html and XML, and only when the response is a 200;
 *   - the target is `env.SITE_URL` when that is a real domain, otherwise the
 *     request origin, so a preview deployment keeps its own host.
 */
import { canonicalOrigin, isAliasOrigin } from './_lib/siteOrigin';

interface PagesEnv {
  SITE_URL?: string;
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
  next(): Promise<Response>;
}

/**
 * Any *.pages.dev origin in the document is a leftover from a build that ran with
 * a stale (or missing) SITE_URL - including this project's own permanent alias.
 * Matched on the host only, so the path, query and escaping are left alone.
 */
const ALIAS_IN_DOCUMENT = /https:\/\/[a-z0-9-]+\.pages\.dev/gi;

/** Content types that carry canonical URLs as text we can safely rewrite. */
const REWRITABLE = ['text/html', 'application/xml', 'text/xml'];

export async function onRequest(context: PagesContext): Promise<Response> {
  const response = await context.next();

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!REWRITABLE.some((type) => contentType.includes(type)) || response.status !== 200) {
    return response;
  }

  const siteUrl = canonicalOrigin(context.request.url, context.env.SITE_URL);

  // Nothing to do when the canonical origin is itself an alias (a preview build).
  if (isAliasOrigin(siteUrl)) return response;

  const document = await response.text();
  const rewritten = document.replace(ALIAS_IN_DOCUMENT, siteUrl);
  if (rewritten === document) {
    // The body has already been read, so the original response cannot be
    // returned - its stream is disturbed and Pages fails to pipe it, turning
    // every page that needed no rewrite into a 500. Rebuild it from the text we
    // hold. Only the rewrite path used to do this, so a correctly configured
    // deployment (nothing to rewrite) broke every route on the quota.
    return new Response(document, { status: response.status, headers: response.headers });
  }

  const headers = new Headers(response.headers);
  // The body changed, so any length/etag from the asset response is now wrong.
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(rewritten, { status: response.status, headers });
}
