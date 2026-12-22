#!/usr/bin/env node
/**
 * Generates public/sitemap.xml and public/robots.txt.
 *
 * Every profile declared in `services/mockData.tsx` (the PROFILES array) is
 * picked up automatically, so adding a new profile and rebuilding keeps the
 * sitemap in sync. Hidden profiles (isVisible: false) are skipped and duplicate
 * ids are emitted once.
 *
 * Usage:
 *   SITE_URL=https://fansleak.pages.dev npm run sitemap
 *   npm run build            # runs automatically via prebuild
 *
 * URLs use the trailing-slash form (Cloudflare Pages serves `<route>/index.html`
 * for `<route>/` and 308-redirects `<route>` to it), so every sitemap entry is
 * also the page's <link rel="canonical"> - no redirects, no mismatches.
 *
 * SITE_URL can also be passed as the first CLI argument. On Cloudflare Pages set
 * SITE_URL as a Production build environment variable. CF_PAGES_URL is NOT used
 * because it resolves to a per-deployment alias, not the canonical domain.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SITE_URL,
  PUBLIC_DIR,
  absoluteUrl,
  escapeXml,
  readProfiles,
  resolveSiteUrl,
  selectGalleryImages,
} from './lib/site.mjs';

const SITEMAP_FILE = path.join(PUBLIC_DIR, 'sitemap.xml');
const ROBOTS_FILE = path.join(PUBLIC_DIR, 'robots.txt');

/**
 * Image entries for one profile URL.
 *
 * A plain <urlset> tells Google the page exists but says nothing about the
 * images on it, so image discovery depended entirely on crawling the page. Each
 * gallery image is listed here with its caption as the title.
 *
 * Only files the page itself renders are listed, and the list is capped to match
 * the prerendered gallery. Pointing at images with no title, or at hundreds per
 * page, is how an image sitemap gets ignored.
 */
function imageEntries(profile, siteUrl, limit = 24) {
  // Real image thumbnails only: a video item contributes its poster, never
  // the video file; a video with no poster contributes no entry. Filtering
  // precedes the cap and duplicates are dropped (selectGalleryImages).
  const images = selectGalleryImages(profile.images, limit);
  if (!images.length) return '';
  const name = profile.name || profile.id;
  const blocks = images
    .map((image) => {
      const caption = String(image.caption || '').trim().slice(0, 120);
      // Caption plus creator name: captions repeat across creators, so the
      // name is what makes the image attributable to this profile.
      const title = caption ? `${caption} — ${name}` : `${name} gallery preview`;
      // Same-origin posters (/thumbnails/…) must be absolute in a sitemap.
      const loc = image.thumbnailUrl.startsWith('/')
        ? `${siteUrl}${image.thumbnailUrl}`
        : image.thumbnailUrl;
      return `    <image:image>
      <image:loc>${escapeXml(loc)}</image:loc>
      <image:title>${escapeXml(title)}</image:title>
    </image:image>`;
    })
    .join('\n');
  return `\n${blocks}`;
}

function buildSitemap(siteUrl, profiles) {
  const pages = [
    { path: '/', priority: '1.0', changefreq: 'daily' },
    // /search/ is deliberately absent: it is a utility page, prerendered
    // noindex, and listing it spent crawl budget on a page with no unique
    // content while inviting parameterised duplicates (?q=...).
    { path: '/hashtags', priority: '0.5', changefreq: 'weekly' },
    { path: '/more', priority: '0.3', changefreq: 'monthly' },
    // Support and policy pages. Included because a creator looking for the
    // removal route should be able to find it from a search result, not only by
    // clicking through the site.
    { path: '/help', priority: '0.4', changefreq: 'monthly' },
    { path: '/terms', priority: '0.3', changefreq: 'yearly' },
    { path: '/privacy', priority: '0.3', changefreq: 'yearly' },
    ...profiles.map((profile) => ({
      path: `/profile/${profile.id}`,
      priority: '0.8',
      changefreq: 'weekly',
      images: imageEntries(profile, siteUrl),
    })),
  ];

  const seen = new Set();
  const urls = pages
    .filter((page) => {
      if (seen.has(page.path)) return false;
      seen.add(page.path);
      return true;
    })
    .map(
      // No <lastmod>: it used to be the build date stamped on every URL,
      // which Google learns to ignore as untrustworthy. An omitted lastmod
      // is honest; a fabricated one actively discounts the sitemap.
      (page) => `  <url>
    <loc>${escapeXml(absoluteUrl(siteUrl, page.path))}</loc>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>${page.images || ''}
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls}
</urlset>
`;
}

/**
 * One agent group, repeated for each crawler we name explicitly.
 *
 * A crawler that matches a named group ignores `User-agent: *` entirely, so the
 * rules are built once and repeated rather than hand-copied - three copies of the
 * same six lines is how one of them quietly loses a rule.
 */
function robotsGroup(agent) {
  return `User-agent: ${agent}
Allow: /
Allow: /api/public/
Disallow: /admin
Disallow: /auth
Disallow: /favorites
Disallow: /api/`;
}

function buildRobots(siteUrl) {
  /**
   * `/api/public/` is allowed, and that is the whole point of this file.
   *
   * It used to be blocked by a blanket `Disallow: /api/`. The app fetches
   * `/api/public/content` on every page load to merge CMS profiles and live
   * adverts, so Googlebot's renderer could not make that call. Search Console
   * reported it in URL Inspection as "XHR - .../api/public/content  Googlebot
   * blocked by robots.txt", and a page rendered without its data is the usual
   * "Crawled - currently not indexed". The endpoint is public - no session, no
   * auth - so blocking it bought nothing.
   *
   * The admin API stays blocked: the Allow names `/api/public/` specifically and
   * the broader Disallow still covers everything else under `/api/`.
   */
  return `# crawlers: everything public is allowed, private app routes are not
# /api/ is blocked EXCEPT /api/public/, which the app fetches on every page load.
# Blocking it stopped Googlebot rendering the page data - see scripts/check-seo.mjs.
${robotsGroup('*')}

${robotsGroup('Googlebot')}

${robotsGroup('Bingbot')}

Sitemap: ${siteUrl}/sitemap.xml
`;
}

const siteUrl = resolveSiteUrl();
const profiles = readProfiles().filter((profile) => profile.isVisible && /^[A-Za-z0-9._-]+$/.test(profile.id));
const hidden = readProfiles().filter((profile) => !profile.isVisible).length;

fs.mkdirSync(PUBLIC_DIR, { recursive: true });
fs.writeFileSync(SITEMAP_FILE, buildSitemap(siteUrl, profiles), 'utf8');
fs.writeFileSync(ROBOTS_FILE, buildRobots(siteUrl), 'utf8');

if (siteUrl === DEFAULT_SITE_URL && !process.env.SITE_URL) {
  console.log(`[sitemap] SITE_URL not set - using default ${DEFAULT_SITE_URL}`);
}

console.log(
  `[sitemap] Wrote sitemap.xml + robots.txt for ${siteUrl} ` +
    `(${profiles.length} profiles, ${hidden} hidden skipped)`
);
