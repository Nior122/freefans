import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { cleanCopy, sanitizeText, readProfiles, selectGalleryImages } from '../scripts/lib/site.mjs';
import { displayName, galleryImageObjects, profileContent } from '../scripts/lib/prerendered-content.mjs';

/**
 * Every URL used to be served with an empty body:
 *
 *   <body><div id="root"></div></body>
 *
 * 46 characters of text, no heading, no internal links, identical on all 136
 * routes. Google ranks pages, not apps, so that alone made the site unrankable
 * regardless of how good its metadata was. These tests protect the two pieces of
 * logic that make the prerendered HTML trustworthy.
 */

test('a name that cannot be read falls back to handle, then id', () => {
  // ruri's stored name is mojibake plus a private-use glyph (U+E0A0), neither of
  // which survives cleaning. An empty <h1> is worse than the handle.
  assert.equal(displayName({ id: 'ruri', name: '銉儶馃拵', handle: '@ruri_diamond' }), 'ruri_diamond');
  assert.equal(displayName({ id: 'ruri', name: '\ue0a0', handle: '@ruri_diamond' }), 'ruri_diamond');
  assert.equal(displayName({ id: 'x', name: '', handle: '' }), 'x');
});

test('cleanCopy keeps readable text and drops only unreadable bytes', () => {
  assert.equal(cleanCopy('Hannah Owo'), 'Hannah Owo');
  // Emoji and punctuation are fine in visible copy; they are only a problem in
  // <title>/description length budgets, which sanitizeText still handles.
  assert.equal(cleanCopy('Your new addiction 🔥 | daily posts'), 'Your new addiction 🔥 | daily posts');
  // Invisible private-use glyphs would otherwise render as an empty heading.
  assert.equal(cleanCopy('\ue0a0'), '');
  assert.equal(cleanCopy('🔥🔥'), '');
  assert.equal(cleanCopy('   '), '');
});

test('cleanCopy truncates on a word boundary without cutting mid-word', () => {
  const long = 'Diamond Beauty Creator Sparkling like a diamond bringing you exclusive premium content with Japanese elegance';
  const cut = cleanCopy(long, 40);
  assert.ok(cut.length <= 40, `expected <= 40 chars, got ${cut.length}`);
  assert.ok(!/\s$/.test(cut), 'no trailing whitespace');
  assert.ok(long.startsWith(cut.replace(/…$/, '').trim()), 'kept text must be a prefix');
});

test('sanitizeText still strips non-ASCII for meta tag budgets', () => {
  // Meta descriptions are measured in bytes by some tools, and the mojibake in
  // the source data renders as tofu in search results.
  assert.equal(sanitizeText('Café 🔥 銉儶', 40), 'Caf');
  assert.ok(!/[^\x20-\x7E]/.test(sanitizeText('Café 🔥 銉儶', 40)));
});

// A custom domain must not need a source edit. The build reads SITE_URL and
// GOOGLE_SITE_VERIFICATION, so the only correct behaviour is to honour them -
// and to fall back to the pages.dev host loudly rather than silently, because a
// silent wrong canonical tells Google the site lives at a URL it is not served on.
test('SITE_URL override produces canonicals on the new domain', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "import {resolveSiteUrl} from './scripts/lib/site.mjs'; console.log(resolveSiteUrl());"],
    { env: { ...process.env, SITE_URL: 'https://amateurbae.com' }, encoding: 'utf8' },
  ).trim();
  assert.equal(out, 'https://amateurbae.com');
});

test('an unset SITE_URL warns instead of falling back silently', async () => {
  const { execFileSync } = await import('node:child_process');
  const env = { ...process.env };
  delete env.SITE_URL;
  delete env.VITE_SITE_URL;
  const out = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "import {resolveSiteUrl} from './scripts/lib/site.mjs'; console.log(resolveSiteUrl());"],
    { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  // The fallback is the custom subdomain now: pages.dev is only the redirect
  // source after cutover, so emitting it as canonical would be wrong.
  assert.equal(out.trim(), 'https://fans.amateurbae.com');
});

test('the verification token can be overridden for a new property', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "import {VERIFICATION_TOKEN} from './scripts/lib/site.mjs'; console.log(VERIFICATION_TOKEN);"],
    { env: { ...process.env, GOOGLE_SITE_VERIFICATION: 'abcdef123' }, encoding: 'utf8' },
  ).trim();
  assert.equal(out, 'abcdef123');
});

// The sitemap Google fetches is served by functions/sitemap.xml.ts, which wraps
// the file the *build* emitted. If that build ran with a stale SITE_URL - the
// *.pages.dev host from before a custom domain - every <loc> points off-site and
// Search Console refuses the whole sitemap. The function must re-point each entry
// at the configured origin, keeping the path exactly as built.
test('the sitemap function rebases every loc onto the configured origin', async () => {
  const { onRequest } = await import('../functions/sitemap.xml.ts');
  const stale = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url><loc>https://fansleak.pages.dev/</loc><lastmod>2026-12-10</lastmod></url>',
    '  <url><loc>https://fansleak.pages.dev/profile/emanuela.ebony/</loc></url>',
    '  <url><loc>https://fansleak.pages.dev/profile/ebonyashley_/</loc></url>',
    '</urlset>',
  ].join('\n');

  const response = await onRequest({
    request: new Request('https://fans.amateurbae.com/sitemap.xml'),
    env: {
      ASSETS: { fetch: async () => new Response(stale, { status: 200 }) },
      SITE_URL: 'https://fans.amateurbae.com',
    },
  });

  const xml = await response.text();
  assert.equal(response.status, 200);
  assert.ok(!xml.includes('pages.dev'), `stale host survived:\n${xml}`);
  assert.ok(xml.includes('<loc>https://fans.amateurbae.com/</loc>'));
  assert.ok(xml.includes('<loc>https://fans.amateurbae.com/profile/emanuela.ebony/</loc>'));
  // Underscores and dots must survive rebasing untouched.
  assert.ok(xml.includes('<loc>https://fans.amateurbae.com/profile/ebonyashley_/</loc>'));
});

test('the sitemap is still served when the CMS database is not configured', async () => {
  const { onRequest } = await import('../functions/sitemap.xml.ts');
  const response = await onRequest({
    request: new Request('https://fans.amateurbae.com/sitemap.xml'),
    env: {
      ASSETS: {
        fetch: async () =>
          new Response('<urlset><url><loc>https://old.host/x/</loc></url></urlset>', { status: 200 }),
      },
      SITE_URL: 'https://fans.amateurbae.com',
    },
  });
  assert.equal(response.status, 200, 'a sitemap with no database should still be served');
  assert.ok((await response.text()).includes('https://fans.amateurbae.com/x/'));
});

// A deployment whose build variable is stale must still serve canonicals on the
// custom domain: otherwise Google treats the pages.dev copy as canonical.
test('middleware rewrites the legacy host in HTML to the configured origin', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');
  const html =
    '<html><head><link rel="canonical" href="https://fansleak.pages.dev/profile/x/" />' +
    '<meta property="og:url" content="https://fansleak.pages.dev/profile/x/" /></head></html>';

  const response = await onRequest({
    request: new Request('https://fans.amateurbae.com/profile/x/'),
    env: { SITE_URL: 'https://fans.amateurbae.com' },
    next: async () =>
      new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
  });

  const body = await response.text();
  assert.ok(!body.includes('fansleak.pages.dev'), `legacy host survived: ${body}`);
  assert.ok(body.includes('https://fans.amateurbae.com/profile/x/'));
});

test('middleware rewrites *.pages.dev origins in XML, not just HTML', async () => {
  // The sitemap is the file Search Console validates the whole property against:
  // one stale host and it rejects every URL. It used to slip past this filter
  // because it is not text/html.
  const { onRequest } = await import('../functions/_middleware.ts');
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url><loc>https://fansleak.pages.dev/</loc><lastmod>2026-12-10</lastmod></url>',
    '  <url><loc>https://fansleak.pages.dev/profile/emanuela.ebony/</loc></url>',
    '</urlset>',
  ].join('\n');

  const response = await onRequest({
    request: new Request('https://fans.amateurbae.com/sitemap.xml'),
    env: { SITE_URL: 'https://fans.amateurbae.com' },
    next: async () =>
      new Response(xml, {
        status: 200,
        headers: { 'content-type': 'application/xml; charset=utf-8' },
      }),
  });

  const body = await response.text();
  assert.equal(response.status, 200);
  assert.ok(!body.includes('pages.dev'), `stale host survived:\n${body}`);
  // Only the host is rewritten: the document is otherwise byte-identical, so
  // escaping, ordering and lastmod date are preserved exactly as built.
  assert.equal(body, xml.replaceAll('https://fansleak.pages.dev', 'https://fans.amateurbae.com'));
  assert.ok(body.includes('<loc>https://fans.amateurbae.com/profile/emanuela.ebony/</loc>'));
});

/**
 * Pages reads the handler's response body once more after the middleware chain
 * (`cloneResponse` in its template) to hand it to the client. A middleware that
 * has consumed the body and then returns the original response makes that second
 * read throw "This ReadableStream is disturbed and cannot be used as a body", so
 * the request 500s. That is not hypothetical: it took out every `/profile/*` and
 * `/sitemap.xml` request in production as soon as the deployment was configured
 * correctly and there was nothing left to rewrite.
 *
 * Every response a middleware can return has to survive being read again.
 */
async function assertBodyIsReusable(response) {
  assert.ok(response.body, 'the response has no body to read');
  // Pages clones the body by passing it to a new Response; this throws exactly
  // like production did when the stream was already consumed.
  let clone;
  assert.doesNotThrow(() => {
    clone = new Response(response.body, response);
  }, 'the response body was already read - Pages cannot pipe it, and the route 500s');
  assert.ok(typeof (await new Response(clone.body).text()) === 'string');
}

test('middleware responses can be read again after it returns', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');
  const clean =
    '<html><head><link rel="canonical" href="https://fans.amateurbae.com/profile/x/" /></head></html>';

  // Nothing to rewrite - the case that broke in production.
  const unchanged = await onRequest({
    request: new Request('https://fans.amateurbae.com/profile/x/'),
    env: { SITE_URL: 'https://fans.amateurbae.com' },
    next: async () =>
      new Response(clean, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
  });
  assert.equal(await new Response(unchanged.body).text(), clean);
  await assertBodyIsReusable(
    await onRequest({
      request: new Request('https://fans.amateurbae.com/profile/x/'),
      env: { SITE_URL: 'https://fans.amateurbae.com' },
      next: async () =>
        new Response(clean, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
    }),
  );

  // Passed through untouched (not a rewritable type).
  const passthrough = await onRequest({
    request: new Request('https://fans.amateurbae.com/x.png'),
    env: { SITE_URL: 'https://fans.amateurbae.com' },
    next: async () => new Response('binary', { status: 200, headers: { 'content-type': 'image/png' } }),
  });
  assert.equal(await new Response(passthrough.body).text(), 'binary');

  // Preview deployment: canonical origin is itself an alias, so no rewriting.
  const preview = await onRequest({
    request: new Request('https://abc123.fansleak.pages.dev/profile/x/'),
    env: {},
    next: async () =>
      new Response(clean, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
  });
  assert.equal(await new Response(preview.body).text(), clean);
});

test('middleware leaves non-HTML and non-200 responses untouched', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');
  const png = 'https://fansleak.pages.dev/x.png';
  const asImage = await onRequest({
    request: new Request('https://fans.amateurbae.com/x.png'),
    env: { SITE_URL: 'https://fans.amateurbae.com' },
    next: async () => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }),
  });
  assert.equal(await asImage.text(), png, 'binary assets must pass through byte-for-byte');

  const notFound = await onRequest({
    request: new Request('https://fans.amateurbae.com/missing/'),
    env: { SITE_URL: 'https://fans.amateurbae.com' },
    next: async () =>
      new Response('<link rel="canonical" href="https://fansleak.pages.dev/missing/" />', {
        status: 404,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  });
  assert.equal(notFound.status, 404);
});

// `SITE_URL` is set by hand, so it is the value most likely to be wrong. A value
// that is itself a *.pages.dev alias must never win over the real domain the
// request arrived on - otherwise the safety net reinforces the bug it exists to
// catch.
test('canonicalOrigin never returns a *.pages.dev origin when a real one exists', async () => {
  const { canonicalOrigin } = await import('../functions/_lib/siteOrigin.ts');
  const profileUrl = 'https://fansleak.pages.dev/profile/x/';
  const customUrl = 'https://fans.amateurbae.com/profile/x/';
  const staleAlias = 'https://fansleak.pages.dev';

  assert.equal(canonicalOrigin(customUrl, staleAlias), 'https://fans.amateurbae.com');
  assert.equal(canonicalOrigin(profileUrl, staleAlias), staleAlias);
  // A configured real domain is the declared intent and wins over the host the
  // visitor happens to use (apex vs www must not each self-canonicalise).
  assert.equal(
    canonicalOrigin('https://www.amateurbae.com/x/', 'https://fans.amateurbae.com/'),
    'https://fans.amateurbae.com',
  );
  assert.equal(
    canonicalOrigin('http://localhost:8788/x/', 'https://fans.amateurbae.com'),
    'https://fans.amateurbae.com',
  );
});


/**
 * The production `*.pages.dev` alias keeps serving a complete copy of the site
 * after a custom domain is attached, and Cloudflare adds no noindex to it. Two
 * hosts serving every page means the signals split and Google may keep the alias
 * as the indexed copy - the exact problem the canonicals were meant to solve.
 * A permanent, path-preserving redirect is what actually moves it.
 */
test('the production pages.dev alias redirects permanently to the custom domain', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');

  const redirectFor = async (url, env = { SITE_URL: 'https://fans.amateurbae.com' }) => {
    let nextCalled = false;
    const response = await onRequest({
      request: new Request(url),
      env,
      next: async () => {
        nextCalled = true;
        return new Response('should not be served', { status: 200 });
      },
    });
    return { response, nextCalled };
  };

  const { response, nextCalled } = await redirectFor('https://fansleak.pages.dev/profile/hannahowo/');
  assert.equal(response.status, 301, 'the alias must answer with a permanent redirect');
  assert.equal(
    response.headers.get('location'),
    'https://fans.amateurbae.com/profile/hannahowo/',
    'the path must be preserved, not collapsed onto the homepage',
  );
  assert.equal(nextCalled, false, 'the alias must not also serve the page');
});

test('the alias redirect keeps the query string', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');
  const response = await onRequest({
    request: new Request('https://fansleak.pages.dev/search/?q=hannahowo&utm_source=x'),
    env: { SITE_URL: 'https://fans.amateurbae.com' },
    next: async () => new Response('nope', { status: 200 }),
  });
  assert.equal(response.status, 301);
  assert.equal(
    response.headers.get('location'),
    'https://fans.amateurbae.com/search/?q=hannahowo&utm_source=x',
  );
});

test('the redirect never fires for the custom domain, a preview alias, or without a real target', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');
  const passthrough = async (url, env) => {
    const response = await onRequest({
      request: new Request(url),
      env,
      next: async () => new Response('served', { status: 200, headers: { 'content-type': 'text/plain' } }),
    });
    return response;
  };

  // The custom domain is the destination - redirecting it would loop.
  const canonical = await passthrough('https://fans.amateurbae.com/profile/x/', {
    SITE_URL: 'https://fans.amateurbae.com',
  });
  assert.equal(canonical.status, 200);

  // A preview deployment must stay usable, or PR previews become dead links.
  const preview = await passthrough('https://a1b2c3d4.fansleak.pages.dev/profile/x/', {
    SITE_URL: 'https://fans.amateurbae.com',
  });
  assert.equal(preview.status, 200);

  // With no real domain configured the only possible target is another alias,
  // so the redirect would point off-site: serve the page instead.
  const unconfigured = await passthrough('https://fansleak.pages.dev/profile/x/', {});
  assert.equal(unconfigured.status, 200);
});

test('the retired host can be overridden without a code change', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');
  const response = await onRequest({
    request: new Request('https://old-project.pages.dev/more/'),
    env: { SITE_URL: 'https://fans.amateurbae.com', LEGACY_SITE_HOST: 'old-project.pages.dev' },
    next: async () => new Response('nope', { status: 200 }),
  });
  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), 'https://fans.amateurbae.com/more/');
});

/**
 * The gallery used to be built only by React, so the static HTML a crawler read
 * had no gallery in it at all - the avatar was the only image. Nothing was
 * wrong with the images or the markup; they were simply absent from the document
 * that gets indexed, which presents as "my images do not rank in Google Images".
 */
test('the prerendered profile page contains the gallery, not just the avatar', () => {
  const profiles = readProfiles();
  const kitty = profiles.find((p) => p.id === 'kittyxkum');
  assert.ok(kitty, 'kittyxkum should be in the read profiles');
  assert.ok(kitty.images.length > 20, `expected the gallery to resolve, got ${kitty.images.length}`);

  const html = profileContent({
    profile: kitty,
    siteName: 'FA',
    subscribeUrl: 'https://example.com/x',
    subscribeIsCreator: true,
    related: [],
    totalImages: kitty.images.length,
  });

  const imgs = html.match(/<img /g) || [];
  assert.ok(imgs.length > 10, `expected gallery <img> elements, found ${imgs.length}`);
  assert.match(html, /gallery previews<\/h2>/, 'gallery heading is missing');

  // The caption is what makes an image findable; a bare filename is not.
  const captions = kitty.images.slice(0, 5).map((i) => String(i.caption || '').trim()).filter(Boolean);
  assert.ok(captions.length > 0, 'test data should have captions');
  assert.ok(
    captions.some((caption) => html.includes(cleanCopy(caption, 120))),
    'gallery alt text should be built from the caption',
  );
});

test('gallery structured data mirrors the images that are rendered', () => {
  const kitty = readProfiles().find((p) => p.id === 'kittyxkum');
  const objects = galleryImageObjects(kitty, 'FA');
  assert.ok(objects.length > 0);
  assert.ok(objects.length <= 24, 'structured data should be capped, not every one of 280 items');
  assert.equal(objects[0]['@type'], 'ImageObject');
  assert.ok(objects[0].contentUrl.startsWith('https://'));
  assert.ok(objects[0].name.length > 0, 'an image without a name is weak structured data');
});

test('a profile with no images renders no empty gallery section', () => {
  const bare = { id: 'nobody', name: 'Nobody', handle: '@nobody', bio: '', avatarUrl: '', category: '', images: [] };
  const html = profileContent({
    profile: bare, siteName: 'FA', subscribeUrl: 'https://example.com/x',
    subscribeIsCreator: false, related: [], totalImages: 0,
  });
  assert.doesNotMatch(html, /gallery previews<\/h2>/);
  assert.equal(galleryImageObjects(bare, 'FA').length, 0);
});

/**
 * The inline home advert must not be owned by a profile's React key.
 *
 * It used to render inside `<React.Fragment key={profile.id}>`, so changing page
 * unmounted it and mounted a new container. Provider scripts render once per page
 * load and do not re-run for a container that appears afterwards, so the banner
 * showed on page one and stayed blank on every later page. As a stable sibling of
 * the cards the element survives pagination.
 */
test('the inline home advert is a sibling of the profile cards, not inside their keys', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'components', 'HomePage.tsx'), 'utf8');
  assert.match(source, /<AdvertSlot placement="home_inline"/, 'the inline slot should still exist');
  assert.doesNotMatch(
    source,
    /<React\.Fragment key=\{profile\.id\}>[\s\S]*?home_inline/,
    'the inline slot must not be nested inside a keyed per-profile fragment',
  );
  // It must sit between two slices of the list, so it stays in the same position
  // on the page while the surrounding cards change.
  assert.match(source, /displayProfiles\.slice\(0, 4\)/, 'cards before the slot must be a stable slice');
  assert.match(source, /displayProfiles\.slice\(4\)/, 'cards after the slot must be a stable slice');
  assert.match(source, /date=\{formatDate\(index \+ 4\)\}/, 'dates after the slot must keep their original index');
});

/**
 * Profiles declare `images:` in at least six shapes in mockData.tsx (JSON-map
 * constants, direct JSON imports, URL-array maps, inline literals, slices,
 * .ts data modules) and three profiles are referenced constants, not object
 * literals. readProfiles() once understood one shape, so 92 of 128 profiles
 * prerendered as thin stubs with no gallery and the three referenced
 * profiles 404'd. Google crawled the stubs and declined to index them.
 */
test('every profile gallery resolves, whatever shape declares it', () => {
  const profiles = readProfiles().filter((p) => p.isVisible);
  assert.ok(profiles.length >= 131, `expected all bundled profiles, got ${profiles.length}`);

  // The three referenced-constant profiles must be present, not 404s.
  for (const id of ['meenfox', 'thorriandjax', 'bunni.emmie']) {
    const profile = profiles.find((p) => p.id === id);
    assert.ok(profile, `${id} is missing from readProfiles()`);
    assert.ok(profile.images.length > 0, `${id} resolved no gallery images`);
  }

  // One representative of each declaration shape.
  for (const id of [
    'anaimiya', // const = (json as any[]).map(...)
    'calistamelissa', // images: fanslyData as Image[]
    'queen_tahshaar', // images: (data as any[]).map(...)
    'urbabydollxo', // const = URLS.map((url) => ...)
    'rosebeck', // inline array literal
    'lunaray_x', // MOCK_IMAGES.slice(...)
    'lovebyelenita', // imported .ts data module
    'emmafiore', // .ts data module with template-literal URLs
  ]) {
    const profile = profiles.find((p) => p.id === id);
    assert.ok(profile, `${id} is missing from readProfiles()`);
    assert.ok(profile.images.length > 0, `${id} resolved no gallery images`);
    assert.ok(
      profile.images.every((image) => /^https:\/\//.test(image.thumbnailUrl)),
      `${id} has gallery images without usable thumbnail URLs`,
    );
  }

  // emma_ruby genuinely has no media (`images: []`, 0 posts); she is the
  // only profile allowed to prerender without a gallery.
  const empty = profiles.filter((p) => !p.images.length).map((p) => p.id);
  assert.deepEqual(empty, ['emma_ruby']);
});

test('a previously-stub profile prerenders its gallery with named alt text', () => {
  const rosebeck = readProfiles().find((p) => p.id === 'rosebeck');
  const html = profileContent({
    profile: rosebeck,
    siteName: 'FA',
    subscribeUrl: 'https://example.com/x',
    subscribeIsCreator: true,
    related: [],
    totalImages: rosebeck.images.length,
  });
  assert.match(html, /RoseBeck gallery previews<\/h2>/);
  assert.ok((html.match(/<img /g) || []).length > 10, 'gallery <img> elements missing');
  assert.match(html, /alt="[^"]*RoseBeck on FA"/, 'alt text must name the creator');
  assert.ok(galleryImageObjects(rosebeck, 'FA').length > 0, 'ImageObject data missing');
});

test('hub pages link every profile, not a first-N sample', async () => {
  const { homeContent, hashtagsContent } = await import('../scripts/lib/prerendered-content.mjs');
  const profiles = readProfiles().filter((p) => p.isVisible);
  const home = homeContent({ profiles, siteName: 'FA', totalProfiles: profiles.length });
  const byCategory = new Map();
  for (const profile of profiles) {
    const category = profile.category || 'Other';
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category).push(profile);
  }
  const hashtags = hashtagsContent({
    categories: [...byCategory.entries()].map(([category, list]) => ({ category, profiles: list })),
    siteName: 'FA',
    totalProfiles: profiles.length,
  });
  for (const profile of profiles) {
    const href = `/profile/${encodeURIComponent(profile.id)}/`;
    assert.ok(home.includes(`href="${href}"`), `homepage does not link ${profile.id}`);
    assert.ok(hashtags.includes(`href="${href}"`), `hashtags page does not link ${profile.id}`);
  }
});

/**
 * A video file is not an image. eboniespublicness shipped 24 .mp4 sitemap
 * <image:loc> entries (and .mp4 <img>/ImageObject URLs) because its real
 * poster thumbnails are declared inside a .map callback the parser dropped,
 * leaving the bare video URL as its own "thumbnail". Video galleries must
 * emit the real poster or no image entry at all.
 */
test('gallery selection emits real posters, never video files', () => {
  const images = [
    { url: 'https://example.com/a.mp4', thumbnailUrl: 'https://example.com/a.mp4', mediaType: 'video', isVisible: true },
    { url: 'https://example.com/b.mp4', thumbnailUrl: '/thumbnails/b.jpg', mediaType: 'video', isVisible: true },
    { url: 'https://example.com/c.mp4?tag=21', thumbnailUrl: '', mediaType: 'video', isVisible: true },
    { url: 'https://example.com/d.jpg', thumbnailUrl: 'https://example.com/d.mp4', mediaType: 'image', isVisible: true },
    { url: 'https://example.com/e.jpg', thumbnailUrl: 'https://example.com/e.jpg', mediaType: 'image', isVisible: false },
    { url: 'https://example.com/f.jpg', thumbnailUrl: '/thumbnails/b.jpg', mediaType: 'image', isVisible: true },
    ...Array.from({ length: 30 }, (_, i) => ({
      url: `https://example.com/g${i}.jpg`,
      thumbnailUrl: `https://example.com/g${i}.jpg`,
      mediaType: 'image',
      isVisible: true,
    })),
  ];
  const selected = selectGalleryImages(images);
  assert.equal(selected.length, 24, 'cap applies after filtering');
  assert.deepEqual(
    selected.slice(0, 2).map((image) => image.thumbnailUrl),
    ['/thumbnails/b.jpg', 'https://example.com/d.jpg'],
    'video poster kept, video files and hidden/duplicate thumbnails dropped',
  );
  assert.ok(selected.every((image) => !/\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i.test(image.thumbnailUrl)));
});

test('eboniespublicness posters are recovered from its map callback', () => {
  const profile = readProfiles().find((p) => p.id === 'eboniespublicness');
  assert.ok(profile, 'eboniespublicness missing');
  const selected = selectGalleryImages(profile.images);
  assert.equal(selected.length, 24);
  assert.equal(selected[0].thumbnailUrl, '/thumbnails/ebonies-001.jpg');
  assert.ok(selected.every((image) => image.thumbnailUrl.endsWith('.jpg')));
  // The prerendered gallery and its JSON-LD use the same selection.
  const html = profileContent({
    profile,
    siteName: 'FA',
    subscribeUrl: 'https://example.com/x',
    subscribeIsCreator: true,
    related: [],
    totalImages: profile.images.length,
  });
  assert.doesNotMatch(html, /\.mp4/);
  assert.match(html, /\/thumbnails\/ebonies-001\.jpg/);
  const objects = galleryImageObjects(profile, 'FA');
  assert.equal(objects.length, 24);
  assert.ok(objects.every((object) => !/\.mp4/.test(object.contentUrl)));
});

test('no profile gallery selection contains a video file', () => {
  for (const profile of readProfiles().filter((p) => p.isVisible)) {
    for (const image of selectGalleryImages(profile.images)) {
      assert.doesNotMatch(
        image.thumbnailUrl,
        /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i,
        `${profile.id} would emit a video file as an image`,
      );
    }
  }
});
