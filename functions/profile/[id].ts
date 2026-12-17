import { canonicalOrigin } from '../_lib/siteOrigin';
import { loadCmsProfileRecord, siteCmsConfig, type SiteCmsEnv } from '../_lib/siteCms';

interface PagesContext {
  request: Request;
  env: SiteCmsEnv;
  params?: { id?: string | string[] };
}

/**
 * Placeholder profile slugs renamed to handle slugs on 2026-12-17.
 * Checked before static assets and before any CMS record, so the permanent
 * redirect wins over a stale D1 overlay or a leftover prerendered page for
 * the old id. public/_redirects carries the same rules for requests that do
 * not invoke this Function.
 */
const RENAMED_PROFILE_SLUGS: Record<string, string> = {
  fansly_star: 'calistamelissa',
  'profile-1': 'zara_sky',
  'profile-2': 'lunaray_x',
  'profile-3': 'pixel_vixen',
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function staticAsset(context: PagesContext, request: Request): Promise<Response | null> {
  if (!context.env.ASSETS) return null;
  try { return await context.env.ASSETS.fetch(request); } catch { return null; }
}

async function staticAssetText(context: PagesContext, request: Request, paths: string[], allowedStatuses: number[]): Promise<string> {
  for (const path of paths) {
    const response = await staticAsset(context, new Request(new URL(path, request.url), request));
    if (!response || !allowedStatuses.includes(response.status)) continue;
    const text = await response.text().catch(() => '');
    if (text.trim()) return text;
  }
  return '';
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const rawId = Array.isArray(context.params?.id) ? context.params.id[0] : context.params?.id;
  const id = String(rawId || '').trim();

  const renamedTo = RENAMED_PROFILE_SLUGS[id];
  if (renamedTo) {
    const target = new URL(`/profile/${renamedTo}/`, request.url);
    target.search = new URL(request.url).search;
    return new Response(null, {
      status: 301,
      headers: {
        location: target.toString(),
        'cache-control': 'public, max-age=86400',
      },
    });
  }

  const assetResponse = await staticAsset(context, request);

  let record = null;
  if (id && siteCmsConfig(env).databaseConfigured) {
    try { record = await loadCmsProfileRecord(env, id); } catch { record = null; }
  }

  if (record && (record.status === 'hidden' || record.status === 'deleted')) {
    // A direct request for canonical /404 is a 200 asset response in Pages;
    // accept it here while still returning a real 404 for the hidden profile.
    const notFoundHtml = await staticAssetText(context, request, ['/404', '/404.html'], [200, 404]);
    return new Response(notFoundHtml || 'Profile not found', {
      status: 404,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  }

  if (assetResponse && assetResponse.status !== 404) return assetResponse;

  if (record?.status === 'published' && record.origin === 'cms' && record.profile) {
    // Pages canonicalizes /index.html to /, often with an empty redirect body.
    // Fetch the canonical root shell first and never return an empty 200 page.
    const shellHtml = await staticAssetText(context, request, ['/', '/index.html'], [200]);
    if (shellHtml.includes('<div id="root"></div>')) {
      const profile = record.profile;
      const siteUrl = canonicalOrigin(request.url, env.SITE_URL);
      const canonical = `${siteUrl}/profile/${encodeURIComponent(profile.id)}/`;
      const title = `${profile.name} (${profile.handle}) — FA`;
      const description = profile.bio.slice(0, 180);
      const html = shellHtml
        .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`)
        .replace(/<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${escapeHtml(description)}" />`)
        .replace(/<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${escapeHtml(canonical)}" />`)
        .replace(/<meta\s+property=["']og:image["'][^>]*>/i, `<meta property="og:image" content="${escapeHtml(profile.heroUrl || profile.avatarUrl)}" />`);
      return new Response(html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=0, must-revalidate',
          'x-robots-tag': 'index, follow',
        },
      });
    }
  }

  return assetResponse || new Response('Profile not found', { status: 404, headers: { 'x-robots-tag': 'noindex, nofollow' } });
}
