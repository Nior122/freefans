/**
 * robots.txt must let Googlebot fetch the endpoints the page needs to render.
 *
 * This exists because of a measured failure, not a hypothetical one. Search
 * Console's URL Inspection showed a prerendered profile page as "1/32 couldn't be
 * loaded", and the resource it named was:
 *
 *   XHR - https://fans.amateurbae.com/api/public/content   Googlebot blocked by robots.txt
 *
 * `robots.txt` said `Disallow: /api/`, and the app calls `/api/public/content` on
 * every page load (services/mockData.tsx) to merge CMS profiles and live adverts.
 * Googlebot renders pages, so a blocked subresource means the page is rendered
 * without the data it asks for - the usual verdict for that is "Crawled -
 * currently not indexed", which is what the site was seeing.
 *
 * The endpoint itself is public: no session, no auth, and the handler answers it
 * with 200 for anonymous callers. Blocking it bought nothing and cost rendering.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const robots = fs.readFileSync(path.join(ROOT, 'public', 'robots.txt'), 'utf8');
const groups = robots.split(/^\s*$/m).filter((group) => /User-agent:/i.test(group));

test('every agent group allows the public API the app fetches on page load', () => {
  assert.ok(groups.length >= 3, 'expected groups for *, Googlebot and Bingbot');
  for (const group of groups) {
    const agent = (group.match(/User-agent:\s*(.+)/i) || [])[1]?.trim() || 'unknown';
    // A crawler that matches a specific group ignores `User-agent: *` entirely,
    // so the Allow has to be repeated in each one that is named.
    assert.match(
      group,
      /^\s*Allow:\s*\/api\/public\/\s*$/m,
      `the ${agent} group does not allow /api/public/, so Googlebot cannot fetch the page data`,
    );
  }
});

test('the public API allow does not widen into the authenticated API', () => {
  for (const group of groups) {
    const agent = (group.match(/User-agent:\s*(.+)/i) || [])[1]?.trim() || 'unknown';
    // /api/admin/* and /api/health sit behind this. Opening /api/ wholesale to fix
    // the fetch error would expose the admin surface to crawlers instead.
    assert.match(
      group,
      /^\s*Disallow:\s*\/api\/\s*$/m,
      `the ${agent} group opened /api/ wider than /api/public/`,
    );
  }
});

test('the private app routes the site hides from search stay disallowed', () => {
  for (const route of ['/admin', '/auth', '/favorites']) {
    for (const group of groups) {
      assert.match(
        group,
        new RegExp(`^\\s*Disallow:\\s*${route}\\s*$`, 'm'),
        `${route} is missing from a robots.txt agent group`,
      );
    }
  }
});

test('the sitemap is still declared', () => {
  assert.match(robots, /^Sitemap:\s*https:\/\/fans\.amateurbae\.com\/sitemap\.xml\s*$/m);
});
