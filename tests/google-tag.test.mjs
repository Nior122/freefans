import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const GTM_ID = 'GTM-MGLGXW5V';
const shell = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/**
 * The Google tag is one snippet in one file, so most of this is small. The part
 * worth testing is the interaction: the shell is copied into every prerendered
 * page, so a mistake here multiplies by 139.
 */

test('the Google tag is in <head>, exactly once, in the shell', () => {
  const headEnd = shell.indexOf('</head>');
  const tagAt = shell.indexOf(`gtm.js?id=${GTM_ID}`);

  assert.notEqual(tagAt, -1, 'the Google tag is missing from index.html');
  assert.ok(tagAt < headEnd, 'the Google tag must be inside <head>');

  const occurrences = (shell.match(new RegExp(`gtm\\.js\\?id=${GTM_ID}`, 'g')) || []).length;
  assert.equal(occurrences, 1, 'index.html loads the Google tag more than once');
});

test('the container is injected, not a literal script tag, so private routes can skip it', () => {
  // A literal <script async src> cannot be skipped by path without a second copy
  // of the snippet, and removing an executed <script> does not unload it. The tag
  // is therefore created in code, guarded by the private-route flag.
  assert.doesNotMatch(
    shell,
    /<script[^>]*src="https:\/\/www\.googletagmanager\.com\/gtm\.js/,
    'the container is written as a literal script tag again - private routes can no longer be skipped',
  );
  assert.match(shell, /faGtm\.src = 'https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-MGLGXW5V'/, 'the container is no longer loaded from code');
  assert.match(shell, /if \(!window\.__faPrivateRoute\)/, 'the private-route guard is missing');
});

test('private routes are detected before the container loads, and cover admin', () => {
  const flagAt = shell.indexOf('window.__faPrivateRoute');
  const loadAt = shell.indexOf('faGtm.src');
  assert.ok(flagAt !== -1, 'the private-route flag is never set');
  assert.ok(flagAt < loadAt, 'the flag must be set before the container is loaded');

  // The paths that must never be measured. /admin is the important one: it is
  // where the operator works, so every admin page view is their own, not a visitor.
  const pattern = shell.match(/window\.__faPrivateRoute = (\/.*\/)\.test/);
  assert.ok(pattern, 'could not find the private-route pattern');
  const regex = new RegExp(pattern[1].slice(1, -1));
  for (const path of ['/admin', '/admin/', '/admin/profiles', '/auth', '/auth/', '/favorites', '/favorites/']) {
    assert.ok(regex.test(path), `${path} would still be measured`);
  }
  for (const path of ['/', '/search/', '/hashtags/', '/more/', '/help/', '/terms/', '/privacy/', '/profile/hannahowo/', '/administrator']) {
    assert.ok(!regex.test(path), `${path} would be wrongly excluded from measurement`);
  }
});

test('the tag is the snippet that was supplied, not a paraphrase', () => {
  // The parts that matter, and the container ID. Changing any of these changes
  // what Google reports, so they should only change when the container does.
  // The remote script is created in code so private routes can skip it; what
  // must stay identical is the container ID and the initialisation.
  assert.match(shell, /GTM-MGLGXW5V/);
  assert.match(shell, /window\.dataLayer = window\.dataLayer \|\| \[\];/);
  assert.match(shell, /window\.gtag = function gtag\(\)\{window\.dataLayer\.push\(arguments\);\}/);
  assert.match(shell, /gtag\('js', new Date\(\)\);/);
});

test('gtag() exists before GTM loads, so nothing can throw on it', () => {
  // The supplied snippet only declares a local `function gtag(){}`, which in a
  // classic script becomes window.gtag - but only once that script has run.
  // Anything firing earlier, and any tag inside the container, needs the global
  // to already exist. It is declared explicitly for that reason.
  const declarationAt = shell.indexOf('window.gtag = function gtag()');
  const remoteAt = shell.indexOf('faGtm.src');
  assert.ok(declarationAt > -1, 'gtag() is not declared as a global');
  assert.ok(declarationAt < remoteAt, 'gtag() must be declared before the container is loaded');
});

test('the privacy policy matches what the tag actually does', () => {
  const legal = JSON.parse(fs.readFileSync(path.join(ROOT, 'services', 'legalContent.json'), 'utf8'));
  const privacy = legal.documents.find((doc) => doc.slug === 'privacy');
  const text = JSON.stringify(privacy);

  // The page used to claim there was no analytics at all. It must now say what
  // runs, name the container, and not overclaim in the other direction either.
  assert.match(text, /Google Tag Manager/, 'the privacy policy does not mention Google Tag Manager');
  assert.match(text, new RegExp(GTM_ID), 'the privacy policy does not name the container');
  assert.match(text, /page views|page view/i, 'the policy does not say what is measured');
  assert.match(text, /does not sell|do not sell|sell nothing|nothing sold/i, 'the policy lost its no-selling statement');

  // And the old false claim must be gone, not merely softened.
  assert.doesNotMatch(text, /no analytics/i, 'the privacy policy still claims there is no analytics');
  assert.doesNotMatch(text, /no tracking pixels of our own/i, 'the privacy policy still denies tracking pixels');

  // Google's own policy has to be reachable from the page that invokes Google.
  assert.match(text, /policies\.google\.com\/privacy/, 'the policy does not link to Google\'s privacy policy');

  // Adult sites carry an extra duty here; the measurement must not be described
  // as anonymous or as something that cannot identify anyone.
  assert.doesNotMatch(text, /fully anonymous|completely anonymous/i, 'the policy overclaims anonymity');
});

test('the analytics section sits before the advert section, not buried at the end', () => {
  const legal = JSON.parse(fs.readFileSync(path.join(ROOT, 'services', 'legalContent.json'), 'utf8'));
  const privacy = legal.documents.find((doc) => doc.slug === 'privacy');
  const headings = privacy.sections.map((section) => section.heading);

  const analytics = headings.indexOf('Analytics and cookies');
  const adverts = headings.findIndex((heading) => /Advert/i.test(heading));
  assert.notEqual(analytics, -1, 'there is no "Analytics and cookies" section');
  assert.ok(analytics < adverts, 'analytics is described after adverts, which reads as an afterthought');
});

test('prerendering copies the tag to every page rather than omitting it', () => {
  // dist/ only exists after a build; skip rather than fail on a bare checkout.
  const distIndex = path.join(ROOT, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) return;

  const files = ['index.html', 'search/index.html', 'hashtags/index.html', 'help/index.html', 'terms/index.html', 'privacy/index.html'];
  for (const relative of files) {
    const file = path.join(ROOT, 'dist', relative);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const count = (html.match(new RegExp(`gtm\\.js\\?id=${GTM_ID}`, 'g')) || []).length;
    assert.equal(count, 1, `dist/${relative} has ${count} Google tags, expected 1`);
    assert.ok(html.indexOf(`gtm.js?id=${GTM_ID}`) < html.indexOf('</head>'), `dist/${relative} tag is outside <head>`);
  }
});
