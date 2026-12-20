import { canonicalOrigin } from '../_lib/siteOrigin';
import { loadCmsProfileRecord, siteCmsConfig, type SiteCmsEnv } from '../_lib/siteCms';
import {
  cleanText,
  cmsDisplayName,
  cmsJsonLdScript,
  cmsPrerenderStyles,
  cmsProfileContent,
  escapeHtml,
  safeMediaUrl,
} from '../_lib/cmsProfileSeo';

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

/**
 * Replace the shell's prerender block with profile-specific copy.
 *
 * The root shell served for a CMS profile is the prerendered homepage: it
 * carries a generic directory block in a data-prerender div. Leaving that
 * block in place is what made CMS profiles read as thin homepage
 * duplicates. The block contains nested divs, so it is removed by depth
 * counting rather than a non-greedy regex, which would stop at the first
 * inner close tag and leave most of the homepage copy behind. The React
 * mount point (#root) and module script are untouched.
 */
function replacePrerenderBlock(html: string, block: string): string {
  const start = html.search(/<div[^>]*\bdata-prerender\b[^>]*>/i);
  if (start === -1) {
    if (/<div id="root"><\/div>/.test(html)) {
      return html.replace(
        /(<div id="root"><\/div>)(\s*)(<script type="module"[^>]*><\/script>)?/i,
        (_match, mount, gap, moduleScript) => `${mount}${gap}${moduleScript || ''}\n    ${block}`,
      );
    }
    return html.replace(/<\/body>/i, `    ${block}\n  </body>`);
  }
  const tagPattern = /<\/?div\b[^>]*>/gi;
  tagPattern.lastIndex = start;
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        return html.slice(0, start) + block + html.slice(match.index + match[0].length);
      }
    } else if (!match[0].endsWith('/>')) {
      depth += 1;
    }
  }
  return html;
}

function setMeta(html: string, pattern: RegExp, tag: string): string {
  if (pattern.test(html)) return html.replace(pattern, tag);
  return html.replace(/<\/head>/i, `    ${tag}\n  </head>`);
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

  if (record && (record.status === 'hidden' || record.status === 'deleted'
    || (record.origin === 'cms' && record.profile?.isVisible === false))) {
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
      const name = cmsDisplayName(profile);
      const handle = cleanText(profile.handle || `@${profile.id}`, 40);
      const title = `${name} (${handle}) — FA`;
      const description = cleanText(profile.bio, 180)
        || `${name} on FA - creator profile, photo gallery and free previews. Browse photos, videos and tags, then open the full gallery.`;
      const ogImage = safeMediaUrl(profile.heroUrl) || safeMediaUrl(profile.avatarUrl) || `${siteUrl}/og-image.png`;
      let html = shellHtml
        .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`)
        // The shell is the prerendered homepage: its JSON-LD describes the
        // directory, not this profile, and its prerender styles ship with
        // the block replaced below. Both are swapped for profile versions.
        .replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/gi, '')
        .replace(/\s*<style>(?:(?!<\/style>)[\s\S])*\.prerender-content(?:(?!<\/style>)[\s\S])*<\/style>/gi, '');
      html = setMeta(html, /<meta\s+name=["']description["'][^>]*>/i, `<meta name="description" content="${escapeHtml(description)}" />`);
      html = setMeta(html, /<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${escapeHtml(canonical)}" />`);
      html = setMeta(html, /<meta\s+name=["']robots["'][^>]*>/i, '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:160, max-video-preview:-1" />');
      html = setMeta(html, /<meta\s+property=["']og:type["'][^>]*>/i, '<meta property="og:type" content="profile" />');
      html = setMeta(html, /<meta\s+property=["']og:url["'][^>]*>/i, `<meta property="og:url" content="${escapeHtml(canonical)}" />`);
      html = setMeta(html, /<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${escapeHtml(title)}" />`);
      html = setMeta(html, /<meta\s+property=["']og:description["'][^>]*>/i, `<meta property="og:description" content="${escapeHtml(description)}" />`);
      html = setMeta(html, /<meta\s+property=["']og:image["'][^>]*>/i, `<meta property="og:image" content="${escapeHtml(ogImage)}" />`);
      html = setMeta(html, /<meta\s+name=["']twitter:title["'][^>]*>/i, `<meta name="twitter:title" content="${escapeHtml(title)}" />`);
      html = setMeta(html, /<meta\s+name=["']twitter:description["'][^>]*>/i, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
      html = setMeta(html, /<meta\s+name=["']twitter:image["'][^>]*>/i, `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`);
      html = html.replace(/<\/head>/i, `    ${cmsJsonLdScript(profile, canonical, siteUrl)}\n  </head>`);
      html = replacePrerenderBlock(
        html,
        `${cmsPrerenderStyles()}\n    <div class="prerender-content" data-prerender>${cmsProfileContent(profile)}</div>`,
      );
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
