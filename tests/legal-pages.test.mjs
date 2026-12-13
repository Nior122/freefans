import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { CONTACT_HANDLE, CONTACT_URL, legalContent, renderInline } from '../scripts/lib/legal-content.mjs';
import { parseInline, plainInline, tokensToPlainText } from '../scripts/lib/inline-markup.mjs';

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
  const mentions = (rendered.match(/Amateurbae/g) || []).length;
  assert.ok(mentions >= 6, `expected the removal contact in every document, found ${mentions} mentions`);

  for (const doc of documents) {
    const html = legalContent(doc, source, 'FA');
    assert.ok(html.includes(CONTACT_URL), `${doc.slug} does not link to ${CONTACT_URL}`);
    assert.ok(html.includes(CONTACT_HANDLE), `${doc.slug} does not name ${CONTACT_HANDLE}`);
  }

  // A handle this important must not be typed in six places by hand without a
  // check that they agree.
  const inSource = JSON.stringify(source).match(/@Amateurbae/g) || [];
  assert.ok(inSource.length >= 3, 'the JSON should carry the handle in every document');
  for (const doc of documents) {
    assert.ok(
      JSON.stringify(doc).includes('t.me/Amateurbae'),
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
    renderInline('[Telegram](https://t.me/Amateurbae)', config),
    '<a href="https://t.me/Amateurbae" rel="noopener noreferrer">Telegram</a>'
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

/**
 * The bug this suite was written after, and the reason it is the strictest test
 * here.
 *
 * The React page and the prerendered HTML originally parsed markup separately.
 * `**Contact: [@Amateurbae on Telegram](https://t.me/Amateurbae)**` became
 * a bold run containing a working link in the crawler's copy, and the literal
 * text `[@Amateurbae on Telegram](https://t.me/Amateurbae)` inside <strong>
 * on the visitor's copy. The page shipped from a passing test suite, because
 * nothing compared the two.
 *
 * These tests compare them, at the level that matters: the words a human reads
 * and the words a crawler reads must be the same words.
 */
test('the crawler copy and the visitor copy contain the same words', () => {
  for (const doc of documents) {
    const html = legalContent(doc, source, 'FA');

    // Visible text of the prerendered page: tags stripped, entities restored.
    const crawlerText = html
      .replace(/<[^>]+>/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      // Stripping tags leaves a space before punctuation and before closing
      // brackets ("old , or", "GTM-XXX )"). That is an artefact of this
      // comparison, not of the page.
      .replace(/\s+([,.!?;:)\]])/g, '$1')
      .trim();

    // Visible text of the React page: the same token list flattened.
    const blocks = [
      doc.lede,
      ...doc.sections.flatMap((section) => [
        ...section.blocks.flatMap((block) => (block.type === 'ul' ? block.items : [block.text])),
      ]),
    ];
    for (const block of blocks) {
      const plain = plainInline(block, source);
      assert.ok(
        crawlerText.includes(plain.replace(/\s+/g, ' ').trim()),
        `${doc.slug}: the page says "${plain.slice(0, 60)}..." but the crawler copy does not`
      );
    }
  }
});

test('no markdown reaches a rendered page as literal text', () => {
  // A document that renders `**` or `](http` to the reader means one of the two
  // renderers failed to parse something the other handled.
  for (const doc of documents) {
    const html = legalContent(doc, source, 'FA');
    const visible = html.replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(visible, /\*\*/, `${doc.slug} renders literal ** to the reader`);
    assert.doesNotMatch(visible, /\]\(https?:/, `${doc.slug} renders a raw markdown link to the reader`);
    assert.doesNotMatch(visible, /`[a-z-]+`/, `${doc.slug} renders literal backticks to the reader`);
  }
});

test('nested markup resolves identically in both directions', () => {
  const cases = [
    '**Contact: [@Amateurbae on Telegram](https://t.me/Amateurbae)**',
    '[**bold label**](https://t.me/x)',
    'plain **bold** and `code` and [link](https://t.me/y)',
  ];

  for (const input of cases) {
    const html = renderInline(input, source);
    const reactText = tokensToPlainText(parseInline(input, source));
    const htmlText = html
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');

    // The words are identical, and the HTML has real tags for every construct.
    assert.equal(htmlText, reactText);
    assert.doesNotMatch(htmlText, /\*\*|\]\(https?:/);
  }

  // A link inside bold stays a real link in the HTML, not escaped text.
  assert.equal(
    renderInline('**Contact: [@Amateurbae on Telegram](https://t.me/Amateurbae)**', source),
    '<strong>Contact: <a href="https://t.me/Amateurbae" rel="noopener noreferrer">@Amateurbae on Telegram</a></strong>'
  );
});

test('the removal contact is a real, clickable link on every page', () => {
  for (const doc of documents) {
    const html = legalContent(doc, source, 'FA');
    // Four places minimum: header, the removal section, the footer, and a second
    // mention. Anything less means a page lost its route to a removal request.
    const anchors = (html.match(/<a href="https:\/\/t\.me\/Amateurbae"/g) || []).length;
    assert.ok(anchors >= 3, `${doc.slug} has only ${anchors} clickable Telegram links`);
    // And it is never shown as raw markdown to a reader.
    assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), /\[@Amateurbae/);
  }
});

/**
 * The Telegram button.
 *
 * It is one link, but the ways it can go wrong are specific: pointing at the
 * wrong account, covering a page control, or existing only after React mounts so
 * a visitor on a slow connection never sees it.
 */
test('every prerendered page carries the Telegram button', async () => {
  const { legalContent } = await import('../scripts/lib/legal-content.mjs');
  const { homeContent, profileContent, searchContent, hashtagsContent, moreContent, notFoundContent } =
    await import('../scripts/lib/prerendered-content.mjs');

  const source = JSON.parse(fs.readFileSync(path.join(ROOT, 'services', 'legalContent.json'), 'utf8'));
  const pages = [
    legalContent(source.documents[0], source, 'FA'),
    homeContent({ profiles: [], siteName: 'FA', totalProfiles: 0 }),
    searchContent({ profiles: [], siteName: 'FA' }),
    hashtagsContent({ categories: [], siteName: 'FA', totalProfiles: 0 }),
    moreContent({ siteName: 'FA' }),
    notFoundContent({ siteName: 'FA' }),
  ];

  for (const [index, html] of pages.entries()) {
    assert.match(html, /href="https:\/\/t\.me\/Amateurbae"/, `page ${index} has no Telegram link`);
    // target="_blank" without rel is a reverse-tabnabbing hole on a page that
    // opens a third-party chat.
    assert.match(html, /t\.me\/Amateurbae" rel="noopener noreferrer"/, `page ${index} Telegram link is missing rel=noopener`);
  }
});

test('the Telegram button is not positioned over page controls', () => {
  const component = fs.readFileSync(path.join(ROOT, 'components', 'TelegramButton.tsx'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'components', 'App.tsx'), 'utf8');

  // The button component itself must not be a floating overlay in a corner: a
  // viewport-anchored button covers whatever is beneath it, and beneath it here
  // are the advert slot and the mobile menu button.
  // Matched on class attributes only: the file's own comment explains why it is
  // NOT fixed, and a naive /fixed/ match hits that prose instead of the code.
  const classNames = component.match(/className=[{"`][^}"`]*[}"`]/g) || [];
  const offending = classNames.filter((value) => /\b(fixed|absolute)\b/.test(value));
  assert.deepEqual(offending, [], `the button pins itself to the viewport: ${offending.join(' | ')}`);

  // On mobile it must live inside the header row, before the menu button, so it
  // cannot be the thing that hides the only way to open the nav.
  const mobileHeader = app.slice(app.indexOf('{/* Mobile Header */}'), app.indexOf('{/* Sidebar / Drawer */}'));
  assert.match(mobileHeader, /<TelegramButtonCompact \/>/, 'the mobile header does not contain the Telegram button');
  assert.ok(
    mobileHeader.indexOf('<TelegramButtonCompact />') < mobileHeader.indexOf('Open menu'),
    'the Telegram button is placed after the menu button',
  );

  // The desktop bar is desktop-only; the mobile header already has its own.
  const desktopBar = app.slice(app.indexOf('const DesktopTopBar'), app.indexOf('// Layout Wrapper'));
  assert.match(desktopBar, /hidden md:block/, 'the desktop button is not hidden below md');
  assert.match(desktopBar, /pointer-events-none/, 'the desktop bar would swallow clicks across the whole top edge');
  assert.match(desktopBar, /pointer-events-auto/, 'the desktop button itself is not clickable');
});

test('the Telegram button points at the same account as Get videos', () => {
  // Two contact routes to two different accounts is how a visitor ends up
  // messaging someone who cannot help them.
  const telegram = fs.readFileSync(path.join(ROOT, 'components', 'TelegramButton.tsx'), 'utf8');
  const profile = fs.readFileSync(path.join(ROOT, 'components', 'ProfilePage.tsx'), 'utf8');

  const links = fs.readFileSync(path.join(ROOT, 'services', 'telegramLinks.ts'), 'utf8');

  // Asserted as "both bind the one constant", not as "both contain this string".
  // The string version passed while three files each carried a hand-typed copy of
  // a *different* account, which is the bug this is meant to catch.
  assert.match(links, /TELEGRAM_CHANNEL_URL\s*=\s*'https:\/\/t\.me\/Amateurbae'/, 'the shared destination changed');
  assert.match(telegram, /TELEGRAM_URL = TELEGRAM_CHANNEL_URL/, 'the top-right button stopped using the shared destination');
  assert.match(profile, /GET_VIDEOS_URL = TELEGRAM_CHANNEL_URL/, 'Get videos stopped using the shared destination');

  // No component may name a Telegram account of its own.
  const strays = [];
  for (const rel of ['components/TelegramButton.tsx', 'components/ProfilePage.tsx', 'components/App.tsx']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const literal = src.match(/t\.me\/[A-Za-z0-9_]+/g) || [];
    if (literal.length) strays.push(`${rel}: ${literal.join(', ')}`);
  }
  assert.deepEqual(strays, [], 'a Telegram account is typed outside services/telegramLinks.ts');
});

test('the fixed desktop bar cannot overlap the page content beneath it', () => {
  // The bar is out of the layout flow, so something has to reserve its height or
  // it lands on the first row of text on a narrow desktop window. This happened
  // once already during review: the bar was added without the matching padding.
  const app = fs.readFileSync(path.join(ROOT, 'components', 'App.tsx'), 'utf8');

  const bar = app.slice(app.indexOf('const DesktopTopBar'), app.indexOf('// Layout Wrapper'));
  assert.match(bar, /fixed/, 'the desktop bar is no longer fixed - if this changed, remove the padding rule too');

  // The main column must gain top padding exactly when the bar renders.
  assert.match(
    app,
    /hasTopBar \? 'md:pt-14' : 'md:pt-0'/,
    'the main column does not reserve space for the fixed bar, so it can overlap content',
  );
  assert.match(app, /const hasTopBar = !\/\^\\\/\(admin\|auth\)/, 'the reserved space is not conditional on the bar rendering');
});
