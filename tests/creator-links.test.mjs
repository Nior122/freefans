import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCreatorUrl,
  creatorSubscribeUrl,
  isSafeCreatorUrl,
} from '../services/creatorLinks.ts';
import { chooseMatch, classifyResponse, exitCodeForRun, normalizeHandle, parseArtistResults } from '../scripts/resolve-creator-links.mjs';

// The Subscribe button must never send a visitor to a guessed or unsafe URL:
// a wrong link points at a stranger's page, and the fallback is the Telegram bot.

test('coomer service + handle maps to the public platform URL', () => {
  assert.equal(buildCreatorUrl('onlyfans', 'belledelphine'), 'https://onlyfans.com/belledelphine');
  assert.equal(buildCreatorUrl('onlyfans', 'sweetiefox_of'), 'https://onlyfans.com/sweetiefox_of');
  assert.equal(buildCreatorUrl('fansly', 'CalistaMelissa'), 'https://fansly.com/CalistaMelissa');
  assert.equal(buildCreatorUrl('candfans', 'someone'), 'https://candfans.jp/someone');
});

test('unsafe or unbindable handles produce no URL', () => {
  assert.equal(buildCreatorUrl('onlyfans', ''), null);
  assert.equal(buildCreatorUrl('onlyfans', 'javascript:alert(1)'), null);
  assert.equal(buildCreatorUrl('onlyfans', 'a/b'), null);
  assert.equal(buildCreatorUrl('unknownservice', 'someone'), null);
  // Fansly pages are username-based; a numeric coomer id has no public equivalent.
  assert.equal(buildCreatorUrl('fansly', '458617977609138176'), null);
});

test('isSafeCreatorUrl only accepts https creator platforms', () => {
  assert.equal(isSafeCreatorUrl('https://onlyfans.com/x'), true);
  assert.equal(isSafeCreatorUrl('https://www.onlyfans.com/x'), true);
  assert.equal(isSafeCreatorUrl('https://fansly.com/x'), true);
  assert.equal(isSafeCreatorUrl('http://onlyfans.com/x'), false, 'http is rejected');
  assert.equal(isSafeCreatorUrl('https://evil.example/onlyfans.com'), false);
  assert.equal(isSafeCreatorUrl('javascript:alert(1)'), false);
  assert.equal(isSafeCreatorUrl(''), false);
});

test('Subscribe uses the resolved link, else the Telegram fallback', () => {
  const links = { belledelphine: { url: 'https://onlyfans.com/belledelphine', service: 'onlyfans', handle: 'belledelphine' } };
  const tg = 'https://t.me/Amateurbae';
  assert.equal(creatorSubscribeUrl('belledelphine', links, tg), 'https://onlyfans.com/belledelphine');
  assert.equal(creatorSubscribeUrl('unknown', links, tg), tg);
  assert.equal(creatorSubscribeUrl('unknown', null, tg), tg);
  assert.equal(creatorSubscribeUrl('unknown', null, tg, 'https://onlyfans.com/imported'), 'https://onlyfans.com/imported');
  assert.equal(creatorSubscribeUrl('known', links, tg, 'https://fansly.com/creator'), 'https://fansly.com/creator', 'an imported profile URL takes precedence over the generated map');
  assert.equal(creatorSubscribeUrl('unknown', null, tg, 'https://evil.example/creator'), tg, 'unsafe per-profile URLs are ignored');
  // A tampered/unsafe entry must not be used.
  assert.equal(creatorSubscribeUrl('bad', { bad: { url: 'javascript:alert(1)', service: 'onlyfans', handle: 'x' } }, tg), tg);
});

test('parseArtistResults reads the escaped handle form and dedupes', () => {
  const html = `
    [x](https://coomer.st/onlyfans/user/sweetiefox\\_of)  **71104** favorites
    [x](https://coomer.st/onlyfans/user/sweetiefox\\_of_free)  **2057** favorites
    [x](https://coomer.st/fansly/user/CalistaMelissa) **12526** favorites
  `;
  const results = parseArtistResults(html);
  const handles = results.map((r) => r.handle);
  assert.ok(handles.includes('sweetiefox_of'));
  assert.ok(handles.includes('sweetiefox_of_free'));
  assert.ok(handles.includes('CalistaMelissa'));
  assert.equal(results.length, new Set(handles).size, 'deduplicated');
  assert.equal(normalizeHandle('sweetiefox\\_of'), 'sweetiefox_of');
});

test('chooseMatch prefers an exact handle and refuses to guess', () => {
  const results = [
    { service: 'fansly', handle: 'CalistaMelissa', favourites: 12526 },
    { service: 'onlyfans', handle: 'freecalistamelissa', favourites: 976 },
  ];
  assert.equal(chooseMatch('fansly_star', results).record, null, 'no match for the wrong id');
  assert.equal(chooseMatch('fansly_star', results).reason, 'ambiguous');

  const exact = chooseMatch('CalistaMelissa', results);
  assert.equal(exact.record.handle, 'CalistaMelissa');

  // Same handle on two platforms: OnlyFans wins, the other is kept for review.
  const both = [
    { service: 'fansly', handle: 'same', favourites: 10 },
    { service: 'onlyfans', handle: 'same', favourites: 5 },
  ];
  const picked = chooseMatch('same', both);
  assert.equal(picked.record.service, 'onlyfans');
  assert.equal(picked.reason, 'exact-multi');
  assert.deepEqual(picked.alternatives.map((a) => a.service), ['fansly']);

  const single = chooseMatch('renamed_creator', [{ service: 'onlyfans', handle: 'new_handle', favourites: 1 }]);
  assert.equal(single.reason, 'single');
  assert.equal(chooseMatch('nothing', []).reason, 'not-found');
});

test('a run where every request failed is an error, not an empty map', () => {
  // coomer unreachable must not silently write {"links":{}} and revert the site.
  assert.equal(exitCodeForRun(128, 128), 2, 'total failure');
  assert.equal(exitCodeForRun(10, 10), 2, 'total failure, small input');
  assert.equal(exitCodeForRun(128, 70), 3, 'majority failure');
  assert.equal(exitCodeForRun(128, 5), 0, 'a few genuine misses is normal');
  assert.equal(exitCodeForRun(0, 0), 0, 'nothing to do');
});

// The first scheduled run reported "128 not found, 0 errors" and exited green,
// which is what a blocked or changed source looks like from the outside. These
// tests pin the distinction between "creator absent" and "we could not look".
test('a blocked or challenged response is not mistaken for "no such creator"', () => {
  assert.equal(classifyResponse(403, ''), 'blocked');
  assert.equal(classifyResponse(429, 'slow down'), 'blocked');
  assert.equal(classifyResponse(200, 'Just a moment... checking your browser'), 'blocked');
  assert.equal(classifyResponse(200, '<html>Attention Required! | Cloudflare</html>'), 'blocked');
  assert.equal(classifyResponse(200, 'hello'), 'unexpected-page');
  assert.equal(classifyResponse(500, 'coomer.st error'), 'bad-status');
  assert.equal(classifyResponse(200, 'coomer.st artists results'), 'ok');
});

test('a run that parses nothing is a failure, not a quiet week', () => {
  // Exit 2 already covers "every request threw". This covers the other shape:
  // requests succeed, markup yields nothing, so every profile looks not-found.
  assert.equal(exitCodeForRun(128, 128, [{ kind: 'parse-failed' }]), 2);
  assert.equal(exitCodeForRun(128, 3, [{ kind: 'parse-failed' }, { kind: 'error' }]), 4, 'some parse failures is still a markup regression');
  assert.equal(exitCodeForRun(128, 3, [{ kind: 'error' }]), 0, 'a few genuine network errors is survivable');
});

// The HTML search page was blocked from CI (identical 1980-byte responses for all
// 128 ids) while the media crawler's JSON API kept working from the same runners.
// probeApi must therefore use the API and must never turn a block into "absent".
test('probeApi reads the JSON API and distinguishes 404 from a block', async () => {
  const { probeApi } = await import('../scripts/resolve-creator-links.mjs');

  const ok = await probeApi('onlyfans', 'belledelphine', async () => new Response('[]', { status: 200 }));
  assert.equal(ok, 'found', 'an empty post array is still an existing creator');

  const missing = await probeApi('onlyfans', 'nobody', async () => new Response('', { status: 404 }));
  assert.equal(missing, 'absent');

  await assert.rejects(
    () => probeApi('onlyfans', 'x', async () => new Response('<html>Just a moment...</html>', { status: 200 })),
    (error) => error.kind === 'blocked',
  );
  await assert.rejects(
    () => probeApi('onlyfans', 'x', async () => new Response('<html>coomer.st</html>', { status: 200 })),
    (error) => error.kind === 'parse-failed',
  );
  await assert.rejects(
    () => probeApi('onlyfans', 'x', async () => new Response('nope', { status: 403 })),
    (error) => error.kind === 'blocked',
  );
});

// Some ids genuinely differ from their coomer handle, and Fansly creators are
// indexed under a numeric coomer id, so the API probe can never find them on its
// own. Those get hand-checked links frozen in "manual"; the committed map must
// stay consistent with what the site would serve.
test('the committed creator map only ships safe, self-consistent links', async () => {
  const { readFile } = await import('node:fs/promises');
  const map = JSON.parse(await readFile(new URL('../services/creator-links.json', import.meta.url), 'utf8'));

  for (const [id, record] of Object.entries(map.links)) {
    assert.ok(isSafeCreatorUrl(record.url), `${id} has an unsafe URL: ${record.url}`);
    assert.equal(
      buildCreatorUrl(record.service, record.handle),
      record.url,
      `${id} URL does not match its service/handle`,
    );
  }

  // A frozen entry must exist in links, otherwise "manual" silently protects nothing.
  for (const id of map.manual) {
    assert.ok(map.links[id], `manual entry ${id} has no resolved link; unfreeze it instead`);
  }

  // No id may be both resolved and reported unresolved.
  const resolvedIds = new Set(Object.keys(map.links));
  for (const item of map.unresolved) {
    assert.ok(!resolvedIds.has(item.id), `${item.id} is both resolved and unresolved`);
  }
  assert.equal(map.diagnostics.resolvedCount, Object.keys(map.links).length);
  assert.equal(map.diagnostics.unresolvedCount, map.unresolved.length);
});

/**
 * The Get videos button is one shared Telegram account.
 *
 * It used to follow the profile's Subscribe target, which sent each visitor to
 * a different creator page. It is now a single destination, deliberately
 * independent of the profile: the videos are handed out from one account. Pin
 * it, because a silent change here sends every visitor somewhere unexpected.
 */
test('Get videos points at one shared Telegram account', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(new URL('../components/ProfilePage.tsx', import.meta.url), 'utf8');
  const links = fs.readFileSync(new URL('../services/telegramLinks.ts', import.meta.url), 'utf8');

  // The username is written in exactly one file. Get videos binds that constant
  // rather than repeating the URL, so there is no second copy that can go stale.
  assert.match(
    links,
    /TELEGRAM_CHANNEL_URL\s*=\s*'https:\/\/t\.me\/Amateurbae'/,
    'the shared Telegram destination changed',
  );
  assert.match(
    source,
    /GET_VIDEOS_URL\s*=\s*TELEGRAM_CHANNEL_URL/,
    'Get videos stopped using the shared destination and typed its own URL',
  );
  // The button must use that constant, not the per-creator subscribe URL.
  const button = source.slice(source.indexOf('data-testid="get-videos-button"'));
  const block = source.slice(source.indexOf("activeTab === 'video'"), source.indexOf('data-testid="get-videos-button"'));
  assert.match(block, /href=\{GET_VIDEOS_URL\}/, 'Get videos no longer uses the shared link');
  assert.ok(button.length > 0, 'Get videos button marker missing');
  // Subscribe keeps its per-creator behaviour.
  assert.match(source, /href=\{subscribeUrl\}/, 'the Subscribe button lost its per-creator link');
});

/**
 * A channel cannot receive a `start` payload.
 *
 * Telegram resolves `https://t.me/<channel>?start=x` happily and then throws the
 * parameter away: the visitor lands on the channel, nothing errors, and whatever
 * the link was meant to carry is gone. That failure is silent, which is why it is
 * pinned here instead of being left to review.
 */
test('no link anywhere ships a start payload a channel would discard', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = new URL('..', import.meta.url).pathname;
  const watched = [
    'services/profileLinks.ts',
    'services/telegramLinks.ts',
    'components/ProfilePage.tsx',
    'components/TelegramButton.tsx',
    'scripts/prerender.mjs',
    'scripts/lib/prerendered-content.mjs',
  ];
  // Comments are stripped first. These files *explain* the discarded-payload
  // pattern in prose, and a check that matches the explanation instead of the
  // code fails on a correct file - the same trap as matching a comment that said
  // a button was deliberately not `position: fixed`.
  const stripComments = (src) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  for (const rel of watched) {
    const source = stripComments(fs.readFileSync(path.join(root, rel), 'utf8'));
    assert.doesNotMatch(source, /t\.me\/[A-Za-z0-9_]+\?start=/, `${rel} builds a start payload`);
  }
});
