/**
 * Which origin is canonical for the current request.
 *
 * `SITE_URL` is a Cloudflare Pages variable that has to be updated by hand when
 * the site moves to a new domain. When it is stale it makes every canonical,
 * sitemap entry and og:url point at the old host - and Google then treats *that*
 * host as canonical, which is how a custom domain ends up unindexed while the
 * `*.pages.dev` alias ranks instead.
 *
 * A `*.pages.dev` origin is never a canonical host: it is either the project's
 * permanent alias or a per-deployment preview. So the rule is:
 *
 *   1. If the configured value is a real domain, trust it - it is the declared
 *      intent, and it keeps two real custom domains from self-canonicalising.
 *   2. Otherwise, if the visitor is on a real domain, use that. This is what makes
 *      a misconfigured deployment harmless rather than destructive.
 *   3. Otherwise fall back to the configured value, then the request origin, so
 *      previews keep their own host.
 */
const ALIAS_HOST = /\.pages\.dev$/i;

function normalise(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

export function isAliasOrigin(origin: string): boolean {
  try {
    return ALIAS_HOST.test(new URL(origin).hostname);
  } catch {
    return true;
  }
}

export function canonicalOrigin(requestUrl: string, configured?: string): string {
  const requestOrigin = normalise(new URL(requestUrl).origin);
  const configuredOrigin = configured && configured.trim() ? normalise(configured) : '';

  if (configuredOrigin && !isAliasOrigin(configuredOrigin)) return configuredOrigin;
  if (!isAliasOrigin(requestOrigin)) return requestOrigin;
  if (configuredOrigin) return configuredOrigin;
  return requestOrigin;
}
