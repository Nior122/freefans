/**
 * Shared helpers for the build-time SEO scripts (sitemap, prerender, check).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MOCK_DATA_FILE = path.join(ROOT, 'services', 'mockData.tsx');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const DIST_DIR = path.join(ROOT, 'dist');

/**
 * Fallback origin. The site is served on the custom subdomain; pages.dev remains
 * reachable only as the redirect source, so it must never be the canonical host.
 */
export const DEFAULT_SITE_URL = 'https://fans.amateurbae.com';

/**
 * Google Search Console verification token.
 *
 * This token belongs to the https://fansleak.pages.dev URL-prefix property. A new
 * custom domain needs its own token if it is verified as a URL-prefix property -
 * override it at build time with GOOGLE_SITE_VERIFICATION rather than editing
 * this line, so the source does not have to change per property.
 *
 * A Domain property (verified by a DNS TXT record) needs no token at all and is
 * the recommended route: one property covers every subdomain and protocol.
 */
export const VERIFICATION_TOKEN =
  (process.env.GOOGLE_SITE_VERIFICATION || '').trim() ||
  'W8NUKGvl4cHSmctRzfmeO4Gw1zYinIrgFafJi_mMNa0';
export const SITE_NAME = 'FA';
export const DEFAULT_OG_IMAGE = '/og-image.png';

/**
 * Cloudflare Pages serves `dist/<route>/index.html` and 308-redirects
 * `/route` to `/route/`. Every canonical, sitemap entry and internal link must
 * therefore use the trailing-slash form so the indexed URL is the one actually
 * served (no redirects, no canonical/URL mismatch).
 */
// Only real asset types are treated as files: a profile id may legitimately
// contain a dot (e.g. "emanuela.ebony") and must still get a trailing slash.
const FILE_EXTENSIONS = new Set([
  'xml', 'txt', 'json', 'webmanifest', 'html', 'js', 'mjs', 'css',
  'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'svg', 'ico', 'mp4', 'webm', 'woff', 'woff2',
]);

export function isFilePath(routePath) {
  const match = routePath.match(/\.([a-z0-9]+)$/i);
  return Boolean(match && FILE_EXTENSIONS.has(match[1].toLowerCase()));
}

export function canonicalPath(routePath) {
  const withLeadingSlash = routePath.startsWith('/') ? routePath : `/${routePath}`;
  if (withLeadingSlash === '/') return '/';
  if (isFilePath(withLeadingSlash)) return withLeadingSlash;
  return withLeadingSlash.replace(/\/+$/, '') + '/';
}

/** Absolute, trailing-slash-normalised URL for a route. */
export function absoluteUrl(siteUrl, routePath) {
  return `${siteUrl}${canonicalPath(routePath)}`;
}

/** Maps a canonical URL path to the file Cloudflare Pages will serve. */
export function distFileForPath(routePath) {
  const clean = canonicalPath(routePath);
  if (clean === '/') return 'index.html';
  if (isFilePath(clean)) return clean.replace(/^\//, '');
  return `${clean.replace(/^\//, '')}index.html`;
}

/**
 * Canonical origin used for absolute URLs.
 *
 * CF_PAGES_URL is deliberately NOT used: on Cloudflare Pages it resolves to a
 * per-deployment alias (https://ab9feb2a.fansleak.pages.dev), which is not the
 * domain the site is verified/indexed under.
 */
export function resolveSiteUrl() {
  const candidates = [process.argv[2], process.env.SITE_URL, process.env.VITE_SITE_URL];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const trimmed = candidate.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/\s]+$/i.test(trimmed)) continue;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(trimmed)) continue;
    return trimmed;
  }

  // Say so loudly. A silent fallback is how a site ends up submitting canonicals
  // for a host it is not actually being served on - which tells Google to drop
  // the pages it is serving.
  console.warn(
    '[site] SITE_URL is not set - falling back to ' +
      `${DEFAULT_SITE_URL} for every canonical, sitemap URL and og:url. ` +
      'If the site is served on another domain, set SITE_URL as a Production ' +
      'environment variable in Cloudflare Pages and redeploy.',
  );

  return DEFAULT_SITE_URL;
}

/** Reads the PROFILES array out of services/mockData.tsx. */
export function readProfiles() {
  const source = fs.readFileSync(MOCK_DATA_FILE, 'utf8').replace(/\r\n/g, '\n');
  const start = source.indexOf('const PROFILES: Profile[] = [');
  if (start === -1) throw new Error(`Could not find the PROFILES array in ${MOCK_DATA_FILE}`);
  const end = source.indexOf('\n];', start);
  if (end === -1) throw new Error('Could not find the end of the PROFILES array');

  const body = source.slice(start, end);
  const unquote = (value) => value.replace(/\\(['"`\\])/g, '$1');
  const field = (block, key) => {
    const match = block.match(new RegExp(`^ {4}${key}:\\s*'((?:[^'\\\\]|\\\\.)*)'`, 'm'));
    return match ? unquote(match[1]) : '';
  };

  /**
   * Resolve a profile's `images: SOME_CONST` reference to the JSON it maps over.
   *
   * Every profile in mockData writes `images: KITTYXKUM_IMAGES`, and each of
   * those constants is `(someData as any[]).map(...)` over a JSON file. The
   * images were therefore invisible to this parser, which is why the prerendered
   * page had no gallery in it: the walk never had the images to emit. Follow the
   * reference to its JSON import rather than duplicating 128 profile definitions
   * here.
   */
  const readProfileImages = (block) => {
    const declared = block.match(/^ {4}images:\s*([A-Za-z0-9_]+)/m);
    if (!declared) return [];
    const constant = declared[1];
    const constMatch = source.match(
      new RegExp(`const ${constant}\\s*:\\s*Image\\[\\]\\s*=\\s*\\(\\s*([A-Za-z0-9_]+)\\s+as\\s+any\\[\\]\\s*\\)`),
    );
    if (!constMatch) return [];
    const importMatch = source.match(
      new RegExp(`^import\\s+${constMatch[1]}\\s+from\\s+'([^']+\.json)';`, 'm'),
    );
    if (!importMatch) return [];
    const jsonPath = path.join(path.dirname(MOCK_DATA_FILE), importMatch[1]);
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const profiles = [];
  for (const block of body.split(/\n {2}\{\n/).slice(1)) {
    const id = field(block, 'id');
    if (!id) continue;

    profiles.push({
      id,
      name: field(block, 'name'),
      handle: field(block, 'handle'),
      bio: field(block, 'bio'),
      avatarUrl: field(block, 'avatarUrl'),
      category: field(block, 'category'),
      isVisible: !/^ {4}isVisible:\s*false\b/m.test(block),
      images: readProfileImages(block),
    });
  }

  return profiles;
}

/** The resolved Subscribe targets, so prerendered pages can link a creator page. */
export function readCreatorLinks() {
  const file = path.join(ROOT, 'services', 'creator-links.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed.links === 'object' && parsed.links ? parsed.links : {};
  } catch {
    return {};
  }
}

/**
 * Google requires an explicit adult label on sexually explicit pages, and an
 * unlabelled page still counts as explicit for SafeSearch purposes. Naming it
 * correctly keeps the site out of "incorrectly flagged" territory and is the
 * only self-declaration Google actually acts on.
 */
export const ADULT_RATING_META = '<meta name="rating" content="adult" />';

export function escapeXml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Cleans profile data for <meta>/sitemap text. The source data contains
 * mojibake (emoji decoded as CJK garbage), which would look broken in Google
 * results, so only printable ASCII survives. Templates used by the scripts
 * themselves are escaped separately and keep their typography.
 */
/**
 * Like sanitizeText but keeps the characters that survived a valid UTF-8 decode
 * of the already-corrected data. Only mojibake (CJK replacement garbage) and
 * control characters are stripped, so emoji-punctuated bios stay readable
 * instead of collapsing into space-separated fragments.
 */
export function cleanCopy(value, maxLength) {
  const cleaned = String(value || '')
    .replace(/[\u0000-\u001f\u007f-\u009f\ufffd]/g, ' ')
    // Private-use area: icon-font glyphs and undecodable bytes. `ruri` ships as
    // U+E0A0, which renders as nothing - an invisible <h1>.
    .replace(/[\ue000-\uf8ff]/g, ' ')
    .replace(/[\u4e00-\u9fff\u3040-\u30ff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // A name with no letter or digit is not usable as a heading.
  if (!/[\p{L}\p{N}]/u.test(cleaned)) return '';
  if (!maxLength || cleaned.length <= maxLength) return cleaned;
  const cut = cleaned.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim().replace(/[\s,;:|.\-]+$/, '')}…`;
}

export function sanitizeText(value, maxLength) {
  const cleaned = String(value || '')
    .replace(/[\u0000-\u001f\u007f-\u009f\ufffd]/g, ' ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!maxLength || cleaned.length <= maxLength) return cleaned;

  const cut = cleaned.slice(0, maxLength - 3);
  const lastSpace = cut.lastIndexOf(' ');
  const truncated = (lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim();
  return `${truncated.replace(/[\s,;:|.\-]+$/, '')}...`;
}
