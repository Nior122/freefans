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
  // functions/sitemap.xml.ts exists, but /sitemap.xml is now served as a static
  // asset on purpose: the Functions runtime answers with a 404 the moment the D1
  // binding is absent, and the asset path is covered by _middleware, which fixes
  // the stale-host problem without spending Functions quota on every crawl.
  assert.ok(!has('/sitemap.xml'), '/sitemap.xml must stay a static asset, not a Function route');
});

test('static asset paths are excluded from the Functions quota', () => {
  // Not included => served as a free static asset, which is the point.
  const includes = routes.include;
  for (const staticPath of ['/assets/*', '/*.svg', '/*.png', '/*.ico', '/*.webmanifest']) {
    assert.ok(!includes.includes(staticPath), `${staticPath} must not be in include`);
  }
  // The index/home shell is prerendered HTML; only /api and the dynamic routes
  // are included, so everything else is static.
  assert.ok(!includes.includes('/*'), 'a catch-all include would put every asset back on the quota');
});

test('_routes.json mirrors the real functions tree', () => {
  const functionsDir = path.join(ROOT, 'functions');
  const entries = fs.readdirSync(functionsDir, { withFileTypes: true });
  const topLevel = entries.filter((e) => e.isFile() || e.isDirectory()).map((e) => e.name);

  const expected = [];
  if (topLevel.includes('api')) expected.push('/api/*');
  if (topLevel.includes('profile')) expected.push('/profile/*');
  for (const file of topLevel.filter((n) => /\.(ts|js)$/i.test(n))) {
    // _middleware is not a route: it runs inside the Functions invocation for
    // whatever `include` already routes there, so it has no entry of its own.
    if (file.startsWith('_middleware.')) continue;
    // sitemap.xml is served as a static asset (see the test above); the Function
    // that used to own it is superseded by _middleware plus the built file.
    if (file === 'sitemap.xml.ts') continue;
    // functions/contact-catalogue.json.ts -> /contact-catalogue.json
    expected.push(`/${file.replace(/\.(ts|js)$/i, '')}`);
  }
  for (const route of expected) {
    assert.ok(routes.include.includes(route), `functions/${route} exists but is missing from _routes.json include`);
  }
});
