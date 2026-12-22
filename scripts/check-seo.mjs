#!/usr/bin/env node
/**
 * Post-build SEO guard. Fails the build (exit 1) instead of letting a broken
 * deploy reach Search Console. Checks:
 *
 *   1. Google Search Console verification meta tag is inside <head>
 *   2. sitemap.xml is well-formed, on the canonical host, deduped, slash-form
 *   3. robots.txt points at the canonical sitemap and blocks nothing important
 *   4. every sitemap URL has a prerendered file whose canonical matches the URL
 *   5. index.html declares canonical/title/description/og tags
 *   6. no catch-all SPA rewrite (soft 404s), and dist/404.html exists
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DIST_DIR,
  PUBLIC_DIR,
  VERIFICATION_TOKEN,
  canonicalPath,
  distFileForPath,
  resolveSiteUrl,
} from './lib/site.mjs';

const siteUrl = resolveSiteUrl();
const failures = [];
const notes = [];

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

/* 1. Verification tag ------------------------------------------------------ */
/**
 * dist/index.html must carry the token the build resolved (GOOGLE_SITE_VERIFICATION
 * when set). The source index.html keeps the last known-good token, so it is only
 * required to have a token at all - otherwise every build with an override would
 * fail on the file it was deliberately told to override.
 */
for (const [label, html, expectedToken] of [
  ['dist/index.html', read(path.join(DIST_DIR, 'index.html')), VERIFICATION_TOKEN],
  ['index.html', read(path.join(process.cwd(), 'index.html')), null],
]) {
  if (html === null) {
    failures.push(`${label}: file not found`);
    continue;
  }

  const token = expectedToken ?? '[^"\']+';
  const tagPattern = new RegExp(
    `<meta[^>]+name=["']google-site-verification["'][^>]*content=["']${token}["']`,
    'i'
  );

  if (!tagPattern.test(html)) {
    failures.push(`${label}: verification meta tag missing or has the wrong token`);
    continue;
  }

  const tagIndex = html.search(/google-site-verification/i);
  const headEnd = html.search(/<\/head>/i);
  if (headEnd !== -1 && tagIndex > headEnd) {
    failures.push(`${label}: verification meta tag is outside <head>`);
    continue;
  }

  notes.push(`${label}: google-site-verification OK`);

  /* Bing Webmaster Tools verification.
     Bing indexes this site separately from Google and drops a verified property
     when the tag disappears, so a build that silently loses it costs the
     verification rather than just a note. Checked on the pages above, including
     the prerendered ones. */
  const bingPattern = /<meta[^>]+name=["']msvalidate\.01["'][^>]*content=["']8CA660DBDA27C88065825E81A6935ECD["']/i;
  if (!bingPattern.test(html)) {
    failures.push(`${label}: Bing verification meta tag (msvalidate.01) missing or has the wrong content`);
    continue;
  }
  const bingIndex = html.search(/msvalidate\.01/i);
  if (headEnd !== -1 && bingIndex > headEnd) {
    failures.push(`${label}: Bing verification meta tag is outside <head>`);
    continue;
  }
  notes.push(`${label}: msvalidate.01 OK`);
}

/* 2 + 4. Sitemap and prerendered pages ------------------------------------ */
const sitemap =
  read(path.join(DIST_DIR, 'sitemap.xml')) ?? read(path.join(PUBLIC_DIR, 'sitemap.xml'));

if (!sitemap) {
  failures.push('sitemap.xml not found in dist/ or public/');
} else {
  if (
    !/^<\?xml[^>]*\?>\s*<urlset[^>]*xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/m.test(
      sitemap
    )
  ) {
    failures.push('sitemap.xml: missing XML declaration or sitemap urlset namespace');
  }

  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].trim());

  if (locs.length === 0) failures.push('sitemap.xml: contains no <loc> entries');

  const duplicates = locs.filter((loc, index) => locs.indexOf(loc) !== index);
  if (duplicates.length) {
    failures.push(`sitemap.xml: duplicate URLs (${duplicates.slice(0, 3).join(', ')})`);
  }

  const offHost = locs.filter((loc) => !loc.startsWith(`${siteUrl}/`));
  if (offHost.length) {
    failures.push(
      `sitemap.xml: ${offHost.length} URL(s) are not on ${siteUrl} (e.g. ${offHost[0]}). ` +
        'Set SITE_URL to the domain verified in Search Console and rebuild.'
    );
  }

  const notSlash = locs.filter((loc) => loc !== `${siteUrl}/` && !loc.endsWith('/'));
  if (notSlash.length) {
    failures.push(
      `sitemap.xml: ${notSlash.length} URL(s) are missing the trailing slash ` +
        `(e.g. ${notSlash[0]}). Cloudflare Pages 308-redirects these, which conflicts ` +
        'with the canonical URL.'
    );
  }

  notes.push(`sitemap.xml: ${locs.length} URLs on ${siteUrl}, trailing-slash form`);

  /**
   * The gallery must reach the sitemap and the page, for every profile.
   *
   * readProfiles() once understood only one of the six shapes profiles use to
   * declare `images:` in mockData.tsx, so 92 of 128 profiles shipped as thin
   * stubs (no gallery in the HTML, no image entries here) and three more
   * profiles were missing entirely. Google crawled the stubs and declined to
   * index them. These checks fail the build if that regresses.
   * `emma_ruby` is the one genuine exception: `images: []`, 0 posts.
   */
  const NO_MEDIA_PROFILES = new Set(['emma_ruby']);
  if (locs.some((loc) => loc.endsWith('/search/'))) {
    failures.push('sitemap.xml: /search/ is listed but prerendered noindex - remove it from the sitemap.');
  }
  const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1].trim());
  if (lastmods.length === locs.length && new Set(lastmods).size === 1) {
    failures.push(
      'sitemap.xml: every URL carries the same <lastmod> - that is a build date, not a ' +
        'modification date, and Google discounts the whole sitemap for it. Omit it or use real dates.',
    );
  }
  const sitemapBlocks = sitemap.split(/<url>/).slice(1);
  const profilesWithoutSitemapImages = [];
  for (const block of sitemapBlocks) {
    const loc = (block.match(/<loc>([^<]+)<\/loc>/) || [])[1] || '';
    const profileMatch = loc.match(/\/profile\/([^/]+)\/$/);
    if (!profileMatch || NO_MEDIA_PROFILES.has(profileMatch[1])) continue;
    if (!block.includes('<image:image>')) profilesWithoutSitemapImages.push(profileMatch[1]);
  }
  if (profilesWithoutSitemapImages.length) {
    failures.push(
      `sitemap.xml: ${profilesWithoutSitemapImages.length} profile(s) have no image entries ` +
        `(e.g. ${profilesWithoutSitemapImages.slice(0, 3).join(', ')}). Their galleries are not ` +
        'reaching the build - check readProfiles() against how they declare `images:`.',
    );
  } else {
    notes.push('sitemap.xml: every profile with media carries image entries');
  }
  // A video file is not an image: eboniespublicness once shipped 24 .mp4
  // <image:loc> entries because its poster thumbnails were declared in a
  // .map callback the parser dropped. Fail the build if that regresses.
  const videoImageLocs = [...sitemap.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)]
    .map((m) => m[1])
    .filter((loc) => /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i.test(loc));
  if (videoImageLocs.length) {
    failures.push(
      `sitemap.xml: ${videoImageLocs.length} image entr${videoImageLocs.length === 1 ? 'y is' : 'ies are'} ` +
        `video files (e.g. ${videoImageLocs[0]}). Emit the real poster thumbnail or no entry.`,
    );
  } else {
    notes.push('sitemap.xml: no video files in image entries');
  }

  const missingPages = [];
  const badCanonicals = [];

  for (const loc of locs) {
    const routePath = loc.slice(siteUrl.length) || '/';
    const relative = distFileForPath(routePath);
    const html = read(path.join(DIST_DIR, relative));

    if (html === null) {
      missingPages.push(relative);
      continue;
    }

    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/);
    if (!canonical || canonical[1] !== loc) {
      badCanonicals.push(`${relative} -> ${canonical ? canonical[1] : '(none)'}`);
      continue;
    }

    if (!/<title>[^<]{10,70}<\/title>/.test(html)) {
      badCanonicals.push(`${relative} -> title missing or out of length`);
    }
    // Allow head-room for HTML entities (&amp;, &#39;) inflating the raw length.
    if (!/<meta name="description" content="[^"]{50,220}"/.test(html)) {
      badCanonicals.push(`${relative} -> description missing or out of length`);
    }
    if (/<meta name="robots" content="noindex/.test(html)) {
      badCanonicals.push(`${relative} -> is noindex but listed in the sitemap`);
    }
    // One robots directive per page: the shell's index,follow used to survive
    // alongside the per-page one, so noindex pages carried both.
    if ((html.match(/<meta name="robots"/g) || []).length !== 1) {
      badCanonicals.push(`${relative} -> does not carry exactly one robots meta`);
    }
  }

  /**
   * Crawlable content: a prerendered page must not be an empty SPA shell. Before
   * this check existed, all 136 routes shipped `<div id="root"></div>` - 46
   * characters of text, no heading, no links - which gives Google nothing to
   * rank and makes every URL look identical.
   */
  const shellPages = [];
  const missingHeading = [];
  const missingLinks = [];
  const missingRating = [];
  /** Profile pages whose body does not name the profile it is supposed to be. */
  const wrongProfileBody = [];
  const bodySignatures = new Map();

  for (const loc of locs) {
    const routePath = loc.slice(siteUrl.length) || '/';
    const relative = distFileForPath(routePath);
    const html = read(path.join(DIST_DIR, relative));
    if (html === null) continue;

    const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    const body = bodyMatch ? bodyMatch[1] : '';
    /**
     * The prerendered copy is visible content, in normal flow at the end of the
     * body. It used to be inside <noscript>, aria-hidden, and display:none, which
     * meant Google's renderer saw an empty #root and had to rebuild every page
     * from React. The tags are stripped here so the copy's *text* is measured,
     * which is what a crawler reads.
     */
    const text = body
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // A page with nothing but the mount point: `#root` empty and no prerendered
    // block anywhere in the body.
    const emptyMount = /<div id="root">\s*<\/div>/.test(body);
    if ((emptyMount && !body.includes('data-prerender')) || text.length < 250) {
      shellPages.push(`${relative} (${text.length} chars of text)`);
      continue;
    }
    if (!/<h1[^>]*>[^<]{3,}<\/h1>/.test(body)) {
      missingHeading.push(relative);
    }
    if ((body.match(/<a\s[^>]*href="\//g) || []).length < 3) {
      missingLinks.push(relative);
    }
    if (!/<meta name="rating" content="adult"/.test(html)) {
      missingRating.push(relative);
    }

    /**
     * A /profile/ page must actually describe that profile. Every other check
     * here passes when a profile page serves the shared directory copy - an
     * <h1>, links and text are all present - so identical profile bodies went
     * unnoticed. This is the same failure that made every profile URL one page
     * in Google's eyes.
     */
    if (!/^\/profile\//.test(routePath)) continue;
    const profileId = routePath.split('/')[2];
    if (!NO_MEDIA_PROFILES.has(profileId) && !/gallery previews<\/h2>/.test(body)) {
      wrongProfileBody.push(`${relative} -> no gallery section in the prerendered HTML`);
    }
    const pageTitle = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    const pageName = pageTitle.split(' — ')[0].trim();
    const h1 = (body.match(/<h1[^>]*>([^<]*)<\/h1>/) || [])[1] || '';
    const decoded = (value) =>
      value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .trim();
    // <title> is ASCII-folded by sanitizeText (emoji and non-Latin bytes are
    // dropped for search-result budgets), while the <h1> is not, so compare on
    // the same footing instead of demanding a byte match.
    const comparable = (value) =>
      decoded(value)
        .normalize('NFKD')
        .replace(/[^\x20-\x7E]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    if (!pageName || comparable(h1) !== comparable(pageName)) {
      wrongProfileBody.push(`${relative} -> <h1> is "${decoded(h1)}", page is "${decoded(pageName)}"`);
    }
    bodySignatures.set(relative, text);
  }

  /**
   * Identical text on many profile URLs means the prerender wrote one page into
   * all of them (see scripts/prerender.mjs - it has to reuse the untouched SPA
   * shell for this reason). Allow a little slack for creators who genuinely share
   * a bio, but 128 identical pages is a bug, not a coincidence.
   */
  const bySignature = new Map();
  for (const text of bodySignatures.values()) {
    bySignature.set(text, (bySignature.get(text) || 0) + 1);
  }
  const duplicated = [...bySignature.entries()].filter(([, count]) => count > 3);

  if (shellPages.length) {
    failures.push(
      `prerender: ${shellPages.length} page(s) have no crawlable content, only the SPA mount point ` +
        `(e.g. ${shellPages.slice(0, 3).join(', ')}). Google has nothing to rank on a page whose ` +
        'body is empty.'
    );
  }
  /**
   * A legal page that is reachable from the site but not from a search result
   * would be a private arrangement; these pages exist so a rights holder can
   * find the removal route. Checked from the actual emitted files, not from the
   * source, so a prerender that silently skipped one fails the build.
   */
  /**
   * Google Tag Manager: exactly one tag per page, inside <head>.
   *
   * Google's own instruction is not to add more than one, and a second copy
   * double-counts every visit - which produces traffic numbers that are wrong in
   * the direction of looking better. Two ways that could happen here: someone
   * pastes the snippet into a prerendered page, or the shell ends up with it
   * twice after a bad merge. Both are caught by counting.
   */
  const gtmId = 'GTM-MGLGXW5V';
  const pagesToCheck = ['index.html', 'search/index.html', 'hashtags/index.html', 'help/index.html', 'terms/index.html', 'privacy/index.html'];
  for (const relative of pagesToCheck) {
    const file = path.join(DIST_DIR, relative);
    if (!fs.existsSync(file)) continue;
    const document = fs.readFileSync(file, 'utf8');
    // The tag is injected from the shell rather than written as a literal <script
    // src>, so it can be skipped on private routes. Its loader URL still has to
    // appear exactly once - a second copy doubles every count.
    //
    // Counting the loader URL, not the bare container ID: the privacy policy
    // names GTM-MGLGXW5V in its own text, and that mention is not a second tag.
    const count = (document.match(new RegExp(`googletagmanager\\.com/gtm\\.js\\?id=${gtmId}`, 'g')) || []).length;
    if (count !== 1) {
      failures.push(
        `analytics: ${relative} references the Google tag container ${count} time(s); expected exactly 1. ` +
          'Two copies double-count every visit.'
      );
    }
    // It has to be in <head>, and before the body: Tag Manager is supposed to
    // see the whole page load, not the tail of it.
    const headEnd = document.indexOf('</head>');
    const tagAt = document.indexOf(`gtm.js?id=${gtmId}`);
    if (tagAt !== -1 && (headEnd === -1 || tagAt > headEnd)) {
      failures.push(`analytics: ${relative} loads the Google tag outside <head>.`);
    }
  }

  /**
   * Hub pages need prose, and it has to be in the source HTML rather than only
   * after the app boots. Counted from the emitted file: a prerender that stops
   * including the copy fails here rather than silently going thin.
   *
   * The floors are deliberately below the copy's actual length (832/352/334
   * words) so a reasonable edit does not break the build, while the failure it
   * guards against - text vanishing entirely - is still caught.
   */
  const hubFloors = { 'index.html': 500, 'search/index.html': 250, 'hashtags/index.html': 250 };
  for (const [relative, floor] of Object.entries(hubFloors)) {
    const file = path.join(DIST_DIR, relative);
    if (!fs.existsSync(file)) continue; // a missing file is reported by the page checks above
    const document = fs.readFileSync(file, 'utf8');
    const body = document.split('<body')[1] || '';
    const visible = body
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z#0-9]+;/gi, ' ')
      .split(/\s+/)
      .filter(Boolean);
    if (visible.length < floor) {
      failures.push(
        `hub copy: ${relative} has ${visible.length} words of crawlable text, expected at least ${floor}. ` +
          'The explanatory copy is missing from the prerendered page.'
      );
    }
    // A snippet limit of -1 suppresses the snippet that this text exists to earn.
    if (/max-snippet:-1/.test(document)) {
      failures.push(
        `hub copy: ${relative} still sets max-snippet:-1, which suppresses the text snippet ` +
          'the page copy was written for.'
      );
    }
  }

  const searchPage = read(path.join(DIST_DIR, 'search/index.html'));
  if (searchPage && !/<meta name="robots" content="noindex, follow"/.test(searchPage)) {
    failures.push('search/index.html: must be noindex, follow (utility page, out of the sitemap).');
  }

  const requiredPages = ['help/index.html', 'terms/index.html', 'privacy/index.html'];
  const missingLegal = requiredPages.filter((relative) => !fs.existsSync(path.join(DIST_DIR, relative)));
  if (missingLegal.length) {
    failures.push(
      `legal: ${missingLegal.join(', ')} not prerendered. /more/ links to these pages; ` +
        'without them those links fall through to the homepage redirect.'
    );
  }

  if (missingHeading.length) {
    failures.push(
      `prerender: ${missingHeading.length} page(s) have no <h1> (e.g. ${missingHeading.slice(0, 3).join(', ')}).`
    );
  }
  if (missingLinks.length) {
    failures.push(
      `prerender: ${missingLinks.length} page(s) have no internal links (e.g. ${missingLinks.slice(0, 3).join(', ')}), ` +
        'so the crawler cannot walk the site from the HTML.'
    );
  }
  if (missingRating.length) {
    failures.push(
      `prerender: ${missingRating.length} page(s) are missing <meta name="rating" content="adult"> ` +
        `(e.g. ${missingRating.slice(0, 3).join(', ')}). Google requires the explicit label on adult pages.`
    );
  }
  if (wrongProfileBody.length) {
    failures.push(
      `prerender: ${wrongProfileBody.length} profile page(s) do not describe the profile they are served for ` +
        `(e.g. ${wrongProfileBody.slice(0, 3).join('; ')}). A profile page that serves the directory ` +
        'copy is one page duplicated across the sitemap, which Google will not rank.',
    );
  }
  if (duplicated.length) {
    const [text, count] = duplicated[0];
    failures.push(
      `prerender: ${duplicated.length} block(s) of identical body text across ${count} URL(s), e.g. one used by ` +
        `${count} pages starting "${text.slice(0, 60)}". Prerendering is not idempotent - usually ` +
        'scripts/prerender.mjs was run twice against the same dist/ and used the home page as its template.',
    );
  }
  if (
    !shellPages.length &&
    !missingHeading.length &&
    !missingLinks.length &&
    !missingRating.length &&
    !wrongProfileBody.length &&
    !duplicated.length
  ) {
    notes.push(
      `prerender: ${locs.length} pages have real content, an <h1>, internal links and the adult rating label`,
    );
  }

  if (missingPages.length) {
    failures.push(
      `prerender: ${missingPages.length} sitemap URL(s) have no HTML file ` +
        `(e.g. ${missingPages.slice(0, 3).join(', ')}) - run scripts/prerender.mjs`
    );
  }
  if (badCanonicals.length) {
    failures.push(
      `prerender: ${badCanonicals.length} page(s) have wrong/missing metadata ` +
        `(e.g. ${badCanonicals.slice(0, 3).join(', ')})`
    );
  }
  if (!missingPages.length && !badCanonicals.length) {
    notes.push(`prerender: ${locs.length} pages have matching canonicals + metadata`);
  }
}

/**
 * First paint must be dark.
 *
 * Every page in the app is near-black, but the shell used to carry light
 * utilities (`bg-gray-50 text-slate-900`), and the prerendered markup is visible
 * until React mounts - so every refresh flashed a white page of bare text before
 * the app appeared. Colour is set on the body and inlined in a <style>, so it
 * does not depend on the stylesheet arriving first.
 */
const shellHtml = read(path.join(DIST_DIR, 'index.html'));
if (shellHtml) {
  const bodyClass = (shellHtml.match(/<body[^>]*class="([^"]*)"/) || [])[1] || '';
  // Both themes must be expressible from the markup: a default background and a
  // `dark:` variant, since the class on <html> decides which one applies.
  if (!/\bbg-white\b/.test(bodyClass) || !/\bdark:bg-black\b/.test(bodyClass)) {
    failures.push(
      `dist/index.html: <body> has no light/dark pair (class="${bodyClass.trim()}"). The ` +
        'prerendered markup shows until React mounts, so it must be themed from the markup.',
    );
  }
  if (!/<style>[^<]*html\{[^<]*background:#000/.test(shellHtml)) {
    failures.push(
      'dist/index.html: no inline background in <head> - the colour then waits on ' +
        'index.css, which is a request first paint can outrun.',
    );
  }

  /**
   * The theme decision has to be made before first paint.
   *
   * If it is left to React, the page is drawn dark (or light) and then corrected
   * once the bundle runs - which is a flash, and the reason the toggle looked
   * broken. The inline script must set the `dark` class on <html> in <head>.
   */
  const head = shellHtml.slice(0, shellHtml.search(/<\/head>/i));
  if (!/classList\.(add|remove|toggle)\(\s*['"]dark['"]/.test(head)) {
    failures.push(
      'dist/index.html: no inline theme bootstrap in <head>. Without it the theme is applied ' +
        'after first paint, which flashes and breaks the saved preference.',
    );
  }

  /**
   * Tailwind must be compiled. It used to arrive as cdn.tailwindcss.com, which
   * generates the stylesheet in the browser: until it finished, no utility class
   * existed, so every reload showed un-styled markup on top of a dark body.
   */
  if (/cdn\.tailwindcss\.com/.test(shellHtml)) {
    failures.push(
      'dist/index.html still loads cdn.tailwindcss.com. Utilities would be generated in the ' +
        'browser, which is what causes un-styled first paint. Use the compiled stylesheet.',
    );
  }

  const builtCss = read(path.join(DIST_DIR, 'assets', (shellHtml.match(/assets\/(index-[\w-]+\.css)/) || [])[1] || ''));
  if (!builtCss) {
    failures.push('dist/index.html: no built stylesheet found - Tailwind is not being compiled.');
  } else if (!/\.bg-black|--tw-|rounded-3xl/.test(builtCss)) {
    failures.push(
      'the built stylesheet contains no Tailwind utilities - check postcss.config.js and ' +
        'the @tailwind directives in index.css.',
    );
  } else {
    notes.push('dist/index.html: compiled Tailwind + inline theme bootstrap');
  }

  /**
   * The crawler copy must be visible to a renderer - this is the inversion of the
   * rule that used to live here, and the inversion is the fix.
   *
   * The old guard failed the build if the copy was NOT hidden by an inline
   * `display: none`. That guard was doing its job: it kept a plain-text flash off
   * the screen. But hiding the copy is also what left Google's renderer with an
   * empty `#root` on 136 pages, and "Crawled - currently not indexed" is the
   * result. The flash is now prevented by styling the copy inline instead of
   * hiding it, so the checks below assert the opposite of what they used to.
   */
  if (/<div id="root">\s*<div class="prerender-content"/.test(shellHtml)) {
    failures.push(
      'dist/index.html: the prerendered copy is inside #root. React replaces that whole ' +
        'element on mount, so the copy would disappear and be re-rendered - it must stay ' +
        'outside #root.',
    );
  }
  const headPart = shellHtml.slice(0, shellHtml.search(/<\/head>/i));
  if (/\[data-prerender\][^<]*\{[^}]*display:\s*none/.test(headPart)) {
    failures.push(
      'dist/index.html: [data-prerender] is hidden with display:none again. That leaves ' +
        "Google's renderer with an empty #root and no visible text on every page.",
    );
  }
  if (/<noscript>\s*<div class="prerender-content"/.test(shellHtml)) {
    failures.push(
      'dist/index.html: the prerendered copy is back inside <noscript>. A renderer does not ' +
        'display <noscript>, so the page has no visible body text without running React.',
    );
  }
  if (/<div class="prerender-content"[^>]*aria-hidden/.test(shellHtml)) {
    failures.push(
      'dist/index.html: the prerendered copy carries aria-hidden, which marks the only body ' +
        'text on the page as decorative.',
    );
  }
  // Styled inline, so no external stylesheet has to arrive before first paint.
  if (!/\.prerender-content\{display:block/.test(shellHtml)) {
    failures.push(
      'dist/index.html: the prerendered copy has no inline styles. Its look would then ' +
        'depend on index.css arriving, which is the flash this markup was moved out of ' +
        '#root to avoid.',
    );
  }
}

/* 3. robots.txt ------------------------------------------------------------ */
const robots = read(path.join(DIST_DIR, 'robots.txt')) ?? read(path.join(PUBLIC_DIR, 'robots.txt'));

if (!robots) {
  failures.push('robots.txt not found');
} else {
  if (!robots.includes(`Sitemap: ${siteUrl}/sitemap.xml`)) {
    failures.push(`robots.txt: missing "Sitemap: ${siteUrl}/sitemap.xml"`);
  }
  if (/^\s*Disallow:\s*\/\s*$/m.test(robots)) {
    failures.push('robots.txt: contains "Disallow: /" which blocks every crawler');
  }
  /**
   * `/api/public/` must stay crawlable.
   *
   * The app calls it on every page load to merge CMS profiles and live adverts.
   * While `Disallow: /api/` was in this file, Googlebot's renderer could not make
   * that call, Search Console's URL Inspection reported the blocked subresource,
   * and pages rendered without their data. A blanket `/api/` block is the failure
   * this catches, so a future edit cannot reintroduce it silently.
   */
  const publicApiAllow = /^\s*Allow:\s*\/api\/public\/\s*$/m.test(robots);
  if (!publicApiAllow) {
    failures.push(
      'robots.txt: missing "Allow: /api/public/". The app fetches that endpoint on ' +
        'every page and Googlebot cannot render a page whose data call is blocked.',
    );
  }
  // Every agent group must carry the Allow. A crawler reading the `Googlebot`
  // group ignores `User-agent: *` entirely, so the rule has to be repeated there.
  const groups = robots.split(/^\s*$/m).filter((g) => /User-agent:/i.test(g));
  for (const group of groups) {
    const agent = (group.match(/User-agent:\s*(.+)/i) || [])[1]?.trim() || 'unknown';
    if (!/^\s*Allow:\s*\/api\/public\/\s*$/m.test(group)) {
      failures.push(`robots.txt: the ${agent} group does not allow /api/public/`);
    }
    if (/^\s*Allow:\s*\/api\/public\/\s*$/m.test(group) && !/^\s*Disallow:\s*\/api\/\s*$/m.test(group)) {
      failures.push(`robots.txt: the ${agent} group opened /api/ wider than /api/public/`);
    }
  }
  notes.push(`robots.txt OK (${groups.length} agent groups, /api/public/ allowed)`);
}

/* 5. Home page metadata ---------------------------------------------------- */
const home = read(path.join(DIST_DIR, 'index.html'));
if (home) {
  if (!/<link rel="canonical" href="[^"]+\/"\s*\/?>/.test(home)) {
    failures.push('dist/index.html: missing trailing-slash canonical');
  }
  for (const required of [
    /<meta name="description" content="[^"]+"/,
    /<meta property="og:image" content="[^"]+"/,
    /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml"/,
    /<link rel="icon" href="\/favicon\.ico"/,
    /<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png"/,
  ]) {
    if (!required.test(home)) failures.push(`dist/index.html: missing ${required}`);
  }
  notes.push('dist/index.html: canonical, description, og:image, favicon OK');
}

/* 6. No soft-404 catch-all ------------------------------------------------- */
const redirects =
  read(path.join(DIST_DIR, '_redirects')) ?? read(path.join(PUBLIC_DIR, '_redirects'));

if (redirects) {
  const catchAll = redirects
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .find((line) => /^\S+\s+\S+\s+200\b/.test(line) && /^\*|^\/\*/.test(line));

  if (catchAll) {
    failures.push(
      `_redirects: catch-all SPA rewrite still present ("${catchAll}") - unknown URLs would ` +
        'return 200 and become soft 404s. All routes are prerendered, so remove it.'
    );
  } else {
    notes.push('_redirects: no soft-404 catch-all');
  }
}

if (!fs.existsSync(path.join(DIST_DIR, '404.html'))) {
  failures.push('dist/404.html: missing (Cloudflare Pages needs it to return real 404s)');
} else {
  const notFound = fs.readFileSync(path.join(DIST_DIR, '404.html'), 'utf8');
  if (!/noindex/.test(notFound)) failures.push('dist/404.html: must be noindex');
  else notes.push('dist/404.html: present and noindex');
}

/* Required static assets (icons, social image, manifest) ------------------ */
const REQUIRED_ASSETS = [
  'favicon.svg',
  'favicon.ico',
  'favicon-16.png',
  'favicon-32.png',
  'favicon-48.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon-512-maskable.png',
  'logo.svg',
  'og-image.png',
  'site.webmanifest',
];

for (const asset of REQUIRED_ASSETS) {
  const inDist = fs.existsSync(path.join(DIST_DIR, asset));
  const inPublic = fs.existsSync(path.join(PUBLIC_DIR, asset));
  if (!inDist && !inPublic) failures.push(`asset missing: ${asset} (needed for icons/social previews)`);
}
if (!failures.some((failure) => failure.startsWith('asset missing'))) {
  notes.push(`assets: ${REQUIRED_ASSETS.length} icons/manifest/social image present`);
}

/* Also make sure the canonical form is what we think it is. */
if (canonicalPath('/profile/example') !== '/profile/example/') {
  failures.push('canonicalPath() is not producing trailing-slash paths');
}

/* Report ------------------------------------------------------------------- */
for (const note of notes) console.log(`[check-seo] OK  ${note}`);

if (failures.length) {
  console.error('[check-seo] FAILED');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('[check-seo] All checks passed.');
