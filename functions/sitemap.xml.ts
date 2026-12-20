import { canonicalOrigin } from './_lib/siteOrigin';
import { loadCmsProfileRecords, siteCmsConfig, type SiteCmsEnv } from './_lib/siteCms';
import { cmsSitemapImageEntries, escapeXml } from './_lib/cmsProfileSeo';

interface PagesContext {
  request: Request;
  env: SiteCmsEnv;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  let staticResponse: Response | null = null;
  try { staticResponse = env.ASSETS ? await env.ASSETS.fetch(request) : null; } catch { staticResponse = null; }
  if (!staticResponse?.ok) {
    return staticResponse || new Response('Sitemap unavailable', { status: 404 });
  }

  let xml = await staticResponse.text();
  const siteUrl = canonicalOrigin(request.url, env.SITE_URL);

  /**
   * The served sitemap is the file the *build* emitted, so every <loc> carries
   * whatever SITE_URL that build had. A stale build value - typically the
   * *.pages.dev host left over from before a custom domain - makes every entry
   * point off-site, which Search Console reports as "URL is not on this site"
   * and refuses to index. Re-point every entry at the canonical origin actually
   * configured for this deployment, keeping the path (and any trailing slash)
   * exactly as built.
   *
   * `env.SITE_URL` is not trusted on its own: a value that is still the
   * *.pages.dev alias is exactly the failure this is meant to prevent, so the
   * request origin is used instead in that case (see `canonicalOrigin`).
   */
  xml = xml.replace(/<loc>([^<]*)<\/loc>/g, (match, loc) => {
    try {
      const path = new URL(String(loc).trim()).pathname;
      const rebased = `${siteUrl}${path}`;
      return `<loc>${escapeXml(rebased)}</loc>`;
    } catch {
      return match;
    }
  });

  if (!siteCmsConfig(env).databaseConfigured) {
    return new Response(xml, {
      status: 200,
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        'content-disposition': 'inline',
        'cache-control': 'public, max-age=300, stale-while-revalidate=600',
      },
    });
  }

  try {
    const records = await loadCmsProfileRecords(env);
    const seen = new Set<string>();
    for (const record of records) {
      if (seen.has(record.id)) continue;
      seen.add(record.id);
      const profilePath = `/profile/${record.id}/`;
      const profileHidden = record.origin === 'cms' && record.profile?.isVisible === false;
      if (record.status === 'hidden' || record.status === 'deleted' || profileHidden) {
        const pattern = new RegExp(`\\s*<url>\\s*<loc>[^<]*${escapeRegex(profilePath)}</loc>[\\s\\S]*?</url>`, 'g');
        xml = xml.replace(pattern, '');
        continue;
      }
      if (record.status !== 'published' || record.origin !== 'cms' || !record.profile) continue;
      const loc = `${siteUrl}${profilePath}`;
      // Up to 24 visible image-type thumbnails, matching the gallery the
      // profile Function renders. A bare <loc> told Google the page exists
      // but nothing about its images, unlike every repo profile entry.
      const images = cmsSitemapImageEntries(record.profile);
      const existing = new RegExp(
        `(<url>\\s*<loc>${escapeRegex(escapeXml(loc))}</loc>[\\s\\S]*?)(</url>)`,
      );
      const existingMatch = xml.match(existing);
      if (existingMatch) {
        // Never duplicate the URL. If the static sitemap already carries it
        // without image entries, add them to that entry in place.
        if (images && !existingMatch[1].includes('<image:image>')) {
          xml = xml.replace(existing, `$1${images}\n  $2`);
        }
        continue;
      }
      const lastmod = (record.updatedAt || new Date().toISOString()).slice(0, 10);
      xml = xml.replace('</urlset>', `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.6</priority>${images}\n  </url>\n</urlset>`);
    }
  } catch {
    // The static sitemap remains valid if the optional CMS is unavailable.
  }

  return new Response(xml, {
    status: 200,
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'content-disposition': 'inline',
      'cache-control': 'public, max-age=300, stale-while-revalidate=600',
    },
  });
}
