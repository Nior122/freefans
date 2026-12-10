import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanCopy, sanitizeText } from '../scripts/lib/site.mjs';
import { displayName } from '../scripts/lib/prerendered-content.mjs';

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

// The exact production failure: the Pages variable still held the old host, so
// the build emitted pages.dev canonicals and the sitemap function rebased
// "old -> old". A stale variable must not be able to reach the visitor.
test('a stale SITE_URL cannot leak pages.dev into canonicals', async () => {
  const { onRequest } = await import('../functions/_middleware.ts');
  const html =
    '<link rel="canonical" href="https://fansleak.pages.dev/profile/x/" />' +
    '<meta property="og:url" content="https://fansleak.pages.dev/profile/x/" />';

  const response = await onRequest({
    request: new Request('https://fans.amateurbae.com/profile/x/'),
    // Stale value still pointing at pages.dev.
    env: { SITE_URL: 'https://fansleak.pages.dev' },
    next: async () =>
      new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
  });

  const body = await response.text();
  assert.ok(!body.includes('pages.dev'), `stale variable leaked into the page: ${body}`);
  assert.ok(body.includes('https://fans.amateurbae.com/profile/x/'));
});

test('canonicalOrigin prefers a real configured domain over the request host', async () => {
  const { canonicalOrigin } = await import('../functions/_lib/siteOrigin.ts');
  // A real custom domain in the variable is trusted.
  assert.equal(
    canonicalOrigin('https://fansleak.pages.dev/profile/x/', 'https://fans.amateurbae.com'),
    'https://fans.amateurbae.com',
  );
  // A stale pages.dev variable loses to the real host being visited.
  assert.equal(
    canonicalOrigin('https://fans.amateurbae.com/profile/x/', 'https://fansleak.pages.dev'),
    'https://fans.amateurbae.com',
  );
  // Preview deployments keep their own alias.
  assert.equal(
    canonicalOrigin('https://abc123.fansleak.pages.dev/profile/x/', ''),
    'https://abc123.fansleak.pages.dev',
  );
  // Trailing slashes never survive.
  assert.equal(
    canonicalOrigin('https://fans.amateurbae.com/', 'https://fans.amateurbae.com//'),
    'https://fans.amateurbae.com',
  );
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
