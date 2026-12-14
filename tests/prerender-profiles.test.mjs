/**
 * Crawlable text for a profile page has to describe *that* profile.
 *
 * Two ways this broke, both silent:
 *
 *   1. `check-seo.mjs` only asked for *an* <h1>, *some* internal links and *some*
 *      text. The shared directory copy satisfies all three, so a profile page
 *      serving the home page passed the guard.
 *   2. Prerendering was not idempotent. Every page is written from
 *      `dist/index.html`, and `dist/index.html` is one of the pages written - so
 *      a second run used the home page as the template and copied its content
 *      into all 128 profile URLs. Re-running the build (which happens on every
 *      deploy, and twice whenever a build is retried) silently replaced every
 *      profile page with the same page.
 *
 * Google ranks pages, not templates: 128 URLs with identical bodies read as one
 * page, which is the opposite of what a directory needs. These tests assert what
 * a search engine actually needs - each profile URL names its own creator - and
 * that running the prerender twice cannot undo it.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { profileContent, homeContent } from '../scripts/lib/prerendered-content.mjs';
import { readProfiles } from '../scripts/lib/site.mjs';

const profile = {
  id: 'hannahowo',
  name: 'Hannah Owo',
  handle: '@hannahowo',
  bio: 'Kawaii creator posting daily.',
  category: 'Premium',
  avatarUrl: '/media/hannahowo.png',
  tags: ['kawaii'],
};

const render = (overrides = {}) =>
  profileContent({
    profile,
    siteName: 'FA',
    subscribeUrl: 'https://t.me/Amateurbae',
    subscribeIsCreator: false,
    related: [],
    totalImages: 12,
    ...overrides,
  });

test('a profile page leads with that creator, not the shared site heading', () => {
  const html = render();
  const h1 = html.match(/<h1>([^<]*)<\/h1>/);
  assert.ok(h1, 'profile content must contain an <h1>');
  assert.equal(h1[1], 'Hannah Owo');
  assert.ok(!/Creator profiles, galleries/.test(html), 'the directory heading must not replace the profile heading');
  assert.ok(html.includes('@hannahowo'), 'the handle must be shown');
  assert.ok(html.includes('Kawaii creator posting daily.'), 'the bio must be shown');
  assert.ok(html.includes('/media/hannahowo.png'), 'the avatar must be shown');
});

test('a profile page is distinguishable from another profile page', () => {
  const other = render({
    profile: { ...profile, id: 'ruri', name: '', handle: '@ruri_diamond', bio: '' },
  });
  const first = render();
  assert.notEqual(first, other);
  // A creator whose name does not survive cleaning still gets a readable heading.
  assert.match(other, /<h1>ruri_diamond<\/h1>/);
});

test('the subscribe link tells the visitor where it actually goes', () => {
  assert.match(render({ subscribeIsCreator: true }), /Open Hannah Owo's creator page/);
  // Unresolved creators point at the contact channel, and the copy must say so.
  assert.match(render({ subscribeIsCreator: false }), /Ask us for Hannah Owo's official page/);
});

test('every profile in the repository renders its own heading', () => {
  const profiles = readProfiles().filter((p) => p.isVisible);
  assert.ok(profiles.length > 100, 'expected the real profile list');

  const seen = new Map();
  for (const item of profiles) {
    const html = profileContent({
      profile: item,
      siteName: 'FA',
      subscribeUrl: 'https://t.me/Amateurbae',
      subscribeIsCreator: false,
      related: [],
      totalImages: 1,
    });
    const h1 = html.match(/<h1>([^<]*)<\/h1>/);
    assert.ok(h1 && h1[1].length >= 3, `no usable <h1> for ${item.id}`);
    assert.ok(!/Creator profiles, galleries/.test(h1[1]), `${item.id} got the directory heading`);
    seen.set(item.id, h1[1]);
  }

  // Two creators may share a display name; they must not all be identical.
  assert.ok(new Set(seen.values()).size > profiles.length * 0.9, 'headings are not per-profile');
});

test('home content is not what a profile page serves', () => {
  const home = homeContent({ profiles: readProfiles().slice(0, 5), siteName: 'FA', totalProfiles: 5 });
  assert.notEqual(render(), home);
});

/**
 * Prerendering has to be idempotent.
 *
 * Every page is written from `dist/index.html`, and one of the pages written is
 * `dist/index.html` itself. Running `scripts/prerender.mjs` a second time in the
 * same tree therefore used the *home page* as the template and copied its
 * content into all 128 profile URLs - the exact symptom this file exists to
 * catch. The script now stashes the untouched shell (`.prerender-shell.html`, in
the repo root so it is never published).
 *
 * This only runs when a build already exists, because it is a build artifact.
 */
test('prerendering twice keeps each page its own', async () => {
  const dist = path.join(process.cwd(), 'dist');
  const shell = path.join(process.cwd(), '.prerender-shell.html');
  const profileFile = path.join(dist, 'profile', 'hannahowo', 'index.html');
  if (!fs.existsSync(dist) || !fs.existsSync(profileFile)) return; // fresh checkout

  const { execFileSync } = await import('node:child_process');
  const heading = () => {
    const html = fs.readFileSync(profileFile, 'utf8');
    const match = html.match(/<h1>([^<]*)<\/h1>/);
    return match ? match[1] : '';
  };

  const first = heading();
  execFileSync(process.execPath, [path.join(process.cwd(), 'scripts', 'prerender.mjs')], {
    cwd: process.cwd(),
    env: { ...process.env, SITE_URL: 'https://fans.amateurbae.com' },
    stdio: 'ignore',
  });
  assert.equal(heading(), first, 'a second prerender run changed the profile heading');

  assert.ok(fs.existsSync(shell), 'the pristine SPA shell was not stashed');
  assert.ok(
    !fs.existsSync(path.join(dist, '.spa-shell.html')),
    'the stashed shell was written into dist/, where it would be published',
  );
  assert.match(
    fs.readFileSync(shell, 'utf8'),
    /<div id="root"><\/div>/,
    'the stashed shell is not the empty SPA mount point',
  );
});

test('the built profile page names its creator, not the directory', () => {
  const file = path.join(process.cwd(), 'dist', 'profile', 'hannahowo', 'index.html');
  if (!fs.existsSync(file)) return; // a fresh checkout has no dist/; CI builds first
  const html = fs.readFileSync(file, 'utf8');
  assert.match(html, /<h1>/, 'dist profile page has no heading');
  assert.ok(
    !/Creator profiles, galleries/.test(html),
    'dist profile page serves the directory heading instead of the creator',
  );
});

/**
 * The flash on every refresh.
 *
 * The prerendered markup is what a visitor sees until React mounts. The shell
 * used to ship light utilities (`bg-gray-50 text-slate-900`) while every real
 * page is near-black, so first paint was a white page of plain text that
 * flickered into the app - reproduced on a phone against the live site.
 *
 * These assert the three things that make first paint match the app: the body is
 * dark, the colour is inlined so it does not wait on a stylesheet, and the static
 * copy fades rather than hard-swapping when React replaces it.
 */
test('the built shell is themed for both modes before React mounts', () => {
  const file = path.join(process.cwd(), 'dist', 'index.html');
  if (!fs.existsSync(file)) return; // a fresh checkout has no dist/; CI builds first
  const html = fs.readFileSync(file, 'utf8');

  const bodyClass = (html.match(/<body[^>]*class="([^"]*)"/) || [])[1] || '';
  assert.match(bodyClass, /\bbg-white\b/, `body needs a light background, got class="${bodyClass}"`);
  assert.match(bodyClass, /\bdark:bg-black\b/, `body needs a dark variant, got class="${bodyClass}"`);

  // Inline, so the colour does not depend on the stylesheet being fetched first.
  assert.match(html, /<style>[^<]*html\{[^<]*background:#000/, 'no inline background');

  // The prerendered copy must NOT be inside #root: React replaces that element
  // wholesale on mount, so the copy would vanish before it could be read.
  assert.doesNotMatch(
    html,
    /<div id="root">\s*<div class="prerender-content"/,
    'the prerendered copy is inside #root, where React replaces it',
  );

  /**
   * The copy must be visible content - this is the fix, and it inverts the
   * assertions that used to live here.
   *
   * It used to be asserted INTO `<noscript>`, behind an inline
   * `display: none !important`, with `aria-hidden="true"`. All three kept a
   * plain-text flash off the screen, and all three meant Google's renderer saw an
   * empty `#root` and no visible body text on 136 pages. The flash is now handled
   * by styling the copy inline, so the copy itself has to stay visible.
   */
  assert.doesNotMatch(html, /<noscript>/, 'the copy is inside <noscript>, which a renderer does not display');
  assert.doesNotMatch(
    html,
    /<div class="prerender-content"[^>]*aria-hidden/,
    'the copy is marked aria-hidden, which tells a renderer the only body text is decorative',
  );
  const headPart = html.slice(0, html.indexOf('</head>'));
  assert.doesNotMatch(
    headPart,
    /\[data-prerender\][^<]*\{[^}]*display:\s*none/,
    'the copy is hidden with display:none again - that is the indexing bug returning',
  );
  // Its styles ship inside the copy, so no external stylesheet can arrive late
  // and leave it unstyled on first paint.
  assert.match(html, /\.prerender-content\{display:block/, 'the copy has no inline styles of its own');
  assert.match(
    html,
    /<div class="prerender-content"[^>]*data-prerender/,
    'the copy lost its data-prerender marker',
  );

  // It must come AFTER #root, not before. Provider ad tags look up document.body
  // and append to it when they execute; markup ahead of them made body null and
  // silently killed the tag (the social bar never appeared).
  assert.ok(
    html.indexOf('prerender-content') > html.indexOf('<div id="root">'),
    'the prerendered copy must follow the mount point, or it breaks document.body for ad tags',
  );
});

/**
 * The un-styled flash.
 *
 * Tailwind used to arrive from cdn.tailwindcss.com, which downloads, parses and
 * *generates* the stylesheet in the browser. Until it finished no utility class
 * existed - so every reload showed plain markup on a coloured body. The
 * stylesheet has to be compiled at build time and served from the same origin.
 */
test('Tailwind is compiled at build time, not generated in the browser', () => {
  const file = path.join(process.cwd(), 'dist', 'index.html');
  if (!fs.existsSync(file)) return;
  const html = fs.readFileSync(file, 'utf8');

  assert.ok(!/cdn\.tailwindcss\.com/.test(html), 'the Tailwind CDN is back in the shell');

  const cssHref = (html.match(/href="(\/assets\/[\w.-]+\.css)"/) || [])[1];
  assert.ok(cssHref, 'the shell links no built stylesheet');

  const css = fs.readFileSync(path.join(process.cwd(), 'dist', cssHref.replace(/^\//, '')), 'utf8');
  // A compiled build carries real utilities; the old 5 KB file carried none.
  assert.ok(css.length > 20000, `built CSS is only ${css.length} bytes - utilities are missing`);
  for (const utility of ['rounded-xl', 'text-2xl', 'grid', 'flex']) {
    assert.ok(css.includes(`.${utility}`), `built CSS is missing .${utility}`);
  }
  assert.match(css, /\.dark/, 'no dark-mode variants compiled');
});

/**
 * The theme has to be decided before the page is drawn.
 *
 * Applying it from React means the page is painted once and then corrected,
 * which is a flash - and it also ignores the saved preference on first paint.
 */
test('the theme is applied by an inline script in head', () => {
  const file = path.join(process.cwd(), 'dist', 'index.html');
  if (!fs.existsSync(file)) return;
  const html = fs.readFileSync(file, 'utf8');
  const head = html.slice(0, html.search(/<\/head>/i));

  assert.match(head, /localStorage\.getItem\('fa-theme'\)/, 'the saved preference is not read');
  assert.match(head, /classList\.(?:add|remove|toggle)\(\s*['"]dark['"]/, 'the dark class is never set');
  assert.match(head, /prefers-color-scheme/, 'the OS preference is not used as a fallback');
  // The bootstrap must not sit behind a network request.
  assert.match(head, /<script>[\s\S]{0,2000}?localStorage/, 'the bootstrap is not inline');
});

test('the home page does not show a pagination counter', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'components', 'HomePage.tsx'), 'utf8');
  assert.ok(
    !/Showing \{/.test(source),
    'the "Showing 1 - 20 of 132" line is back in components/HomePage.tsx',
  );
});

test('the prerendered body carries no light-theme utilities', async () => {
  const { homeContent, profileContent } = await import('../scripts/lib/prerendered-content.mjs');
  const profile = readProfiles().find((p) => p.isVisible);
  const markup = [
    homeContent({ profiles: [profile], siteName: 'FA', totalProfiles: 1 }),
    profileContent({
      profile,
      siteName: 'FA',
      subscribeUrl: 'https://t.me/Amateurbae',
      subscribeIsCreator: false,
      related: [],
      totalImages: 1,
    }),
  ].join('\n');
  // If the pre-React markup uses white-card utilities it renders as light text on
  // a black page, which is the same visual bug in a different costume.
  assert.ok(!/text-slate-900|bg-gray-50|bg-white\b/.test(markup), 'prerendered markup uses light utilities');
});

/**
 * An "active" advert with nothing to inject must not create a slot.
 *
 * Provider renderers fill the first matching slot element they find, so a
 * placeholder record left in an earlier placement swallows the render that
 * belonged to a real advert further down the page - which is exactly the "it
 * shows at the top but not at the bottom" symptom. Strings are read from the
 * source because AdvertSlot needs a React render to exercise.
 */
test('AdvertSlot skips network adverts that inject nothing', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'components', 'AdvertSlot.tsx'),
    'utf8',
  );
  assert.match(
    source,
    /advert\.kind === 'managed' \|\| Boolean\(advert\.scriptUrl\) \|\| Boolean\(\(advert\.code \|\| ''\)\.trim\(\)\)/,
    'AdvertSlot must drop records with no script URL and no code, or they create empty slots that swallow real adverts',
  );
  // Injected provider scripts must not be async: they measure the slot on run.
  assert.match(source, /script\.async = false/, 'injected advert scripts must not be async');
});

/**
 * What a renderer that does not execute React sees.
 *
 * This is the test for the indexing bug, written from the outside in: take the
 * emitted HTML, throw away scripts and styles the way a text extractor would, and
 * require real content. Before the fix every page failed this - the only body
 * text was inside <noscript>, hidden by an inline `display: none !important` and
 * marked aria-hidden, so the extractor produced nothing and Google had to rebuild
 * the page from React.
 */
test('a page has visible text without running the app bundle', () => {
  const dist = path.join(process.cwd(), 'dist');
  if (!fs.existsSync(dist)) return;

  const visibleText = (html) => {
    const body = html.split(/<body/i)[1] || '';
    return body
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z#0-9]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const pages = ['index.html', 'search/index.html', 'hashtags/index.html', 'help/index.html', 'profile/anaimiya/index.html'];
  for (const relative of pages) {
    const file = path.join(dist, relative);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');

    // Everything below is about the copy being *visible*, so all three of the old
    // hiding mechanisms have to be gone.
    assert.ok(!/<noscript/i.test(html), `${relative} still wraps the copy in <noscript>`);
    assert.doesNotMatch(html, /\[data-prerender\][^<]*\{[^}]*display:\s*none/, `${relative} still hides the copy with CSS`);
    assert.doesNotMatch(html, /class="prerender-content"[^>]*aria-hidden/, `${relative} marks the copy aria-hidden`);

    const text = visibleText(html);
    assert.ok(text.length > 400, `${relative} exposes only ${text.length} characters of text to a renderer`);
    // A heading and a walkable link, which is what makes it a page rather than a blob.
    assert.match(html, /<h1[^>]*>[^<]{3,}<\/h1>/, `${relative} has no <h1>`);
    assert.ok((html.match(/href="\//g) || []).length >= 3, `${relative} has too few internal links`);
  }
});
