import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const routesPath = path.join(ROOT, 'public', '_routes.json');

// Pages Functions only serve certain paths, but ALL non-excluded requests invoke
// the Functions runtime by default and count toward the Workers Free 100k/day
// quota. Static asset requests are free and unlimited. This file is the switch
// that keeps images/CSS/JS out of the quota, so it must not drift from the
// actual `functions/` directory.
const routes = JSON.parse(fs.readFileSync(routesPath, 'utf8'));

test('_routes.json is shipped in public/ so Pages picks it up', () => {
  assert.equal(routes.version, 1);
  assert.ok(Array.isArray(routes.include) && routes.include.length > 0, 'at least one include rule is required');
  assert.ok(Array.isArray(routes.exclude));
  assert.ok(routes.include.length + routes.exclude.length <= 100, 'Cloudflare allows at most 100 rules');
  for (const rule of [...routes.include, ...routes.exclude]) {
    assert.ok(rule.length <= 100, `rule too long: ${rule}`);
    assert.ok(rule.startsWith('/'), `rule must start with "/": ${rule}`);
  }
});

test('every Pages Function route is included', () => {
  const includes = routes.include;
  const has = (pattern) => includes.includes(pattern);

  // functions/api/[[path]].ts  -> /api/*
  assert.ok(has('/api/*'), 'the CMS/admin API must invoke Functions');
  // functions/profile/[id].ts  -> /profile/*
  assert.ok(has('/profile/*'), 'dynamic profile pages must invoke Functions');
  // functions/contact-catalogue.json.ts
  assert.ok(has('/contact-catalogue.json'), 'the catalogue endpoint must invoke Functions');
  // functions/sitemap.xml.ts
  assert.ok(has('/sitemap.xml'), 'the sitemap endpoint must invoke Functions');
});

test('static asset paths are excluded from the Functions quota', () => {
  // Not included => served as a free static asset, which is the point.
  const includes = routes.include;
  for (const staticPath of ['/assets/*', '/*.svg', '/*.png', '/*.ico', '/*.webmanifest']) {
    assert.ok(!includes.includes(staticPath), `${staticPath} must not be in include`);
  }
  // A catch-all would put every image, font and chunk on the quota.
  assert.ok(!includes.includes('/*'), 'a catch-all include would put every asset back on the quota');
});

/**
 * The legacy host has to be redirected out of code, because Bulk Redirects are
 * not guaranteed to be configured and a static asset never invokes Functions.
 *
 * `functions/_middleware.ts` answers any request on the retired `*.pages.dev`
 * host with a 301 to the custom domain - but only for paths `include` lets into
 * the Functions runtime. `/`, `/search/`, `/hashtags/`, `/more/` and
 * `/robots.txt` are prerendered static files, so with the old include list they
 * were served as 200s on the legacy host while `/profile/*` redirected
 * correctly. That is the duplicate copy Google indexes: verified on production,
 * `https://fansleak.pages.dev/` returned 200 with its own canonical.
 */
test('every prerendered route invokes the redirect, so the legacy host cannot serve a copy', () => {
  const includes = routes.include;
  for (const route of ['/', '/search/*', '/hashtags/*', '/more/*', '/robots.txt']) {
    assert.ok(
      includes.includes(route),
      `${route} must be in _routes.json include, or fansleak.pages.dev serves it as a 200 instead of redirecting`,
    );
  }
  // The files this redirects must not pull the whole asset tree onto the quota:
  // hashed build output, images and fonts stay static.
  assert.ok(!includes.some((rule) => rule.startsWith('/assets')), '/assets/* must stay off the quota');
});

test('_routes.json mirrors the real functions tree', () => {
  const functionsDir = path.join(ROOT, 'functions');
  const entries = fs.readdirSync(functionsDir, { withFileTypes: true });
  const topLevel = entries.filter((e) => e.isFile() || e.isDirectory()).map((e) => e.name);

  const expected = [];
  if (topLevel.includes('api')) expected.push('/api/*');
  if (topLevel.includes('profile')) expected.push('/profile/*');
  // `_lib/` holds shared modules (not routes), and `_middleware.*` runs inside
  // the Functions invocation for the routes `include` already lists.
  for (const file of topLevel.filter((n) => /\.(ts|js)$/i.test(n))) {
    if (file.startsWith('_middleware.')) continue;
    // functions/contact-catalogue.json.ts -> /contact-catalogue.json
    expected.push(`/${file.replace(/\.(ts|js)$/i, '')}`);
  }
  for (const route of expected) {
    assert.ok(routes.include.includes(route), `functions/${route} exists but is missing from _routes.json include`);
  }
});
