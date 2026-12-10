/**
 * Canonical host enforcement.
 *
 * The prerendered HTML and sitemap are built with whatever `SITE_URL` the Pages
 * build had. When that value is stale - the `*.pages.dev` host from before a
 * custom domain was attached - every `<link rel="canonical">`, `og:url` and
 * JSON-LD URL points at the old host. Google then treats the pages.dev copy as
 * canonical and ignores, or drops, the custom domain.
 *
 * This rewrites the legacy host inside HTML in the response, so a deployment with
 * a misconfigured build variable still serves correct canonicals. It is a safety
 * net, not a substitute for setting `SITE_URL` on the Production environment -
 * the static files should still be built against the right origin.
 *
 * Scope caveat: `_routes.json` decides which paths invoke the Functions runtime,
 * and this operates inside that invocation. It therefore covers the routes that
 * are already on the quota (`/profile/*`, `/sitemap.xml`, `/api/*`) - the profile
 * pages, which are the ones that need to rank. The prerendered static pages (`/`,
 * `/search/`, `/hashtags/`, `/more/`) are served without invoking Functions, so
 * their canonicals stay wrong until the deployment is rebuilt with the correct
 * `SITE_URL`. That rebuild is the real fix; this keeps the money pages correct in
 * the meantime without putting every page view on the Workers quota.
 *
 * Scoped deliberately:
 *   - only `*.pages.dev` origins are rewritten, so no other URL in the markup can
 *     be mangled;
 *   - only HTML, and only when the response is a 200;
 *   - the target is `env.SITE_URL` when that is a real domain, otherwise the
 *     request origin, so a preview deployment keeps its own host.
 */
import { canonicalOrigin } from './_lib/siteOrigin';

interface PagesEnv {
  SITE_URL?: string;
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
  next(): Promise<Response>;
}

/**
 * Any *.pages.dev origin in the markup is a leftover from a build that ran with a
 * stale (or missing) SITE_URL - including this project's own permanent alias.
 */
const ALIAS_IN_HTML = /https:\/\/[a-z0-9-]+\.pages\.dev/gi;

export async function onRequest(context: PagesContext): Promise<Response> {
  const response = await context.next();

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html') || response.status !== 200) return response;

  const siteUrl = canonicalOrigin(context.request.url, context.env.SITE_URL);

  // Nothing to do when the canonical origin is itself an alias (a preview build).
  if (/\.pages\.dev$/i.test(new URL(siteUrl).hostname)) return response;

  const html = await response.text();
  const rewritten = html.replace(ALIAS_IN_HTML, siteUrl);
  if (rewritten === html) return response;

  const headers = new Headers(response.headers);
  // The body changed, so any length/etag from the asset response is now wrong.
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(rewritten, { status: response.status, headers });
}
