import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { CONTACT_HANDLE, CONTACT_URL, legalContent, renderInline } from '../scripts/lib/legal-content.mjs';

const ROOT = process.cwd();
const source = JSON.parse(fs.readFileSync(path.join(ROOT, 'services', 'legalContent.json'), 'utf8'));
const documents = source.documents;

/**
 * These pages exist for one practical reason: a creator or rights holder who
 * wants something removed has to be able to find out how, and land on a page
 * that tells them plainly that removal happens on request.
 *
 * That gives the tests their shape. They check the three things that were broken
 * or could break silently:
 *
 *   1. The routes existed in the prerender but not in the app (or the reverse) -
 *      which is exactly how /more/'s links came to land on the homepage.
 *   2. The removal contact drifted between documents, leaving one page pointing
 *      at a dead handle.
 *   3. The claim "we host nothing" was dropped, which is the sentence that
 *      actually matters legally.
 */

test('every legal document has a route, and the route renders that document', () => {
  const app = fs.readFileSync(path.join(ROOT, 'components', 'App.tsx'), 'utf8');

  for (const doc of documents) {
    // Both /help and /help/ must resolve: prerendered canonicals use the
    // trailing slash, in-app links use it, and a missing variant is a redirect
    // to the homepage that looks like a working site.
    assert.match(app, new RegExp(`path="${doc.path}"`), `${doc.path} is not routed in App.tsx`);
    assert.match(app, new RegExp(`path="${doc.path}/"`), `${doc.path}/ is not routed in App.tsx`);
  }
});

test('the More page links to the real routes instead of dead buttons', () => {
  const source = fs.readFileSync(path.join(ROOT, 'components', 'ExtraPages.tsx'), 'utf8');
  const helpLinks = source.match(/path: '\/help'/g) || [];
  assert.equal(helpLinks.length, 1, 'the More page should point Help & Support at /help');

  // The failure this guards: menu rows built as <button> with no handler, so a
  // visitor could see "Privacy Policy" and not be able to open it.
  assert.doesNotMatch(
    source,
    /<button\s+key=\{item\.label\}/,
    'the More menu rows must be links; a <button> with no onClick is unreachable'
  );
});

test('every document is prerendered to HTML the crawler can read', () => {
  for (const doc of documents) {
    const html = legalContent(doc, source, 'FA');

    // The shell check in check-seo.mjs looks for this, and a page without it is
    // counted as "only the SPA mount point" and fails the build.
    assert.match(html, /data-prerender="legal"/, `${doc.slug} is not marked as prerendered`);
    assert.match(html, new RegExp(`<h1>${doc.title.replace(/&/g, '&amp;')}</h1>`), `${doc.slug} has no <h1>`);

    // Google needs a real page, not a stub: enough text, and links to walk.
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    assert.ok(text.length > 1200, `${doc.slug} prerendered only ${text.length} characters of text`);
    assert.ok((html.match(/href="\//g) || []).length >= 3, `${doc.slug} has too few internal links`);
  }
});

test('the removal contact is identical everywhere, and it is the Telegram handle', () => {
  const rendered = documents.map(doc => legalContent(doc, source, 'FA')).join('\n');

  // Counted rather than sampled: one document quietly keeping an old handle is
  // the failure mode, and it only shows up when the counts differ.
  const mentions = (rendered.match(/dreamgirlteam/g) || []).length;
  assert.ok(mentions >= 6, `expected the removal contact in every document, found ${mentions} mentions`);

  for (const doc of documents) {
    const html = legalContent(doc, source, 'FA');
    assert.ok(html.includes(CONTACT_URL), `${doc.slug} does not link to ${CONTACT_URL}`);
    assert.ok(html.includes(CONTACT_HANDLE), `${doc.slug} does not name ${CONTACT_HANDLE}`);
  }

  // A handle this important must not be typed in six places by hand without a
  // check that they agree.
  const inSource = JSON.stringify(source).match(/@dreamgirlteam/g) || [];
  assert.ok(inSource.length >= 3, 'the JSON should carry the handle in every document');
  for (const doc of documents) {
    assert.ok(
      JSON.stringify(doc).includes('t.me/dreamgirlteam'),
      `${doc.slug} has removal text without the Telegram link`
    );
  }
});

test('each document says FA owns nothing and removes content on request', () => {
  const claims = {
    help: [/do not host/i, /will remove it/i],
    terms: [/do not host any image or video/i, /we will remove the link/i],
    privacy: [/claim no ownership/i, /will remove any of it on request/i],
  };

  for (const doc of documents) {
    const text = legalContent(doc, source, 'FA').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const pattern of claims[doc.slug]) {
      assert.match(text, pattern, `${doc.slug} no longer states ${pattern}`);
    }
  }
});

test('inline markup cannot inject HTML, and only https links become anchors', () => {
  const config = source;

  // Text from the JSON is escaped before any tag is introduced.
  assert.equal(renderInline('<script>alert(1)</script>', config), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(renderInline('5 < 6 & "7"', config), '5 &lt; 6 &amp; &quot;7&quot;');

  // A javascript: URL stays inert text rather than becoming a link.
  const jsUrl = renderInline('[click](javascript:alert(1))', config);
  assert.doesNotMatch(jsUrl, /<a /);
  assert.match(jsUrl, /\[click\]/);

  // http (not https) is not accepted either.
  assert.doesNotMatch(renderInline('[x](http://example.com)', config), /<a /);

  // The supported subset still works.
  assert.equal(renderInline('**bold**', config), '<strong>bold</strong>');
  assert.equal(renderInline('`code`', config), '<code>code</code>');
  assert.equal(
    renderInline('[Telegram](https://t.me/dreamgirlteam)', config),
    '<a href="https://t.me/dreamgirlteam" rel="noopener noreferrer">Telegram</a>'
  );
});

test('no unfilled placeholder or empty section reaches the page', () => {
  for (const doc of documents) {
    const html = legalContent(doc, source, 'FA');
    assert.doesNotMatch(html, /\{\{[A-Z_]+\}\}/, `${doc.slug} would publish an unfilled placeholder`);

    for (const section of doc.sections) {
      assert.ok(section.heading.trim().length > 0, `${doc.slug} has a section without a heading`);
      assert.ok(section.blocks.length > 0, `${doc.slug} section "${section.heading}" is empty`);
    }

    // The effective date is a real date, not a template.
    assert.match(source.effectiveDate, /^\d{1,2} [A-Z][a-z]+ \d{4}$/);
  }
});
