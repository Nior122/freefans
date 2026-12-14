#!/usr/bin/env node
/**
 * Writes crawlable HTML for every public route.
 *
 * The app is a client-rendered SPA, so without this every URL returned the same
 * empty shell with one shared <title>. After `vite build` this script takes the
 * built shell and emits a real file per route:
 *
 *   dist/index.html                      -> /
 *   dist/search/index.html               -> /search/
 *   dist/hashtags/index.html             -> /hashtags/
 *   dist/more/index.html                 -> /more/
 *   dist/profile/<id>/index.html         -> /profile/<id>/
 *   dist/auth|favorites|admin/index.html -> noindex app pages
 *   dist/404.html                        -> real 404 (no soft-404 catch-all)
 *
 * Cloudflare Pages serves `<route>/index.html` for `<route>/` and 308-redirects
 * `<route>` to `<route>/`, so every <link rel="canonical">, og:url and JSON-LD
 * URL is emitted in the trailing-slash form to match the URL actually served.
 *
 * Each page gets its own <title>, meta description, canonical, robots directive,
 * Open Graph / Twitter tags and JSON-LD (WebSite, Organization, ItemList,
 * ProfilePage + Person + BreadcrumbList), so Google can read unique metadata
 * without executing the 14 MB application bundle.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ADULT_RATING_META,
  DEFAULT_OG_IMAGE,
  DIST_DIR,
  ROOT,
  SITE_NAME,
  VERIFICATION_TOKEN,
  absoluteUrl,
  distFileForPath,
  escapeHtml,
  readCreatorLinks,
  readProfiles,
  resolveSiteUrl,
  sanitizeText,
} from './lib/site.mjs';
import {
  hashtagsContent,
  homeContent,
  moreContent,
  notFoundContent,
  galleryImageObjects,
  profileContent,
  searchContent,
  prerenderStyles,
} from './lib/prerendered-content.mjs';
import { legalContent } from './lib/legal-content.mjs';
import { TELEGRAM_CHANNEL_URL } from '../services/telegramLinks.ts';
import { sectionContent } from './lib/section-content.mjs';

const siteUrl = resolveSiteUrl();
const shellPath = path.join(DIST_DIR, 'index.html');
/**
 * The shell `vite build` emitted, before any page was written over it.
 *
 * Deliberately outside `dist/`: everything in there is uploaded to Cloudflare
 * Pages, and a stray template file would be published as a URL.
 */
const pristineShellPath = path.join(ROOT, '.prerender-shell.html');

if (!fs.existsSync(shellPath)) {
  console.error(`[prerender] ${shellPath} not found - run vite build first.`);
  process.exit(1);
}

/**
 * Where the base template comes from.
 *
 * Every page is written from the built shell, including `dist/index.html`. On the
 * *second* run in the same tree that file is no longer the shell - it is the home
 * page this script wrote - so using it as the template copies the home copy into
 * every other page: `npm run prerender` twice and all 128 profile URLs start
 * serving "Creator profiles, galleries & free previews". The first run stashes the
 * untouched shell so later runs are idempotent.
 */
function resolveShell() {
  /**
   * `dist/index.html` first, then the stash.
   *
   * Right after `vite build` the built file *is* the pristine shell, and it is
   * the only copy that reflects the current index.html - preferring a stash left
   * over from an earlier build serves a stale shell, which is how a change to
   * index.html silently failed to reach dist/. The stash is the fallback for the
   * second run in the same tree, where dist/index.html is already a page.
   */
  const candidates = [shellPath, pristineShellPath];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const html = fs.readFileSync(candidate, 'utf8');
    /**
     * `data-prerender` is the marker for "already a page".
     *
     * An empty `#root` is no longer enough: the crawler copy lives in a
     * <noscript> *outside* #root, so `#root` stays empty on every page and a
     * home page written by this script looked exactly like the shell. Using it
     * as the template is what made every profile serve "Creator profiles,
     * galleries & free previews" - caught by the prerender tests.
     */
    if (/<div id="root"><\/div>/.test(html) && !/data-prerender/.test(html)) return html;
  }
  // Last resort: the built file, which may already have page content in it.
  console.warn(
    '[prerender] No pristine SPA shell found - reusing dist/index.html. ' +
      'Run `vite build` again if the output looks duplicated.',
  );
  return fs.readFileSync(shellPath, 'utf8');
}

const shell = resolveShell();
fs.writeFileSync(pristineShellPath, shell, 'utf8');

// Where the app sends a visitor when no creator page could be confirmed. Imported
// rather than typed, so it cannot disagree with the React page - it used to be a
// hand-copied constant "kept in step" by comment, which is not a guarantee.
const TELEGRAM_FALLBACK = TELEGRAM_CHANNEL_URL;

function jsonLdScript(data) {
  if (!data) return '';
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}

function renderShell(meta) {
  const title = escapeHtml(meta.title || SITE_NAME);
  const description = escapeHtml(meta.description || '');
  /**
   * `max-snippet:-1` means "no limit on snippet length" in Google's own docs, but
   * it is also the value that suppresses snippets in real results, and the page
   * has nothing to lose by being explicit: a length is offered instead. The text
   * on these pages is the whole point of them, and a search result that quotes
   * none of it is a wasted ranking.
   */
  const robots = meta.noindex
    ? 'noindex, follow'
    : 'index, follow, max-image-preview:large, max-snippet:160, max-video-preview:-1';

  const image = meta.image
    ? meta.image.startsWith('http')
      ? meta.image
      : `${siteUrl}${meta.image}`
    : `${siteUrl}${DEFAULT_OG_IMAGE}`;

  const head = [
    meta.url ? `<link rel="canonical" href="${escapeHtml(meta.url)}" />` : '',
    `<meta name="robots" content="${robots}" />`,
    `<meta property="og:type" content="${meta.type || 'website'}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    meta.url ? `<meta property="og:url" content="${escapeHtml(meta.url)}" />` : '',
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:alt" content="${title}" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    // Every page here is adult content; Google asks for the label explicitly.
    ADULT_RATING_META,
    jsonLdScript(meta.jsonLd),
  ]
    .filter(Boolean)
    .join('\n    ');

  let html = shell
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${description}" />`)
    // Drop shell-level canonical so per-page canonical is the only one present.
    .replace(/\s*<link rel="canonical"[^>]*>/g, '')
    // Same for robots: the shell says index,follow, so without this every
    // page carried two robots metas - and noindex pages (search, admin,
    // auth) carried a conflicting index directive alongside their noindex.
    .replace(/\s*<meta name="robots"[^>]*>/g, '')
    // Drop shell-level social tags so per-page tags are the only ones present.
    .replace(/\s*<meta property="og:(?!site_name)[^>]*>/g, '')
    .replace(/\s*<meta name="twitter:[^>]*>/g, '');

  if (!/<meta name="description"/.test(html)) {
    html = html.replace('</title>', `</title>\n    <meta name="description" content="${description}" />`);
  }

  // Keep the Search Console token overridable without editing index.html: a new
  // URL-prefix property issues a different token, and Search Console fails
  // verification if the deployed pages carry the wrong one.
  html = html.replace(
    /(<meta[^>]+name="google-site-verification"[^>]*content=")[^"]*(")/,
    `$1${VERIFICATION_TOKEN}$2`,
  );

  html = html.replace('</head>', `  ${head}\n  </head>`);

  /**
   * Paint the right theme before anything renders.
   *
   * Both themes are painted here, keyed off the same `.dark` class the
   * bootstrap script in index.html sets before first paint. That script is what
   * makes the theme correct on the very first frame; this rule only makes sure
   * the colour does not wait for the stylesheet.
   */
  /**
   * The crawler copy is NOT hidden here any more.
   *
   * There used to be a second inline rule in the head:
   *
   *   [data-prerender] { display: none !important; }
   *
   * It was one of three layers hiding the copy from every visitor and from
   * Google's renderer, and it is the one that decided whether the text was
   * visible at all. The flash it was defending against is now handled by styling
   * the copy inline (prerenderStyles) rather than by hiding it - a stylesheet
   * shipped inside the markup cannot arrive late.
   *
   * Only the page background is set here, so the first frame has the right colour
   * before index.css loads.
   */
  html = html.replace(
    '</head>',
    '  <style>html{background:#000;color:#fff}html:not(.dark){background:#fff;color:#111}</style>\n  </head>',
  );

  // Replace the empty SPA mount point with real, crawlable markup. React takes
  // over the element on mount, so the static HTML is what a crawler reads.
  /**
   * The prerendered copy is the page, not a hidden fallback.
   *
   * It used to ship inside `<noscript>`, carrying `aria-hidden="true"`, with a
   * rule in <head> giving it `display: none !important`. All three were there to
   * stop a plain-text flash while the bundle loaded - and the cost was the thing
   * this file exists to prevent: Google's renderer saw an empty `#root` and no
   * visible text on 136 pages, so it had nothing to index without running React.
   *
   * What replaced it: the copy is real, visible content in normal flow at the end
   * of <body>, no `aria-hidden`, no `display: none`, and styled by a <style> that
   * ships inside the copy itself (prerenderStyles) so no external request can
   * arrive after first paint. React mounts into `#root` above it and the app's
   * layout covers it - an app that renders a page is never shorter than the
   * crawler summary, and where it is, the summary below is still the page rather
   * than a hole.
   *
   * Position is unchanged and still load-bearing: after `#root` and after the
   * module script. Adsterra's tags look up `document.body` and append to it when
   * they execute; markup ahead of them made `body` null and silently killed the
   * tag, which is why the social bar once vanished.
   */
  if (meta.content) {
    const block = `<div class="prerender-content" data-prerender>${meta.content}</div>`;
    html = html.replace(
      /(<div id="root"><\/div>)(\s*)(<script type="module"[^>]*><\/script>)?/,
      (match, mount, gap, moduleScript) =>
        `${mount}${gap}${moduleScript || ''}\n    ${prerenderStyles()}\n    ${block}`,
    );

    if (!html.includes('data-prerender')) {
      throw new Error('[prerender] could not place the prerendered block - <div id="root"> missing from shell');
    }
  }

  return html;
}

const written = [];

/**
 * Meta descriptions should be unique and ~50-160 characters. Profiles with a
 * very short (or empty) bio get a descriptive fallback instead of a thin one.
 */
function buildDescription(candidates, fallback) {
  for (const candidate of candidates) {
    const text = sanitizeText(candidate, 155);
    if (text.length >= 50) return text;
  }
  return sanitizeText(fallback, 155);
}

function writePage(relativePath, meta) {
  const target = path.join(DIST_DIR, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, renderShell(meta), 'utf8');
  written.push(target);
  return target;
}

const allProfiles = readProfiles().filter(
  (profile) => profile.isVisible && /^[A-Za-z0-9._-]+$/.test(profile.id)
);

const profiles = [];
const seen = new Set();
for (const profile of allProfiles) {
  if (seen.has(profile.id)) continue; // duplicate ids would fight over one URL
  seen.add(profile.id);
  profiles.push(profile);
}

const creatorLinks = readCreatorLinks();

/** Group profiles by category for the hashtags page and the related list. */
const byCategory = new Map();
for (const profile of profiles) {
  const category = sanitizeText(profile.category, 40) || 'Other';
  if (!byCategory.has(category)) byCategory.set(category, []);
  byCategory.get(category).push(profile);
}

/** The Subscribe target for a profile: confirmed creator page, else Telegram. */
function subscribeTarget(profile) {
  const record = creatorLinks[profile.id];
  return record && typeof record.url === 'string' ? record.url : TELEGRAM_FALLBACK;
}

/* Explanatory prose for the hub pages.
 *
 * Same file the React pages render (services/siteCopy.json), so the crawler copy
 * and the visible copy are the same words. It is appended to the prerendered body
 * as real paragraphs - not a keyword block, not hidden text, and not a separate
 * file that can drift from what a visitor reads. */
const siteCopySource = JSON.parse(fs.readFileSync(path.join(ROOT, 'services', 'siteCopy.json'), 'utf8'));
const copyValues = { COUNT: profiles.length };
const proseFor = (key) => (siteCopySource.pages[key] ? sectionContent(siteCopySource.pages[key], copyValues, SITE_NAME) : '');

const homeUrl = absoluteUrl(siteUrl, '/');
/**
 * 121-160 characters, measured rather than guessed, with the profile count in it
 * so the description says something a searcher cannot already see in the title.
 * The count is read from the data at build time; it is not hardcoded.
 */
const homeDescription =
  `Browse ${profiles.length} creator profiles on ${SITE_NAME} with galleries and free previews of every post. ` +
  'Search by name, handle or hashtag and open any creator page instantly.';

/* Home ------------------------------------------------------------------- */
writePage('index.html', {
  content: homeContent({ profiles, siteName: SITE_NAME, totalProfiles: profiles.length }) + proseFor('home'),
  url: homeUrl,
  title: `${SITE_NAME} — Browse Creator Profiles, Galleries & Free Previews`,
  description: homeDescription,
  type: 'website',
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      url: homeUrl,
      description: homeDescription,
      // No SearchAction: /search/ is noindex (a utility page), and declaring
      // a sitelinks search box invites Google to index parameterised
      // /search/?q=... duplicates of the directory.
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_NAME,
      url: homeUrl,
      logo: `${siteUrl}/icon-512.png`,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `Creator profiles on ${SITE_NAME}`,
      url: homeUrl,
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: profiles.length,
        itemListElement: profiles.map((profile, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name:
            sanitizeText(profile.name, 60) ||
            sanitizeText(String(profile.handle || '').replace(/^@/, ''), 60) ||
            sanitizeText(profile.id, 60) ||
            'Creator',
          url: absoluteUrl(siteUrl, `/profile/${profile.id}`),
        })),
      },
    },
  ],
});

/* Static pages ----------------------------------------------------------- */
const staticPages = [
  {
    dir: 'search',
    url: '/search',
    title: `Search Creator Profiles by Name or Handle — ${SITE_NAME}`,
    description:
      `Search ${profiles.length} creator profiles on ${SITE_NAME} by name, handle or hashtag. ` +
      'Every result opens a full gallery of public previews, so you can check the creator out first.',
  },
  {
    dir: 'hashtags',
    url: '/hashtags',
    title: `Creator Hashtags & Categories — Browse by Topic`,
    description:
      `Browse ${SITE_NAME} creators by category and hashtag: premium, OnlyFans, Fansly, ebony, curvy, gamer, ` +
      'cosplay and more. Find creators by style, not by name.',
  },
  {
    dir: 'more',
    url: '/more',
    // With a two-letter brand, "More — FA" is under the 10-character minimum and
    // says nothing to a searcher; describe the page instead of the nav label.
    title: `About ${SITE_NAME} — creator directory & how it works`,
    description:
      `About ${SITE_NAME}, support links and extra pages - how to browse creator profiles, ` +
      'use search and hashtags, and save favourites.',
  },
];

/* Legal and support pages -------------------------------------------------
 *
 * These were linked from /more/ but never existed, so every one of those links
 * landed on the app's catch-all redirect back to the homepage. A visitor looking
 * for the removal instructions - the entire reason those pages matter - got the
 * front page instead.
 *
 * Content lives in services/legalContent.json so the React page and this
 * prerendered HTML are the same words, not two copies.
 */
const legalSource = JSON.parse(fs.readFileSync(path.join(ROOT, 'services', 'legalContent.json'), 'utf8'));


for (const doc of legalSource.documents) {
  writePage(distFileForPath(doc.path), {
    content: legalContent(doc, legalSource, SITE_NAME),
    url: absoluteUrl(siteUrl, doc.path),
    title: doc.metaTitle,
    description: doc.metaDescription,
  });
}

const categories = [...byCategory.entries()]
  .map(([category, list]) => ({ category, profiles: list }))
  .sort((a, b) => b.profiles.length - a.profiles.length);

const staticContent = {
  search: searchContent({ profiles, siteName: SITE_NAME, prose: proseFor('search') }),
  hashtags: hashtagsContent({ categories, siteName: SITE_NAME, totalProfiles: profiles.length, prose: proseFor('hashtags') }),
  more: moreContent({ siteName: SITE_NAME }),
};

/**
 * Structured data for the two hub pages.
 *
 * The homepage already declared a CollectionPage with an ItemList; these two
 * declared nothing, so a search engine had to guess what they were. A
 * CollectionPage whose mainEntity is the site itself says exactly that: this is a
 * browseable view of the catalogue, and the catalogue is FA.
 */
const hubJsonLd = (name, description, path) => [
  {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name,
    description,
    url: absoluteUrl(siteUrl, path),
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: absoluteUrl(siteUrl, '/') },
    mainEntity: { '@type': 'WebSite', name: SITE_NAME, url: absoluteUrl(siteUrl, '/') },
  },
];

for (const page of staticPages) {
  const structured = page.dir === 'search'
    ? hubJsonLd('Search Creator Profiles', `Search and discover creator profiles on ${SITE_NAME}.`, '/search')
    : page.dir === 'hashtags'
      ? hubJsonLd('Creator Hashtags & Categories', `Explore creator categories and hashtags on ${SITE_NAME}.`, '/hashtags')
      : undefined;

  writePage(`${page.dir}/index.html`, {
    content: staticContent[page.dir],
    url: absoluteUrl(siteUrl, page.url),
    title: page.title,
    description: page.description,
    // Search is a utility page with no unique content; keep it crawlable
    // for its links (follow) but out of the index and the sitemap.
    ...(page.dir === 'search' ? { noindex: true } : {}),
    ...(structured ? { jsonLd: structured } : {}),
  });
}

/* Profile pages ---------------------------------------------------------- */
for (const profile of profiles) {
  const profilePath = `/profile/${profile.id}`;
  const url = absoluteUrl(siteUrl, profilePath);
  // sanitizeText survives for titles: it strips the same mojibake but also keeps
  // results predictable. It must never fall through to an empty name.
  const profileLabel =
    sanitizeText(profile.name, 60) ||
    sanitizeText(String(profile.handle || '').replace(/^@/, ''), 60) ||
    sanitizeText(profile.id, 60) ||
    'Creator';
  const description = buildDescription(
    [profile.bio],
    `${profileLabel} on ${SITE_NAME} - creator profile, photo gallery and free previews. ` +
      'Browse photos, videos and tags, then open the full gallery.'
  );

  writePage(`${profilePath.replace(/^\//, '')}/index.html`, {
    content: profileContent({
      profile,
      siteName: SITE_NAME,
      subscribeUrl: subscribeTarget(profile),
      subscribeIsCreator: Boolean(creatorLinks[profile.id] && creatorLinks[profile.id].url),
      related: (byCategory.get(sanitizeText(profile.category, 40) || 'Other') || [])
        .filter((other) => other.id !== profile.id)
        .slice(0, 8),
      totalImages: (profile.images || []).filter((image) => image && image.isVisible !== false).length,
    }),
    url,
    title: `${profileLabel} — profile & gallery | ${SITE_NAME}`,
    description,
    type: 'profile',
    image: profile.avatarUrl || DEFAULT_OG_IMAGE,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        url,
        name: `${profileLabel} — profile & gallery`,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: homeUrl },
        mainEntity: {
          '@type': 'Person',
          name: profileLabel,
          alternateName: profile.handle,
          description: sanitizeText(profile.bio, 200),
          ...(profile.avatarUrl ? { image: profile.avatarUrl } : {}),
          ...(profile.category ? { knowsAbout: profile.category } : {}),
          ...(profile.tags?.length ? { keywords: profile.tags.join(', ') } : {}),
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: homeUrl },
          { '@type': 'ListItem', position: 2, name: profileLabel, item: url },
        ],
      },
      /* The gallery images, described for consumers that read structured data.
         Their <img> counterparts are in the page body. */
      ...(() => {
        const images = galleryImageObjects(profile, SITE_NAME);
        if (!images.length) return [];
        return [{
          '@context': 'https://schema.org',
          '@type': 'ImageGallery',
          url,
          name: `${profileLabel} gallery previews on ${SITE_NAME}`,
          numberOfItems: images.length,
          image: images,
        }];
      })(),
    ],
  });
}

/* Private app pages (reachable, never indexed) --------------------------- */
for (const page of [
  { dir: 'auth', url: '/auth', title: `Sign in — ${SITE_NAME}` },
  { dir: 'favorites', url: '/favorites', title: `Favorites — ${SITE_NAME}` },
  { dir: 'admin', url: '/admin', title: `Admin — ${SITE_NAME}` },
]) {
  writePage(`${page.dir}/index.html`, {
    url: absoluteUrl(siteUrl, page.url),
    title: page.title,
    description: 'This page is private and is not indexed.',
    noindex: true,
  });
}

/* Real 404 ---------------------------------------------------------------
 * Cloudflare Pages serves dist/404.html (status 404) for unknown paths. Without
 * it the old catch-all `_redirects` rule answered every typo with 200 + the
 * homepage, which Google records as an endless supply of soft 404s.
 */
writePage('404.html', {
  content: notFoundContent({ siteName: SITE_NAME }),
  title: `Page not found — ${SITE_NAME}`,
  description: `This page does not exist on ${SITE_NAME}.`,
  noindex: true,
});

console.log(
  `[prerender] Wrote ${written.length} HTML files to dist/ for ${siteUrl} ` +
    `(${profiles.length} profile pages, trailing-slash canonicals, 404 included)`
);
