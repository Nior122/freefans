import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { sectionContent, sectionPlainText, fillCopy } from '../scripts/lib/section-content.mjs';

const ROOT = process.cwd();
const copy = JSON.parse(fs.readFileSync(path.join(ROOT, 'services', 'siteCopy.json'), 'utf8'));
const values = { COUNT: 128 };

/**
 * These tests exist because explanatory copy about a website is easy to write
 * and easy to make untrue. The prose claims specific things - galleries paged in
 * twenties, favourites kept in the browser, categories covering certain topics -
 * and every one of those claims is checked against the component that actually
 * implements it. A copy edit that outgrows the site now fails here instead of
 * shipping a description of a different product.
 */

const wordCount = (page) => sectionPlainText(page, values).split(/\s+/).filter(Boolean).length;

test('each hub page has enough prose to be worth indexing', () => {
  // Targets from the audit: 600-1000 on the homepage, 300-500 on each hub page.
  const targets = { home: [600, 1000], search: [300, 500], hashtags: [300, 500] };
  for (const [key, [min, max]] of Object.entries(targets)) {
    const words = wordCount(copy.pages[key]);
    assert.ok(words >= min, `${key} has ${words} words, needs at least ${min}`);
    assert.ok(words <= max, `${key} has ${words} words, above the ${max} target - trim it rather than padding`);
  }
});

test('the copy is rendered visibly by React, not hidden', () => {
  const sources = {
    home: fs.readFileSync(path.join(ROOT, 'components', 'HomePage.tsx'), 'utf8'),
    search: fs.readFileSync(path.join(ROOT, 'components', 'ExtraPages.tsx'), 'utf8'),
  };
  const all = Object.values(sources).join('\n');

  // Every page must actually mount the copy component.
  assert.match(sources.home, /<ContentSections page="home"/, 'the homepage does not render the copy');
  assert.match(all, /page="search"/, 'the search page does not render the copy');
  assert.match(all, /page="hashtags"/, 'the hashtags page does not render the copy');

  // The whole point is that this text is not hidden. A display:none, a
  // visibility:hidden or an off-screen offset on the copy would make it a
  // cloaking risk rather than an SEO fix.
  const component = fs.readFileSync(path.join(ROOT, 'components', 'ContentSections.tsx'), 'utf8');
  assert.doesNotMatch(component, /display\s*:\s*none/, 'the copy component hides itself with display:none');
  assert.doesNotMatch(component, /visibility\s*:\s*hidden/, 'the copy component hides itself with visibility:hidden');
  assert.doesNotMatch(component, /(?:left|top)\s*:\s*-\d{3,}/, 'the copy component is positioned off-screen');
  assert.doesNotMatch(component, /aria-hidden="true"/, 'the copy is marked aria-hidden');
});

test('the copy describes the site that actually ships', () => {
  const gallery = fs.readFileSync(path.join(ROOT, 'components', 'ProfilePage.tsx'), 'utf8');
  const home = fs.readFileSync(path.join(ROOT, 'components', 'HomePage.tsx'), 'utf8');
  const theme = fs.readFileSync(path.join(ROOT, 'components', 'ThemeToggle.tsx'), 'utf8');

  // "organised into pages of twenty items" - check the real page size.
  const pageSize = gallery.match(/ITEMS_PER_PAGE\s*=\s*(\d+)/);
  assert.ok(pageSize, 'could not find the gallery page size; the copy claims twenty per page');
  assert.equal(pageSize[1], '20', `the copy says twenty per page but the gallery uses ${pageSize[1]}`);

  // "ninety-seven posts reads as page one of five" - 97 / 20 rounds up to 5.
  assert.equal(Math.ceil(97 / Number(pageSize[1])), 5, 'the worked example in the copy is wrong');

  // "Favourites are remembered in your browser only ... not sent to a server".
  assert.match(theme, /localStorage/, 'the copy mentions browser storage; check what is actually stored');
  const mockData = fs.readFileSync(path.join(ROOT, 'services', 'mockData.tsx'), 'utf8');
  assert.doesNotMatch(
    mockData,
    /favorites[\s\S]{0,200}fetch\(/,
    'favourites now appear to reach a server - the privacy claim in the copy would be wrong',
  );

  // "the homepage lists the most recently updated profiles first".
  assert.match(home, /Latest Cached Updated Artists|latest|Latest/, 'the homepage no longer orders by recency');

  // The copy must not invent a promise the project has never made.
  for (const page of Object.values(copy.pages)) {
    const text = sectionPlainText(page, values).toLowerCase();
    assert.doesNotMatch(text, /guarantee|100% free forever|no ads ever|instant access to full/,
      'the copy contains a promise the project cannot keep');
  }
});

test('the profile count comes from data, not from a hardcoded number', () => {
  // {{COUNT}} must appear where a number would otherwise be typed by hand, and
  // must be filled from the build's own profile count.
  const asJson = JSON.stringify(copy);
  assert.ok(asJson.includes('{{COUNT}}'), 'the copy no longer uses {{COUNT}}');

  const filled = sectionContent(copy.pages.home, { COUNT: 128 }, 'FA');
  assert.doesNotMatch(filled, /\{\{[A-Z_]+\}\}/, 'an unfilled placeholder reached the rendered page');

  // A different count produces different text, which proves it is a substitution
  // and not a coincidence.
  const other = sectionContent(copy.pages.home, { COUNT: 999 }, 'FA');
  assert.notEqual(filled, other);
  assert.match(other, /999/);
});

test('fillCopy leaves unknown placeholders visible rather than printing "undefined"', () => {
  assert.equal(fillCopy('{{COUNT}} profiles', { COUNT: 5 }), '5 profiles');
  assert.equal(fillCopy('{{MISSING}}', {}), '{{MISSING}}');
});

test('the prerendered prose is real HTML with headings and links, not one blob', () => {
  for (const [key, page] of Object.entries(copy.pages)) {
    const html = sectionContent(page, values, 'FA');
    assert.match(html, /<div class="prose" data-site-copy="1">/, `${key} prose block is not marked`);
    /**
     * An `<h2>`, not an `<h1>`.
     *
     * This block is appended to a page that already has its own `<h1>` - the
     * directory heading on the homepage, "Search creator profiles", "Help &
     * Support" - so an `<h1>` here gave those pages two, and the prerendered
     * outline disagreed with the one React renders (components/ContentSections.tsx
     * has always used `<h2>` for this). A page cannot have two headings at the
     * top level.
     */
    assert.match(html, /<h2>/, `${key} prose has no heading`);
    assert.doesNotMatch(html, /<h1>/, `${key} prose starts a second <h1> on a page that already has one`);

    // More than one <h2> means the text is broken into readable sections, which
    // is what makes it usable as snippet material.
    assert.ok((html.match(/<h2/g) || []).length >= 2, `${key} prose is one undivided block`);
    assert.ok((html.match(/<p>/g) || []).length >= 4, `${key} prose has too few paragraphs`);

    // And it cannot smuggle a script or a javascript: link in.
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /href="javascript:/i);
  }
});

test('the removal contact still reaches the homepage copy', () => {
  // The homepage prose is the most-read page on the site, so the removal route
  // has to be visible there too, not only on the legal pages.
  const html = sectionContent(copy.pages.home, values, 'FA');
  assert.match(html, /t\.me\/Amateurbae/, 'the homepage prose lost its removal link');
  assert.match(html, /owns no image or video/i, 'the homepage no longer states that FA owns no media');
  assert.match(html, /removed/i, 'the homepage no longer says content is removed on request');
});

test('no heading is repeated, and no page shows its own heading twice', () => {
  // The first version did: the page heading and the first section heading were
  // the same words, so /search/ read "How search on FA works" then immediately
  // "How search on FA works" again.
  for (const [key, page] of Object.entries(copy.pages)) {
    const headings = [page.heading, ...page.sections.map((section) => section.heading)];
    const seen = new Set();
    for (const heading of headings) {
      const normalised = heading.trim().toLowerCase();
      assert.ok(!seen.has(normalised), `${key} repeats the heading "${heading}"`);
      seen.add(normalised);
    }
  }
});

test('section headings are topically different, not near-duplicates', () => {
  // Two headings that share all but one word read as a mistake even when they
  // are not identical.
  const words = (heading) =>
    new Set(heading.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean));

  for (const [key, page] of Object.entries(copy.pages)) {
    const sections = page.sections.map((section) => section.heading);
    for (let i = 0; i < sections.length; i += 1) {
      for (let j = i + 1; j < sections.length; j += 1) {
        const a = words(sections[i]);
        const b = words(sections[j]);
        const shared = [...a].filter((word) => b.has(word)).length;
        const smaller = Math.min(a.size, b.size);
        assert.ok(
          shared / smaller < 0.6,
          `${key}: "${sections[i]}" and "${sections[j]}" are near-duplicate headings`,
        );
      }
    }
  }
});
