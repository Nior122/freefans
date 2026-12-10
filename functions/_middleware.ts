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
 *   - only the legacy `fansleak.pages.dev` host is rewritten, so nothing else in
 *     the markup can be mangled;
 *   - only HTML, and only when the response is a 200;
 *   - the target is `env.SITE_URL`, falling back to the request origin so a
 *     preview deployment keeps its own host.
 */
interface PagesEnv {
  SITE_URL?: string;
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
  next(): Promise<Response>;
}

/** Hosts that must never be canonical once a custom domain is in place. */
const LEGACY_HOSTS = ['https://fansleak.pages.dev'];

export async function onRequest(context: PagesContext): Promise<Response> {
  const response = await context.next();

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html') || response.status !== 200) return response;

  const siteUrl = (context.env.SITE_URL || new URL(context.request.url).origin).replace(/\/+$/, '');

  // Nothing to do when the build already used the right origin.
  const stale = LEGACY_HOSTS.filter((host) => host !== siteUrl);
  if (!stale.length) return response;

  let html = await response.text();
  let changed = false;
  for (const host of stale) {
    if (!html.includes(host)) continue;
    html = html.split(host).join(siteUrl);
    changed = true;
  }
  if (!changed) return response;

  const headers = new Headers(response.headers);
  // The body changed, so any length/etag from the asset response is now wrong.
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(html, { status: response.status, headers });
}
