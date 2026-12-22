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

/**
 * Reads the PROFILES array out of services/mockData.tsx.
 *
 * Why this is a small expression resolver and not a regex: profiles declare
 * their galleries in at least six shapes in that file -
 *
 *   images: ANAIMIYA_IMAGES,                       (const = (json as any[]).map(...))
 *   images: fanslyData as Image[],                 (direct JSON import)
 *   images: (queenTahshaarData as any[]).map(...), (direct JSON import, mapped)
 *   images: URBABYDOLLXO_IMAGES,                   (const = URLS.map((url) => ...))
 *   images: [ { ... }, { ... } ],                  (inline object literal)
 *   images: MOCK_IMAGES.slice(5, 15),              (slice of a shared const)
 *   images: lovebyelenitaData,                     (imported .ts data module)
 *
 * - and three profiles are not object literals at all but references
 * (MEENFOX_PROFILE, THORRIANDJAX_PROFILE, BUNNI_EMMIE_PROFILE) spread into
 * the array. The previous parser understood exactly one shape
 * (`images: SOME_CONST` where the const mapped over a JSON import), so 92 of
 * 128 profiles prerendered with no gallery at all - name, handle, bio and
 * "the full gallery loads in the app" - and the three referenced profiles
 * were missing from the prerender and the sitemap entirely, so their URLs
 * served a real 404. Google crawled those thin stubs and declined to index
 * them ("Crawled - currently not indexed"), which is what this fixes: the
 * gallery the app shows a visitor is now in the HTML a crawler reads, for
 * every profile that has one.
 *
 * The resolver follows identifiers to their const initializer or import,
 * unwraps `as` casts, `.map(...)` and `.slice(...)`, and parses inline
 * array/object literals. It only ever reads data files already in the repo;
 * it does not evaluate arbitrary code.
 */

/** Scan `source` from `start`, calling `visit(char, index, depth)` outside strings/comments. */
function scanCode(source, start, visit) {
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1] || '';
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      i = end === -1 ? source.length : end;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      i += 1;
      while (i < source.length && source[i] !== char) {
        if (source[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      continue;
    }
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    if (visit(char, i, depth) === false) return i;
    i += 1;
  }
  return i;
}

/** The initializer text of `const NAME ... = <initializer>;` in `source`, or null. */
function constInitializer(source, name) {
  const pattern = new RegExp(`^const\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^=;]*=`, 'm');
  const match = source.match(pattern);
  if (!match) return null;
  const start = match.index + match[0].length;
  let end = source.length;
  scanCode(source, start, (char, index, depth) => {
    if (char === ';' && depth === 0) {
      end = index;
      return false;
    }
    return true;
  });
  return source.slice(start, end).trim();
}

/** Split a comma-separated list at bracket depth 0 (strings/comments respected). */
function splitTopLevel(text) {
  const parts = [];
  let partStart = 0;
  scanCode(text, 0, (char, index, depth) => {
    if (char === ',' && depth === 0) {
      parts.push(text.slice(partStart, index));
      partStart = index + 1;
    }
    return true;
  });
  parts.push(text.slice(partStart));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** Unwrap one layer of balanced outer parentheses, if the whole text is wrapped. */
function unwrapParens(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('(') || !trimmed.endsWith(')')) return trimmed;
  let closesAt = -1;
  scanCode(trimmed, 0, (char, index, depth) => {
    if (char === ')' && depth === 0) {
      closesAt = index;
      return false;
    }
    return true;
  });
  return closesAt === trimmed.length - 1 ? trimmed.slice(1, -1).trim() : trimmed;
}

const unquote = (value) => value.replace(/\\(['"`\\])/g, '$1');

/** A string field (`key: '...'` / `key: "..."`) from an object literal, or ''. */
function stringField(block, key) {
  const match = block.match(
    new RegExp(`(?:^|[,{\\n])\\s*${key}:\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`),
  );
  return match ? unquote(match[1] ?? match[2] ?? '') : '';
}

const VIDEO_EXTENSION = /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i;

export function isVideoUrl(value) {
  return VIDEO_EXTENSION.test(String(value || '').trim());
}

function safeGalleryUrl(value) {
  const url = String(value || '').trim();
  if (!url || isVideoUrl(url)) return '';
  if (/^https?:\/\/[^\s"'<>]+$/i.test(url)) return url;
  if (/^\/(?![/\\])[^\s"'<>]*$/.test(url)) return url;
  return '';
}

/**
 * The real image thumbnail for one gallery item, or '' when it has none.
 *
 * A video item may contribute its poster/thumbnail image; the video file
 * itself must never be emitted as an <img>, an ImageObject or a sitemap
 * <image:loc>. Records that put the .mp4 in thumbnailUrl (or declare no
 * thumbnail at all) therefore yield '', not the video URL. For a non-video
 * item whose thumbnail slot holds a video file, its image url is the
 * fallback.
 */
export function galleryThumbnailUrl(image) {
  if (!image || image.isVisible === false) return '';
  const thumbnail = safeGalleryUrl(image.thumbnailUrl);
  if (thumbnail) return thumbnail;
  if (image.mediaType === 'video') return '';
  return safeGalleryUrl(image.url);
}

/**
 * The gallery items that reach the prerendered page, its ImageObject
 * JSON-LD and the image sitemap: visible items with a real image
 * thumbnail, de-duplicated by thumbnail URL, capped (24 by default).
 * Filtering happens before the cap, so a video-heavy gallery still fills
 * the cap with later real thumbnails instead of emitting video files.
 */
export function selectGalleryImages(images, limit = 24) {
  const selected = [];
  const seen = new Set();
  for (const image of Array.isArray(images) ? images : []) {
    const thumbnailUrl = galleryThumbnailUrl(image);
    if (!thumbnailUrl || seen.has(thumbnailUrl)) continue;
    seen.add(thumbnailUrl);
    selected.push({ ...image, thumbnailUrl });
    if (selected.length >= limit) break;
  }
  return selected;
}

/**
 * One gallery item, normalised to the shape the prerender/sitemap consume.
 * Accepts the full Image object, the compact `{ i, t, u, dt }` records some
 * data constants use, and bare URL strings from `*_URLS` arrays.
 */
function normalizeImage(item) {
  if (!item) return null;
  if (typeof item === 'string') {
    const mediaType = isVideoUrl(item) ? 'video' : 'image';
    return {
      url: item,
      // A bare video URL has no known poster; do not pretend it is one.
      thumbnailUrl: mediaType === 'video' ? '' : item,
      caption: '',
      isVisible: true,
      mediaType,
    };
  }
  const url = item.url || item.u || '';
  const mediaType = item.mediaType || (isVideoUrl(url) ? 'video' : 'image');
  const thumbnailUrl = item.thumbnailUrl || (mediaType === 'video' ? '' : url);
  if (!url && !thumbnailUrl) return null;
  return {
    id: item.id || item.i || '',
    url: url || thumbnailUrl,
    thumbnailUrl,
    caption: item.caption || item.t || '',
    width: item.width || undefined,
    height: item.height || undefined,
    isVisible: item.isVisible !== false,
    mediaType,
    createdAt: item.createdAt || item.dt || '',
  };
}

/** Parse an inline object literal (`{ id: 'x', thumbnailUrl: '...', ... }`). */
function parseObjectLiteral(text, templateVars = {}) {
  const object = {};
  for (const key of ['id', 'i', 'url', 'u', 'thumbnailUrl', 'caption', 't', 'createdAt', 'dt', 'mediaType']) {
    const value = stringField(text, key);
    if (value) object[key] = value;
  }
  // Template-literal URLs (`${BASE}/ab/cd/...jpg`) from the .ts data modules.
  if (!object.thumbnailUrl || !object.url) {
    const template = text.match(/thumbnailUrl:\s*`([^`]+)`/) || text.match(/\burl:\s*`([^`]+)`/);
    if (template) {
      const resolved = template[1].replace(/\$\{(\w+)\}/g, (whole, name) => templateVars[name] ?? whole);
      object.thumbnailUrl = object.thumbnailUrl || resolved;
      object.url = object.url || resolved;
    }
  }
  if (/\bisVisible:\s*false\b/.test(text)) object.isVisible = false;
  const width = text.match(/\bwidth:\s*(\d+)/);
  const height = text.match(/\bheight:\s*(\d+)/);
  if (width) object.width = Number(width[1]);
  if (height) object.height = Number(height[1]);
  return object;
}

/**
 * Recover a thumbnail declared inside a `.map(...)` callback.
 *
 * Most callbacks only reshape items, but a video gallery can declare its
 * real poster there, e.g.
 *   const thumbnailUrl = isVideo ? `/thumbnails/x-${String(index + 1).padStart(3, '0')}.jpg` : url;
 *   thumbnailUrl: isVideo ? 'https://…/poster.jpg' : url,
 * Dropping the callback (as the resolver otherwise does) loses that poster
 * and leaves the bare .mp4 as the only URL, which is how video files ended
 * up in image sitemap entries. Only these two declared shapes are read;
 * nothing is evaluated.
 */
function applyMapThumbnail(items, callbackText) {
  const conditional =
    callbackText.match(/thumbnailUrl\s*[:=]\s*isVideo\s*\?\s*`([^`]+)`\s*:/) ||
    callbackText.match(/thumbnailUrl\s*[:=]\s*isVideo\s*\?\s*'([^']+)'\s*:/) ||
    callbackText.match(/thumbnailUrl\s*[:=]\s*isVideo\s*\?\s*"([^"]+)"\s*:/);
  const unconditional = conditional
    ? null
    : callbackText.match(/thumbnailUrl\s*:\s*`([^`]*\$\{[^`]+)`/);
  const template = (conditional || unconditional)?.[1];
  if (!template || isVideoUrl(template)) return items;
  const resolveTemplate = (index) =>
    template
      .replace(/\$\{\s*String\(\s*index\s*\+\s*1\s*\)\.padStart\(\s*(\d+)\s*,\s*'0'\s*\)\s*\}/g,
        (_, width) => String(index + 1).padStart(Number(width), '0'))
      .replace(/\$\{\s*String\(\s*index\s*\)\.padStart\(\s*(\d+)\s*,\s*'0'\s*\)\s*\}/g,
        (_, width) => String(index).padStart(Number(width), '0'))
      .replace(/\$\{\s*index\s*\+\s*1\s*\}/g, String(index + 1))
      .replace(/\$\{\s*index\s*\}/g, String(index));
  return items.map((image, index) => {
    const isVideo = image.mediaType === 'video' || isVideoUrl(image.url);
    if (conditional && !isVideo) return image;
    const thumbnailUrl = resolveTemplate(index);
    if (thumbnailUrl.includes('${') || !safeGalleryUrl(thumbnailUrl)) return image;
    return { ...image, thumbnailUrl, mediaType: isVideo ? 'video' : image.mediaType };
  });
}

export function readProfiles() {
  const source = fs.readFileSync(MOCK_DATA_FILE, 'utf8').replace(/\r\n/g, '\n');
  const servicesDir = path.dirname(MOCK_DATA_FILE);

  const imports = new Map();
  for (const match of source.matchAll(/^import\s+([^\s]+)\s+from\s+'([^']+)';/gm)) {
    imports.set(match[1], match[2]);
  }

  const cache = new Map();
  const resolving = new Set();

  /** Load an imported data module: a JSON array, or a .ts file's exported array. */
  function loadImport(name) {
    const specifier = imports.get(name);
    if (!specifier || !specifier.startsWith('.')) return null;
    const base = path.join(servicesDir, specifier);
    const candidates = specifier.endsWith('.json')
      ? [base]
      : [`${base}.ts`, `${base}.tsx`, `${base}.json`, base];
    for (const file of candidates) {
      if (!fs.existsSync(file)) continue;
      try {
        if (file.endsWith('.json')) {
          const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
          return Array.isArray(parsed) ? parsed : [];
        }
        const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
        const templateVars = {};
        for (const match of text.matchAll(/^const\s+(\w+)\s*=\s*'([^']*)';/gm)) {
          templateVars[match[1]] = match[2];
        }
        const exported = text.match(/export default\s+(\w+)\s*;/);
        const initializer = exported ? constInitializer(text, exported[1]) : null;
        return initializer ? resolveExpression(initializer, text, templateVars) : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  /**
   * Resolve a gallery expression to a normalised image array. `scope` is the
   * source text const lookups run against (mockData.tsx, or a .ts data file).
   */
  function resolveExpression(rawExpression, scope = source, templateVars = {}) {
    let expression = unwrapParens(String(rawExpression || '').trim().replace(/,$/, ''));
    // Drop TypeScript casts: `fanslyData as Image[]`, `(x as any[])`.
    expression = expression.replace(/\s+as\s+[A-Za-z_$][\w$]*(?:\[\])?/g, '').trim();
    expression = unwrapParens(expression);
    if (!expression || expression === '[]') return [];

    // EXPR.slice(a, b) optionally followed by .map(...)
    const sliceMatch = expression.match(/^([\s\S]+)\.slice\(\s*(\d+)?\s*(?:,\s*(\d+)\s*)?\)(\.map\([\s\S]*\))?$/);
    if (sliceMatch && !expression.startsWith('[')) {
      const base = resolveExpression(sliceMatch[1], scope, templateVars);
      const sliced = base.slice(
        sliceMatch[2] ? Number(sliceMatch[2]) : undefined,
        sliceMatch[3] ? Number(sliceMatch[3]) : undefined,
      );
      return sliceMatch[4] ? applyMapThumbnail(sliced, sliceMatch[4]) : sliced;
    }

    // EXPR.map(...) - the callback mostly reshapes items (mediaType casts, or
    // compact records to Image objects), which normalisation already does;
    // a thumbnail declared in the callback is recovered explicitly.
    const mapMatch = expression.match(/^([\s\S]+)\.map\([\s\S]*\)$/);
    if (mapMatch && !expression.startsWith('[')) {
      const base = resolveExpression(mapMatch[1], scope, templateVars);
      return applyMapThumbnail(base, expression.slice(mapMatch[1].length));
    }

    // Inline array literal: objects, strings, and spreads of other expressions.
    if (expression.startsWith('[')) {
      const inner = expression.slice(1, expression.lastIndexOf(']'));
      const items = [];
      for (const element of splitTopLevel(inner)) {
        if (element.startsWith('...')) {
          items.push(...resolveExpression(element.slice(3), scope, templateVars));
        } else if (element.startsWith('{')) {
          const image = normalizeImage(parseObjectLiteral(element, templateVars));
          if (image) items.push(image);
        } else if (/^['"`]/.test(element)) {
          const image = normalizeImage(unquote(element.slice(1, -1)));
          if (image) items.push(image);
        } else {
          items.push(...resolveExpression(element, scope, templateVars));
        }
      }
      return items;
    }

    // A bare identifier: an imported data module or a const in scope.
    if (/^[^\s.()[\]{},]+$/.test(expression)) {
      const cacheKey = `${scope === source ? 'mockData' : 'module'}:${expression}`;
      if (cache.has(cacheKey)) return cache.get(cacheKey);
      if (resolving.has(cacheKey)) return [];
      resolving.add(cacheKey);
      let resolved = [];
      if (scope === source && imports.has(expression)) {
        resolved = (loadImport(expression) || []).map(normalizeImage).filter(Boolean);
      } else {
        const initializer = constInitializer(scope, expression);
        if (initializer) resolved = resolveExpression(initializer, scope, templateVars);
      }
      resolving.delete(cacheKey);
      cache.set(cacheKey, resolved);
      return resolved;
    }

    return [];
  }

  /** The `images:` expression inside a profile object literal. */
  function imagesExpression(block) {
    const match = block.match(/(?:^|[,{\n])\s*images:\s*/);
    if (!match) return '';
    const start = match.index + match[0].length;
    let end = block.length;
    scanCode(block, start, (char, index, depth) => {
      if (char === ',' && depth === 0) {
        end = index;
        return false;
      }
      return true;
    });
    return block.slice(start, end);
  }

  function parseProfile(block) {
    const id = stringField(block, 'id');
    if (!id) return null;
    const tagsBlock = block.match(/\btags:\s*\[([^\]]*)\]/);
    return {
      id,
      name: stringField(block, 'name'),
      handle: stringField(block, 'handle'),
      bio: stringField(block, 'bio'),
      avatarUrl: stringField(block, 'avatarUrl'),
      heroUrl: stringField(block, 'heroUrl'),
      category: stringField(block, 'category'),
      tags: tagsBlock
        ? [...tagsBlock[1].matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2]).filter(Boolean)
        : [],
      isVisible: !/\bisVisible:\s*false\b/.test(block),
      images: resolveExpression(imagesExpression(block)),
    };
  }

  const profilesInitializer = constInitializer(source, 'PROFILES');
  if (!profilesInitializer) throw new Error(`Could not find the PROFILES array in ${MOCK_DATA_FILE}`);

  const profiles = [];
  for (const element of splitTopLevel(profilesInitializer.slice(1, profilesInitializer.lastIndexOf(']')))) {
    // Object literals, plus referenced profile constants (MEENFOX_PROFILE...).
    const block = element.startsWith('{') ? element : constInitializer(source, element);
    if (!block) continue;
    const profile = parseProfile(block);
    if (profile) profiles.push(profile);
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
