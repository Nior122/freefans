import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { DEFAULT_MEDIA_LOCKER_URL } from '../types';
import type { Advert, CmsProfileRecord, Image, Profile } from '../types';
import {
  advertDeliveryIssue,
  promoteBareTagUrl,
  advertHasDeliverableTag,
  advertSupersededBy,
  applyProfileRecord,
  buildCmsProfileRecord,
  BULK_SCRAPE_MAX_PROFILES,
  isAdvertLive,
  mergeAdminProfiles,
  mergePublicProfiles,
  parseBulkProfileUrls,
  resolveMediaLockerUrl,
  slugifyProfileId,
} from '../services/cms';
import {
  sanitizePublicProfileRecord,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type SiteCmsEnv,
} from '../functions/_lib/siteCms';
import { assertPublicHttpUrl, scrapeProfileSource, ScrapeError } from '../functions/_lib/scraper';
import { profileSubscribeUrl } from '../services/profileLinks';
import { onRequest as handleProfileRequest } from '../functions/profile/[id].ts';
import { onRequest as handleApiRequest } from '../functions/api/[[path]].ts';

function media(id: string, patch: Partial<Image> = {}): Image {
  return {
    id,
    url: `https://example.com/${id}.jpg`,
    thumbnailUrl: `https://example.com/${id}.jpg`,
    caption: `Caption ${id}`,
    width: 800,
    height: 1000,
    isLocked: true,
    isVisible: true,
    mediaType: 'image',
    ...patch,
  };
}

function profile(id: string, patch: Partial<Profile> = {}): Profile {
  return {
    id,
    name: 'Test Creator',
    handle: '@testcreator',
    bio: 'A synthetic profile used only for website CMS tests.',
    avatarUrl: 'https://example.com/avatar.jpg',
    heroUrl: 'https://example.com/hero.jpg',
    tags: ['test'],
    category: 'Creator',
    images: [media(`${id}-001`), media(`${id}-002`)],
    stats: { posts: 2, likes: 0, views: 0, followers: 0 },
    isVerified: false,
    isVisible: true,
    pricePerMonth: 0,
    access_mode: 'cached_preview',
    ...patch,
  };
}

test('website CMS built-in overlays preserve edits without copying unchanged media', () => {
  const original = profile('builtin-one');
  const edited = structuredClone(original);
  edited.name = 'Renamed Creator';
  edited.images[0] = { ...edited.images[0], caption: 'Updated caption' };
  edited.images = [media('builtin-one-003'), edited.images[0]];

  const record = buildCmsProfileRecord({
    original,
    edited,
    status: 'published',
    origin: 'builtin',
  });

  assert.equal(record.origin, 'builtin');
  assert.equal(record.profile, undefined);
  assert.equal(record.patch?.name, 'Renamed Creator');
  assert.deepEqual(record.addedMedia?.map(item => item.id), ['builtin-one-003']);
  assert.deepEqual(record.removedMediaIds, ['builtin-one-002']);
  assert.equal(record.mediaPatches?.['builtin-one-001']?.caption, 'Updated caption');
  assert.deepEqual(record.mediaOrder, ['builtin-one-003', 'builtin-one-001']);

  const applied = applyProfileRecord(original, record);
  assert.equal(applied?.name, 'Renamed Creator');
  assert.deepEqual(applied?.images.map(item => item.id), ['builtin-one-003', 'builtin-one-001']);
  assert.equal(applied?.images[1]?.caption, 'Updated caption');
});

test('website CMS public and admin merges respect profile status', () => {
  const base = [profile('base-one'), profile('base-two', { name: 'Second Creator' })];
  const hiddenMarker: CmsProfileRecord = { id: 'base-one', status: 'hidden', origin: 'builtin' };
  const draftRecord: CmsProfileRecord = {
    id: 'base-two',
    status: 'draft',
    origin: 'builtin',
    patch: { name: 'Draft-only name' },
  };
  const cmsProfile = profile('cms-one', { name: 'CMS Creator' });
  const cmsRecord: CmsProfileRecord = {
    id: 'cms-one',
    status: 'published',
    origin: 'cms',
    profile: cmsProfile,
  };

  const publicProfiles = mergePublicProfiles(base, [hiddenMarker, draftRecord, cmsRecord]);
  assert.deepEqual(publicProfiles.map(item => item.id).sort(), ['base-two', 'cms-one']);
  assert.equal(publicProfiles.find(item => item.id === 'base-two')?.name, 'Second Creator');

  const adminProfiles = mergeAdminProfiles(base, [hiddenMarker, draftRecord, cmsRecord]);
  assert.equal(adminProfiles.find(item => item.profile.id === 'base-one')?.status, 'hidden');
  assert.equal(adminProfiles.find(item => item.profile.id === 'base-two')?.profile.name, 'Draft-only name');
  assert.equal(adminProfiles.find(item => item.profile.id === 'cms-one')?.origin, 'cms');

  assert.equal(sanitizePublicProfileRecord(draftRecord), null);
  assert.deepEqual(sanitizePublicProfileRecord(hiddenMarker), {
    id: 'base-one',
    status: 'hidden',
    origin: 'builtin',
    updatedAt: undefined,
  });
  assert.equal(slugifyProfileId('@Example Creator!'), 'example-creator');
});

test('an advert with nothing to inject is refused instead of saved blank', () => {
  const base = {
    id: 'a1', title: 'A', kind: 'native_banner' as const, placement: 'home_bottom' as const,
    status: 'active' as const, priority: 6,
  };
  // Exactly the state every advert on the site was stored in: saved, "active",
  // and serving nothing.
  assert.equal(advertHasDeliverableTag({ ...base, code: '' }), false);
  assert.equal(advertHasDeliverableTag({ ...base, code: ' ' }), false);
  assert.equal(advertHasDeliverableTag({ ...base, code: '\n' }), false);
  assert.equal(advertHasDeliverableTag({ ...base, code: undefined }), false);

  // A real Adsterra tag - both parts - must pass, and must survive untouched so
  // the operator's own tag is what gets stored.
  const realTag = [
    '<script type="text/javascript">',
    "  atOptions = { 'key' : 'abc123', 'format' : 'iframe', 'height' : 250, 'width' : 300 };",
    '</script>',
    '<script type="text/javascript" src="//www.highperformanceformat.com/abc123/invoke.js"></script>',
  ].join('\n');
  const advert = { ...base, code: realTag };
  assert.equal(advertHasDeliverableTag(advert), true);
  assert.equal(advert.code, realTag, 'the pasted code must not be trimmed or rewritten');
  assert.equal(advertDeliveryIssue(advert), null, 'a complete native tag is live');

  // A script URL alone is enough for non-native kinds.
  assert.equal(advertHasDeliverableTag({ ...base, kind: 'script', code: '', scriptUrl: 'https://x/tag.js' }), true);
  // Managed banners are content, so they need no tag.
  assert.equal(advertHasDeliverableTag({ ...base, kind: 'managed', code: '', destinationUrl: 'https://x', imageUrl: 'https://x/i.png' }), true);
});

test('a tag link pasted into the code box becomes a script URL', () => {
  const base: Advert = {
    id: 'a1', title: 'A', kind: 'script', placement: 'home_inline',
    status: 'active', priority: 3,
  };
  // Networks hand over a link; pasting it into the code box used to store it as
  // code, which injects a <script> whose text is the URL - it does nothing, and
  // the advert reported itself live while staying blank.
  const url = 'https://pl123.effectivecpmnetwork.com/d8/60/1b/abc.js';
  const promoted = promoteBareTagUrl({ ...base, code: url });
  assert.equal(promoted.scriptUrl, url);
  /* The code box keeps the text.
     Blanking it here meant the panel's own read-back compared against an empty
     box, and a save that stored nothing reported success. Nothing the operator
     pasted should ever be discarded. */
  assert.equal(promoted.code, url, 'the pasted text must not be blanked by promotion');
  assert.equal(advertDeliveryIssue(promoted), null, 'a promoted URL is live');

  // A full snippet is left alone, including newlines and <script> tags.
  const tag = '<script>atOptions = {}</script>\n<script src="//x/invoke.js"></script>';
  assert.deepEqual(promoteBareTagUrl({ ...base, code: tag }), { ...base, code: tag });

  // An explicit script URL is never overwritten by the code box.
  const kept = promoteBareTagUrl({ ...base, code: url, scriptUrl: 'https://other/tag.js' });
  assert.equal(kept.scriptUrl, 'https://other/tag.js');
  assert.equal(kept.code, url);
});

test('a placement serves one advert per kind, not one advert overall', () => {
  const mk = (id: string, priority: number, kind: Advert['kind'], extra: Partial<Advert> = {}): Advert => ({
    id, title: id, kind, placement: 'global', status: 'active', priority,
    code: '<script src="https://example.com/invoke.js"></script>', ...extra,
  });
  const social = mk('social', 1, 'social_bar');
  const pounder = mk('pounder', 2, 'popunder');

  /* A popunder and a social bar are different formats, not alternatives.
     Treating them as rivals reported "Popunder is not serving: Social takes this
     slot" and implied disabling one of them - both were meant to run. */
  assert.equal(advertSupersededBy(pounder, [social, pounder]), null);
  assert.equal(advertSupersededBy(social, [social, pounder]), null);

  // Two adverts of the SAME kind in one placement are genuine rivals: only one
  // container exists, so the lowest priority number serves.
  const secondSocial = mk('social-2', 5, 'social_bar');
  assert.equal(advertSupersededBy(social, [social, secondSocial])?.id, undefined);
  assert.equal(advertSupersededBy(secondSocial, [social, secondSocial])?.id, 'social');

  // A placeholder that injects nothing never competes.
  const empty = mk('empty', 1, 'social_bar', { code: ' ' });
  assert.equal(advertSupersededBy(social, [social, empty]), null);
  assert.equal(advertSupersededBy(empty, [social, empty]), null, 'already explained as not serving');

  // Different placements never compete.
  const bottom = { ...mk('bottom', 1, 'social_bar'), placement: 'home_bottom' as const };
  assert.equal(advertSupersededBy(social, [social, bottom]), null);
});

test('advertDeliveryIssue explains why an active advert shows nothing', () => {
  const base = { id: 'probe', title: 'Probe', kind: 'native_banner' as const, placement: 'home_bottom' as const, status: 'active' as const, priority: 1 };
  // An active advert with no code renders an empty container, which is
  // indistinguishable from a broken slot unless the panel says what is wrong.
  assert.match(advertDeliveryIssue({ ...base, code: '' }) || '', /no script URL or code/);
  // Whitespace is reported with its length. A record holding a single newline
  // was labelled "Live" for hours while serving nothing, because presence and
  // content were being treated as the same question.
  assert.match(advertDeliveryIssue({ ...base, code: '   ' }) || '', /3 characters of whitespace/);
  assert.match(advertDeliveryIssue({ ...base, code: '\n' }) || '', /1 character of whitespace/);
  assert.match(advertDeliveryIssue({ ...base, code: '\n\n' }) || '', /2 characters of whitespace/);
  // Adsterra native banners are two scripts; atOptions alone injects nothing.
  assert.match(advertDeliveryIssue({ ...base, code: "<script>atOptions={}</script>" }) || '', /invoke\.js/);
  assert.equal(
    advertDeliveryIssue({ ...base, code: "<script>atOptions={}</script><script src='//x/invoke.js'></script>" }),
    null,
  );
  assert.match(advertDeliveryIssue({ ...base, status: 'draft', code: '<script src="x/invoke.js"></script>' }) || '', /draft/);
  assert.match(
    advertDeliveryIssue({ ...base, startsAt: '2999-01-01T00:00:00Z', code: '<script src="x/invoke.js"></script>' }) || '',
    /not started/,
  );
  assert.match(
    advertDeliveryIssue({ ...base, endsAt: '2000-01-01T00:00:00Z', code: '<script src="x/invoke.js"></script>' }) || '',
    /Expired/,
  );
  // A script URL alone is enough.
  assert.equal(advertDeliveryIssue({ ...base, scriptUrl: 'https://example.com/tag.js' }), null);
});

test('website CMS advert schedule uses status and start/end dates', () => {
  const base: Advert = {
    id: 'test-advert',
    title: 'Test advert',
    kind: 'managed',
    placement: 'home_top',
    status: 'active',
    priority: 50,
  };
  const now = new Date('2026-10-31T12:00:00.000Z');
  assert.equal(isAdvertLive(base, now), true);
  assert.equal(isAdvertLive({ ...base, status: 'disabled' }, now), false);
  assert.equal(isAdvertLive({ ...base, startsAt: '2026-11-01T00:00:00.000Z' }, now), false);
  assert.equal(isAdvertLive({ ...base, endsAt: '2026-10-30T00:00:00.000Z' }, now), false);
  assert.equal(isAdvertLive({
    ...base,
    startsAt: '2026-10-01T00:00:00.000Z',
    endsAt: '2026-11-01T00:00:00.000Z',
  }, now), true);
});

test('website CMS scraper rejects unsafe URLs and normalizes direct Coomer media', async () => {
  for (const unsafe of [
    'http://127.0.0.1/private.jpg',
    'http://localhost/private.jpg',
    'https://user:pass@example.com/private.jpg',
    'https://example.com:8443/private.jpg',
    'file:///etc/passwd',
  ]) {
    assert.throws(() => assertPublicHttpUrl(unsafe), ScrapeError);
  }
  assert.equal(assertPublicHttpUrl('https://example.com/photo.jpg').hostname, 'example.com');

  const result = await scrapeProfileSource({
    urls: [
      'https://img.coomer.st/data/ab/cd/example.jpg',
      'https://example.com/video.mp4',
    ],
    maxItems: 10,
    maxPages: 1,
  }, {});

  assert.equal(result.sourceType, 'webpage');
  assert.equal(result.draftProfile.images.length, 2);
  assert.equal(result.draftProfile.images[0]?.url, 'https://img.coomer.st/thumbnail/data/ab/cd/example.jpg');
  assert.equal(result.draftProfile.images[0]?.sourceUrl, 'https://img.coomer.st/data/ab/cd/example.jpg');
  assert.equal(result.draftProfile.images[1]?.mediaType, 'video');
  assert.deepEqual(result.draftProfile.images.map(item => item.id), [
    `${result.draftProfile.id}-001`,
    `${result.draftProfile.id}-002`,
  ]);
});

test('website CMS scraper uses the Coomer API for post media, videos, name and bio', async () => {
  const originalFetch = globalThis.fetch;
  const acceptHeaders: string[] = [];
  const imagePath = `/ab/cd/${'a'.repeat(64)}.jpg`;
  const inlinePath = `/12/34/${'b'.repeat(64)}.png`;
  globalThis.fetch = (async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const url = String(input);
    acceptHeaders.push(init?.headers?.accept || '');
    if (url.includes('/api/v1/onlyfans/user/testcreator/profile')) {
      return new Response(JSON.stringify({ name: 'Test Creator', post_count: 1234 }), { headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/api/v1/onlyfans/user/testcreator/posts')) {
      return new Response(JSON.stringify([
        { id: '1', title: 'First post', published: '2025-01-02T03:04:05', tags: ['Cosplay'], file: { name: 'a.jpg', path: imagePath }, attachments: [] },
        {
          id: '2', title: 'Video post', published: '2025-01-01T03:04:05',
          content: `<p>hi</p><img src="https://coomer.st${inlinePath}">`,
          file: {},
          attachments: [{ name: 'v.mp4', path: '/de/f0/video.mp4' }, { name: 'a.zip', path: '/de/f0/archive.zip' }],
        },
      ]), { headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  try {
    const result = await scrapeProfileSource({ url: 'https://coomer.st/onlyfans/user/testcreator', maxItems: 50, maxPages: 2 }, {});
    assert.equal(result.sourceType, 'coomer_profile');
    assert.equal(result.draftProfile.name, 'Test Creator');
    assert.ok(result.draftProfile.bio.includes('1,234 posts'), `bio should use the API post count: ${result.draftProfile.bio}`);
    assert.ok(acceptHeaders.length >= 2 && acceptHeaders.every(header => header === 'text/css'), 'Coomer API calls must send Accept: text/css');
    // Post file image, attachment video (zip skipped), inline content image.
    assert.deepEqual(result.draftProfile.images.map(item => item.mediaType), ['image', 'video', 'image']);
    assert.equal(result.draftProfile.images[0]?.url, `https://img.coomer.st/thumbnail/data${imagePath}`);
    assert.equal(result.draftProfile.images[0]?.sourceUrl, `https://img.coomer.st/data${imagePath}`);
    assert.equal(result.draftProfile.images[1]?.url, 'https://img.coomer.st/data/de/f0/video.mp4');
    assert.equal(result.draftProfile.images[0]?.caption, 'First post');
    assert.ok(result.draftProfile.tags.includes('cosplay'));
    assert.equal(result.draftProfile.avatarUrl, 'https://img.coomer.st/icons/onlyfans/testcreator');
    assert.equal(result.draftProfile.creatorUrl, 'https://onlyfans.com/testcreator');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('website CMS scraper uses the Coomer API single-post shape', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/profile')) {
      return new Response(JSON.stringify({ name: 'Poster Creator', post_count: 10 }), { headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/post/999')) {
      return new Response(JSON.stringify({
        post: { id: '999', title: 'Solo post', published: '2025-02-01T00:00:00', file: { name: 'v.mp4', path: '/aa/bb/clip.mp4' } },
        attachments: [{ name: 'p.jpg', path: '/aa/bb/photo.jpg' }],
        previews: [],
      }), { headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  try {
    const result = await scrapeProfileSource({ url: 'https://coomer.party/onlyfans/user/poster/post/999', maxItems: 10, maxPages: 1 }, {});
    assert.equal(result.sourceType, 'coomer_post');
    assert.equal(result.draftProfile.name, 'Poster Creator');
    assert.deepEqual(result.draftProfile.images.map(item => item.mediaType), ['video', 'image']);
    assert.equal(result.pagesFetched, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('website CMS scraper falls back to webpage extraction when the Coomer API fails', async () => {
  const originalFetch = globalThis.fetch;
  const html = `<!doctype html><html><head>
    <meta property="og:title" content="Fallback Creator">
    <meta property="og:description" content="Real bio about this creator and her cosplay shoots | Coomer">
    <meta property="og:image" content="https://img.coomer.st/icons/onlyfans/fallback">
    </head><body>
    <img src="https://img.coomer.st/thumbnail/data/ab/cd/poster.jpg" alt="Post poster">
    </body></html>`;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/api/v1/')) return new Response('blocked', { status: 500 });
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  }) as typeof fetch;
  try {
    const result = await scrapeProfileSource({ url: 'https://coomer.st/onlyfans/user/fallback', maxItems: 10, maxPages: 2 }, {});
    assert.ok(result.warnings.some(warning => warning.includes('falling back to webpage extraction')));
    assert.equal(result.draftProfile.name, 'Fallback Creator');
    assert.ok(result.draftProfile.bio.startsWith('Real bio about this creator'), `bio should keep the cleaned description: ${result.draftProfile.bio}`);
    assert.ok(result.draftProfile.images.some(item => item.url === 'https://img.coomer.st/thumbnail/data/ab/cd/poster.jpg'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('bulk scraper URL list is trimmed, de-duplicated in order, and capped', () => {
  assert.equal(BULK_SCRAPE_MAX_PROFILES, 25);
  assert.deepEqual(parseBulkProfileUrls(''), { urls: [], duplicates: 0, overflow: 0 });

  const parsed = parseBulkProfileUrls([
    ' https://coomer.st/onlyfans/user/one ',
    '',
    'https://coomer.st/onlyfans/user/two,https://coomer.st/onlyfans/user/three',
    'https://coomer.st/onlyfans/user/one',
  ].join('\n'));
  assert.deepEqual(parsed.urls, [
    'https://coomer.st/onlyfans/user/one',
    'https://coomer.st/onlyfans/user/two',
    'https://coomer.st/onlyfans/user/three',
  ]);
  assert.equal(parsed.duplicates, 1);
  assert.equal(parsed.overflow, 0);

  const many = Array.from({ length: 30 }, (_, index) => `https://coomer.st/onlyfans/user/creator-${index + 1}`);
  const capped = parseBulkProfileUrls(many.join('\n'));
  assert.equal(capped.urls.length, 25);
  assert.equal(capped.urls[24], 'https://coomer.st/onlyfans/user/creator-25');
  assert.equal(capped.overflow, 5);
});

test('media locker URL resolver keeps valid links and falls back to the default', () => {
  assert.equal(resolveMediaLockerUrl('https://locker.example.com/open?key=abc'), 'https://locker.example.com/open?key=abc');
  assert.equal(resolveMediaLockerUrl(''), DEFAULT_MEDIA_LOCKER_URL);
  assert.equal(resolveMediaLockerUrl('   '), DEFAULT_MEDIA_LOCKER_URL);
  assert.equal(resolveMediaLockerUrl('not-a-url'), DEFAULT_MEDIA_LOCKER_URL);
  assert.equal(resolveMediaLockerUrl('javascript:alert(1)'), DEFAULT_MEDIA_LOCKER_URL);
  assert.equal(resolveMediaLockerUrl(undefined), DEFAULT_MEDIA_LOCKER_URL);
});

test('profile Subscribe and Get videos links use the same Telegram channel URL', () => {
  // The account is a channel, so there is no bot to name and no per-profile
  // payload Telegram would honour. Emitting `?start=` anyway would ship a link
  // that resolves and silently drops the parameter, which looks correct and
  // does nothing - so the assertions below pin the absence, not just the URL.
  assert.equal(profileSubscribeUrl('creator.name'), 'https://t.me/Amateurbae');
  assert.equal(profileSubscribeUrl('future-creator'), 'https://t.me/Amateurbae');
  assert.equal(profileSubscribeUrl('dotted.name_with.dots'), 'https://t.me/Amateurbae');
  assert.ok(
    !profileSubscribeUrl('creator.name').includes('start='),
    'a start parameter cannot be delivered to a channel',
  );
});

interface ProfileRow extends Record<string, unknown> {
  id: string;
  status: CmsProfileRecord['status'];
  origin: CmsProfileRecord['origin'];
  record_json: string;
  created_at: string;
  updated_at: string;
}

interface AdvertRow extends Record<string, unknown> {
  id: string;
  status: Advert['status'];
  kind: Advert['kind'];
  placement: Advert['placement'];
  priority: number;
  starts_at: string | null;
  ends_at: string | null;
  advert_json: string;
  created_at: string;
  updated_at: string;
}

class FakeStatement implements D1PreparedStatementLike {
  values: unknown[] = [];

  constructor(private readonly db: FakeD1, private readonly sql: string) {}

  bind(...values: unknown[]): D1PreparedStatementLike {
    this.values = values;
    return this;
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    if (this.sql.includes('FROM cms_login_attempts')) {
      return { count: this.db.loginAttempts.filter(item => item.success === 0).length } as T;
    }
    if (this.sql.includes('FROM cms_profiles') && this.sql.includes('WHERE id=?')) {
      return (this.db.profiles.get(String(this.values[0])) || null) as T | null;
    }
    if (this.sql.includes('FROM cms_settings') && this.sql.includes('WHERE key=?')) {
      const value = this.db.settings.get(String(this.values[0]));
      return (value === undefined ? null : { value }) as T | null;
    }
    return null;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    if (this.sql.includes('FROM cms_profiles')) return { results: [...this.db.profiles.values()] as T[] };
    if (this.sql.includes('FROM cms_adverts')) return { results: [...this.db.adverts.values()] as T[] };
    return { results: [] };
  }

  async run(): Promise<{ meta?: { changes?: number } }> {
    if (this.sql.includes('INSERT INTO cms_login_attempts')) {
      this.db.loginAttempts.push({
        ipHash: String(this.values[0]),
        username: String(this.values[1]),
        success: Number(this.values[2]),
      });
      return { meta: { changes: 1 } };
    }
    if (this.sql.includes('INSERT INTO cms_profiles')) {
      const [id, status, origin, recordJson] = this.values.map(String);
      this.db.profiles.set(id, {
        id,
        status: status as ProfileRow['status'],
        origin: origin as ProfileRow['origin'],
        record_json: recordJson,
        created_at: '2026-10-31T00:00:00.000Z',
        updated_at: '2026-10-31T00:00:00.000Z',
      });
      return { meta: { changes: 1 } };
    }
    if (this.sql.includes('INSERT INTO cms_settings')) {
      this.db.settings.set(String(this.values[0]), String(this.values[1]));
      return { meta: { changes: 1 } };
    }
    if (this.sql.includes('DELETE FROM cms_settings')) {
      this.db.settings.delete(String(this.values[0]));
      return { meta: { changes: 1 } };
    }
    if (this.sql.includes('INSERT INTO cms_adverts')) {
      const [id, status, kind, placement, priority, startsAt, endsAt, advertJson] = this.values;
      this.db.adverts.set(String(id), {
        id: String(id),
        status: status as AdvertRow['status'],
        kind: kind as AdvertRow['kind'],
        placement: placement as AdvertRow['placement'],
        priority: Number(priority),
        starts_at: startsAt ? String(startsAt) : null,
        ends_at: endsAt ? String(endsAt) : null,
        advert_json: String(advertJson),
        created_at: '2026-10-31T00:00:00.000Z',
        updated_at: '2026-10-31T00:00:00.000Z',
      });
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 0 } };
  }
}

class FakeD1 implements D1DatabaseLike {
  profiles = new Map<string, ProfileRow>();
  adverts = new Map<string, AdvertRow>();
  settings = new Map<string, string>();
  loginAttempts: Array<{ ipHash: string; username: string; success: number }> = [];

  prepare(sql: string): D1PreparedStatementLike {
    return new FakeStatement(this, sql);
  }

  async batch(): Promise<unknown[]> {
    return [];
  }
}

function testEnv(db: FakeD1): SiteCmsEnv {
  return {
    SITE_DB: db,
    ADMIN_USERNAME: 'local-admin',
    ADMIN_PASSWORD: 'local-test-password-123',
    ADMIN_SESSION_SECRET: 'local-test-session-secret-32-chars-minimum',
    SITE_URL: 'http://127.0.0.1:8788',
  };
}

async function apiRequest(
  env: SiteCmsEnv,
  path: string,
  init: RequestInit = {},
  cookie = '',
): Promise<{ status: number; body: any; headers: Headers }> {
  const headers = new Headers(init.headers || {});
  headers.set('x-admin-request', '1');
  if (cookie) headers.set('cookie', cookie);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await handleApiRequest({
    env,
    request: new Request(`http://127.0.0.1:8788${path}`, { ...init, headers }),
  } as any);
  return { status: response.status, body: await response.json(), headers: response.headers };
}

test('website CMS API returns JSON auth errors and publishes synthetic D1 content', async () => {
  const db = new FakeD1();
  const env = testEnv(db);

  const wrong = await apiRequest(env, '/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'local-admin', password: 'wrong' }),
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error, 'invalid_credentials');

  const login = await apiRequest(env, '/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'local-admin', password: 'local-test-password-123' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';
  assert.match(cookie, /^fansleak_admin_session=/);

  const cmsRecord: CmsProfileRecord = {
    id: 'testcreator',
    status: 'published',
    origin: 'cms',
    profile: profile('testcreator'),
  };
  const savedProfile = await apiRequest(env, '/api/admin/profiles/testcreator', {
    method: 'PUT',
    body: JSON.stringify(cmsRecord),
  }, cookie);
  assert.equal(savedProfile.status, 200);
  assert.equal(savedProfile.body.record.profile.name, 'Test Creator');

  const advert: Advert = {
    id: 'test-home-advert',
    title: 'Synthetic home advert',
    kind: 'managed',
    placement: 'home_top',
    status: 'active',
    priority: 1,
    headline: 'Synthetic sponsor',
    imageUrl: 'https://example.com/ad.jpg',
    destinationUrl: 'https://example.com/',
  };
  const savedAdvert = await apiRequest(env, '/api/admin/adverts/test-home-advert', {
    method: 'PUT',
    body: JSON.stringify(advert),
  }, cookie);
  assert.equal(savedAdvert.status, 200);

  const publicContent = await apiRequest(env, '/api/public/content');
  assert.equal(publicContent.status, 200);
  assert.deepEqual(publicContent.body.profileRecords.map((item: CmsProfileRecord) => item.id), ['testcreator']);
  assert.deepEqual(publicContent.body.adverts.map((item: Advert) => item.id), ['test-home-advert']);

  const scrape = await apiRequest(env, '/api/admin/scrape', {
    method: 'POST',
    body: JSON.stringify({
      urls: ['https://example.com/direct-photo.jpg', 'https://example.com/direct-video.mp4'],
      maxItems: 10,
      maxPages: 1,
      rightsConfirmed: true,
    }),
  }, cookie);
  assert.equal(scrape.status, 200);
  assert.deepEqual(scrape.body.draftProfile.images.map((item: Image) => item.mediaType), ['image', 'video']);
});

test('website CMS media locker URL can be changed, published, rejected when unsafe, and reset', async () => {
  const db = new FakeD1();
  const env = testEnv(db);

  const before = await apiRequest(env, '/api/public/content');
  assert.equal(before.status, 200);
  assert.equal(before.body.mediaLockerUrl, DEFAULT_MEDIA_LOCKER_URL);

  const login = await apiRequest(env, '/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'local-admin', password: 'local-test-password-123' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';

  const adminBefore = await apiRequest(env, '/api/admin/content', {}, cookie);
  assert.equal(adminBefore.body.mediaLockerUrl, DEFAULT_MEDIA_LOCKER_URL);
  assert.equal(adminBefore.body.mediaLockerUrlIsCustom, false);

  const unauthenticated = await apiRequest(env, '/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ mediaLockerUrl: 'https://locker.example.com/open?key=abc' }),
  });
  assert.equal(unauthenticated.status, 401);

  const unsafe = await apiRequest(env, '/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ mediaLockerUrl: 'http://127.0.0.1/secret' }),
  }, cookie);
  assert.equal(unsafe.status, 400);
  assert.equal(unsafe.body.error, 'invalid_media_locker_url');

  const saved = await apiRequest(env, '/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ mediaLockerUrl: 'https://locker.example.com/open?key=abc' }),
  }, cookie);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body, { mediaLockerUrl: 'https://locker.example.com/open?key=abc', mediaLockerUrlIsCustom: true });

  const publicAfter = await apiRequest(env, '/api/public/content');
  assert.equal(publicAfter.body.mediaLockerUrl, 'https://locker.example.com/open?key=abc');
  const adminAfter = await apiRequest(env, '/api/admin/content', {}, cookie);
  assert.equal(adminAfter.body.mediaLockerUrl, 'https://locker.example.com/open?key=abc');
  assert.equal(adminAfter.body.mediaLockerUrlIsCustom, true);

  const reset = await apiRequest(env, '/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ mediaLockerUrl: '' }),
  }, cookie);
  assert.equal(reset.status, 200);
  assert.deepEqual(reset.body, { mediaLockerUrl: DEFAULT_MEDIA_LOCKER_URL, mediaLockerUrlIsCustom: false });
  const publicReset = await apiRequest(env, '/api/public/content');
  assert.equal(publicReset.body.mediaLockerUrl, DEFAULT_MEDIA_LOCKER_URL);
});

test('website CMS API preserves same-origin bundled media paths and rejects protocol-relative tricks', async () => {
  const db = new FakeD1();
  const env = testEnv(db);
  const login = await apiRequest(env, '/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'local-admin', password: 'local-test-password-123' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';

  const relativeProfile = profile('relativecreator', {
    avatarUrl: '/media/relative/avatar.jpg',
    heroUrl: '/media/relative/hero.jpg',
    images: [media('relativecreator-001', {
      url: '/media/relative/photo.jpg',
      thumbnailUrl: '/media/relative/photo.jpg',
      sourceUrl: '/media/relative/photo-source.jpg',
    })],
    stats: { posts: 1, likes: 0, views: 0, followers: 0 },
  });
  const savedRelativeProfile = await apiRequest(env, '/api/admin/profiles/relativecreator', {
    method: 'PUT',
    body: JSON.stringify({ id: 'relativecreator', status: 'published', origin: 'cms', profile: relativeProfile }),
  }, cookie);
  assert.equal(savedRelativeProfile.status, 200, JSON.stringify(savedRelativeProfile.body));
  assert.equal(savedRelativeProfile.body.record.profile.avatarUrl, '/media/relative/avatar.jpg');
  assert.equal(savedRelativeProfile.body.record.profile.images[0].url, '/media/relative/photo.jpg');
  assert.equal(savedRelativeProfile.body.record.profile.images[0].sourceUrl, '/media/relative/photo-source.jpg');

  const builtinRecord: CmsProfileRecord = {
    id: 'ruri',
    status: 'published',
    origin: 'builtin',
    patch: {
      avatarUrl: '/media/ruri/avatar.jpg',
      heroUrl: '/media/ruri/hero.jpg',
    },
    mediaPatches: {
      'ruri-001': {
        url: '/media/ruri/ruri-001.jpg',
        thumbnailUrl: '/media/ruri/ruri-001.jpg',
        caption: 'Updated bundled media',
        sourceUrl: '/media/ruri/ruri-001-source.jpg',
      },
    },
    addedMedia: [media('ruri-999', {
      url: '/media/ruri/ruri-999.jpg',
      thumbnailUrl: '/media/ruri/ruri-999.jpg',
    })],
  };
  const savedBuiltin = await apiRequest(env, '/api/admin/profiles/ruri', {
    method: 'PUT',
    body: JSON.stringify(builtinRecord),
  }, cookie);
  assert.equal(savedBuiltin.status, 200, JSON.stringify(savedBuiltin.body));
  assert.equal(savedBuiltin.body.record.patch.avatarUrl, '/media/ruri/avatar.jpg');
  assert.equal(savedBuiltin.body.record.mediaPatches['ruri-001'].url, '/media/ruri/ruri-001.jpg');
  assert.equal(savedBuiltin.body.record.addedMedia[0].thumbnailUrl, '/media/ruri/ruri-999.jpg');

  const localAdvert = await apiRequest(env, '/api/admin/adverts/local-asset-advert', {
    method: 'PUT',
    body: JSON.stringify({
      id: 'local-asset-advert',
      title: 'Local asset advert',
      kind: 'managed',
      placement: 'sidebar',
      status: 'active',
      priority: 5,
      imageUrl: '/og-image.png',
      destinationUrl: '/profile/relativecreator/',
    }),
  }, cookie);
  assert.equal(localAdvert.status, 200, JSON.stringify(localAdvert.body));
  assert.equal(localAdvert.body.advert.imageUrl, '/og-image.png');
  assert.equal(localAdvert.body.advert.destinationUrl, '/profile/relativecreator/');

  for (const unsafeUrl of ['//evil.example/photo.jpg', '/\\evil.example/photo.jpg']) {
    const unsafeRecord = structuredClone(builtinRecord);
    unsafeRecord.mediaPatches = { 'ruri-001': { url: unsafeUrl } };
    const rejected = await apiRequest(env, '/api/admin/profiles/ruri', {
      method: 'PUT',
      body: JSON.stringify(unsafeRecord),
    }, cookie);
    assert.equal(rejected.status, 400, `${unsafeUrl}: ${JSON.stringify(rejected.body)}`);
  }
});

test('renamed placeholder profile slugs 301 to their handle slugs', async () => {
  const env = testEnv(new FakeD1());
  const expected: Record<string, string> = {
    fansly_star: 'calistamelissa',
    'profile-1': 'zara_sky',
    'profile-2': 'lunaray_x',
    'profile-3': 'pixel_vixen',
  };
  for (const [oldId, newId] of Object.entries(expected)) {
    for (const suffix of ['', '/']) {
      const response = await handleProfileRequest({
        env,
        params: { id: oldId },
        request: new Request(`https://fans.amateurbae.com/profile/${oldId}${suffix}`),
      } as any);
      assert.equal(response.status, 301, `${oldId}${suffix} must permanently redirect`);
      assert.equal(
        response.headers.get('location'),
        `https://fans.amateurbae.com/profile/${newId}/`,
      );
    }
  }
});

test('D1-only profile route fetches the canonical root shell instead of an empty /index.html redirect', async () => {
  const db = new FakeD1();
  const cmsProfile = profile('testcreator');
  db.profiles.set('testcreator', {
    id: 'testcreator',
    status: 'published',
    origin: 'cms',
    record_json: JSON.stringify({ id: 'testcreator', status: 'published', origin: 'cms', profile: cmsProfile }),
    created_at: '2026-10-31T00:00:00.000Z',
    updated_at: '2026-10-31T00:00:00.000Z',
  });

  const env: SiteCmsEnv = {
    ...testEnv(db),
    ASSETS: {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === '/index.html') return new Response(null, { status: 308, headers: { location: '/' } });
        if (path === '/') {
          return new Response(
            '<!doctype html><html><head><title>FansLeak</title><meta name="description" content="Home" /><link rel="canonical" href="http://127.0.0.1:8788/" /><meta property="og:image" content="https://example.com/og.jpg" /></head><body><div id="root"></div></body></html>',
            { headers: { 'content-type': 'text/html' } },
          );
        }
        if (path === '/404') return new Response('<h1>Missing</h1>', { status: 200, headers: { 'content-type': 'text/html' } });
        return new Response('<h1>Missing</h1>', { status: 404, headers: { 'content-type': 'text/html' } });
      },
    },
  };

  const response = await handleProfileRequest({
    env,
    params: { id: 'testcreator' },
    request: new Request('http://127.0.0.1:8788/profile/testcreator/'),
  } as any);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /<div id="root"><\/div>/);
  assert.match(html, /Test Creator \(@testcreator\) — FA/);
  assert.match(html, /http:\/\/127\.0\.0\.1:8788\/profile\/testcreator\//);

  const row = db.profiles.get('testcreator');
  assert.ok(row);
  row.status = 'hidden';
  row.record_json = JSON.stringify({ ...JSON.parse(row.record_json), status: 'hidden' });
  const hidden = await handleProfileRequest({
    env,
    params: { id: 'testcreator' },
    request: new Request('http://127.0.0.1:8788/profile/testcreator/'),
  } as any);
  assert.equal(hidden.status, 404);
  assert.equal(hidden.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(await hidden.text(), /Missing/);
});
test('nothing the operator supplies is silently discarded', () => {
  const validateSource = fs.readFileSync(
    path.join(process.cwd(), 'functions', 'api', '[[path]].ts'),
    'utf8',
  );

  /* The silent-drop pattern.
     `...(valid ? {field} : {})` deleted any value that failed validation while
     returning 200, so the operator lost the tag and was told the save worked.
     Supplied-but-invalid values must throw instead. */
  assert.match(
    validateSource,
    /These fields could not be saved as supplied, and were not saved at all/,
    'invalid supplied values must fail the request, not be dropped',
  );
  assert.match(
    validateSource,
    /if \(rejected\.length\) \{\s*throw new HttpError/,
    'a rejected field must throw',
  );

  /* The bare-URL promotion must not blank the code it just moved. */
  assert.doesNotMatch(
    validateSource,
    /raw = \{ \.\.\.raw, scriptUrl: loneUrl, code: '' \}/,
    'promotion must not clear the pasted code',
  );

  /* The save diagnostic must read the row back from the database. `|| advert`
     substituted the in-memory value, so a write that persisted nothing was
     reported as "stored intact". */
  assert.match(validateSource, /const reloaded = \(await loadCmsAdverts\(env\)\)\.find/, 'must re-read the row');
  assert.match(validateSource, /storedCodeLength: persistedCodeLength/, 'audit must report the persisted length');
  assert.doesNotMatch(
    validateSource,
    /storedCodeLength: \(advert\.code \|\| ''\)\.trim\(\)\.length/,
    'audit must not report the in-memory length as stored',
  );
  assert.match(validateSource, /tag_not_persisted/, 'a write that drops the tag must fail loudly');
});
test('the tag is stored in its own column, not only inside the JSON blob', () => {
  const cmsSource = fs.readFileSync(path.join(process.cwd(), 'functions', '_lib', 'siteCms.ts'), 'utf8');
  const routeSource = fs.readFileSync(path.join(process.cwd(), 'functions', 'api', '[[path]].ts'), 'utf8');

  /* The operator's own popunder tag, character for character. This is 102
     characters, which is exactly what the save audit reported receiving while the
     row came back holding "". */
  const tag = '<script data-cfasync="false" src="https://brijmohan.org/14/2071472ba3297735272277f0049aa693"></script>';
  assert.equal(tag.length, 102);

  // The write must carry the tag in a dedicated TEXT column...
  assert.match(routeSource, /INSERT INTO cms_adverts\([^)]*advert_json,code,script_url\)/, 'write must include the dedicated columns');
  assert.match(routeSource, /code=excluded\.code/, 'upsert must update the dedicated code column');
  // ...and the read must prefer it over the parsed JSON.
  assert.match(cmsSource, /const code = typeof row\.code === 'string' && row\.code\.trim\(\) \? row\.code : advert\.code/,
    'the dedicated column must win over advert_json');

  // Simulate the row lifecycle the loader implements.
  const load = (row: { code: string | null; script_url: string | null; advert_json: string }) => {
    const advert = JSON.parse(row.advert_json || '{}') as { code?: string; scriptUrl?: string };
    const code = typeof row.code === 'string' && row.code.trim() ? row.code : advert.code;
    const scriptUrl = typeof row.script_url === 'string' && row.script_url.trim() ? row.script_url : advert.scriptUrl;
    return { ...advert, ...(code ? { code } : {}), ...(scriptUrl ? { scriptUrl } : {}) };
  };

  // New rows: the column carries it even when the JSON lost it.
  const fromColumn = load({ code: tag, script_url: null, advert_json: JSON.stringify({ code: '\n' }) });
  assert.equal(fromColumn.code, tag, 'a tag in the column must survive a JSON blob that lost it');

  // Old rows: still readable through the fallback.
  const fromJson = load({ code: null, script_url: null, advert_json: JSON.stringify({ code: tag }) });
  assert.equal(fromJson.code, tag, 'pre-existing rows must still load');
});


/* ---------------------------------------------------------------------------
   IndexNow
   ---------------------------------------------------------------------------
   The protocol is easy to get wrong in ways nothing notices: a key file that
   does not match the key in the request, a submission that includes the key
   file itself, or a save that fails because a search engine was unreachable.
   These tests pin the three rules that matter.
--------------------------------------------------------------------------- */

test('the IndexNow key file is served at the site root and holds exactly the key', async () => {
  const { INDEXNOW_KEY, indexNowKeyPath } = await import('../functions/_lib/indexNow.ts');
  // A key is 8-128 hex characters by the spec; ours is 32.
  assert.match(INDEXNOW_KEY, /^[0-9a-f]{32}$/);
  assert.equal(indexNowKeyPath(), `/${INDEXNOW_KEY}.txt`);

  const file = path.join(process.cwd(), 'public', `${INDEXNOW_KEY}.txt`);
  assert.ok(fs.existsSync(file), `${file} must exist so /${INDEXNOW_KEY}.txt resolves at the site root`);
  // Exactly the key, and a trailing newline: the file is a text file, and the
  // engines ignore surrounding whitespace but reject an embedded explanation.
  assert.equal(fs.readFileSync(file, 'utf8').trim(), INDEXNOW_KEY);

  const headers = fs.readFileSync(path.join(process.cwd(), 'public', '_headers'), 'utf8');
  // Blocks are separated by a blank line; a block may open with a comment.
  const block = headers.split(/\n\s*\n/).find(section =>
    section.split('\n').some(line => line.trim() === `/${INDEXNOW_KEY}.txt`));
  assert.ok(block, 'the key file needs a _headers entry so it is served as text/plain and not cached');
  assert.match(block!, /Content-Type: text\/plain/i);
});

test('submitIndexNow posts the documented body and stays inside the site host', async () => {
  const { submitIndexNow, INDEXNOW_KEY } = await import('../functions/_lib/indexNow.ts');
  const calls: { url: string; init: any }[] = [];
  const fakeFetch = (async (url: string, init: any) => {
    calls.push({ url, init });
    return new Response('', { status: 200 });
  }) as unknown as typeof fetch;

  const outcome = await submitIndexNow(
    'https://fans.amateurbae.com',
    ['/profile/kittyxkum/', '/profile/kittyxkum/', 'https://evil.example/phish', '/c6a4732b67ba8f252f4c5b84c498d139.txt'],
    { fetchImpl: fakeFetch },
  );

  assert.equal(outcome.ok, true);
  assert.equal(outcome.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.indexnow.org/indexnow');
  assert.equal(calls[0].init.method, 'POST');
  assert.match(calls[0].init.headers['content-type'], /application\/json/);

  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.host, 'fans.amateurbae.com');
  assert.equal(body.key, INDEXNOW_KEY);
  assert.equal(body.keyLocation, `https://fans.amateurbae.com/${INDEXNOW_KEY}.txt`);
  // Duplicates collapse, and a foreign host never reaches the endpoint - the
  // endpoint would answer 422 for it, but a submission naming someone else's
  // domain is the site's problem, not theirs.
  assert.deepEqual(body.urlList, ['https://fans.amateurbae.com/profile/kittyxkum/']);
});

test('a rejected or unreachable IndexNow call is reported, not thrown', async () => {
  const { submitIndexNow } = await import('../functions/_lib/indexNow.ts');

  for (const status of [400, 403, 422, 429]) {
    const outcome = await submitIndexNow('https://fans.amateurbae.com', ['/profile/x/'], {
      fetchImpl: (async () => new Response('', { status })) as unknown as typeof fetch,
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, status);
  }

  const down = await submitIndexNow('https://fans.amateurbae.com', ['/profile/x/'], {
    fetchImpl: (async () => { throw new Error('network down'); }) as unknown as typeof fetch,
  });
  assert.equal(down.ok, false);
  assert.equal(down.status, 0);
  assert.match(down.error || '', /network down/);

  const empty = await submitIndexNow('https://fans.amateurbae.com', ['https://other.example/x']);
  assert.equal(empty.ok, false);
  assert.equal(empty.submitted, 0);
});

test('saving a profile tells IndexNow about its page without failing the save', async () => {
  const db = new FakeD1();
  const env = testEnv(db);
  const login = await apiRequest(env, '/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'local-admin', password: 'local-test-password-123' }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';

  const submitted: any[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).includes('indexnow')) {
      submitted.push(JSON.parse(init.body));
      return new Response('', { status: 200 });
    }
    // The save itself must not depend on any other outbound call.
    return new Response('', { status: 200 });
  }) as unknown as typeof fetch;

  try {
    const record: CmsProfileRecord = {
      id: 'indexnowtest',
      status: 'published',
      origin: 'cms',
      profile: profile('indexnowtest'),
    };
    const saved = await apiRequest(env, '/api/admin/profiles/indexnowtest', {
      method: 'PUT',
      body: JSON.stringify(record),
    }, cookie);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));

    assert.equal(submitted.length, 1, 'one save should submit one URL');
    assert.deepEqual(submitted[0].urlList, ['http://127.0.0.1:8788/profile/indexnowtest/']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a profile save succeeds even when IndexNow is down', async () => {
  const db = new FakeD1();
  const env = testEnv(db);
  const login = await apiRequest(env, '/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'local-admin', password: 'local-test-password-123' }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    if (String(url).includes('indexnow')) throw new Error('indexnow unreachable');
    return new Response('', { status: 200 });
  }) as unknown as typeof fetch;

  try {
    const record: CmsProfileRecord = {
      id: 'indexnowdown',
      status: 'published',
      origin: 'cms',
      profile: profile('indexnowdown'),
    };
    const saved = await apiRequest(env, '/api/admin/profiles/indexnowdown', {
      method: 'PUT',
      body: JSON.stringify(record),
    }, cookie);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.record.profile.name, 'Test Creator');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('the admin IndexNow endpoint is admin-only and reports the endpoint status', async () => {
  const db = new FakeD1();
  const env = testEnv(db);

  const anonymous = await apiRequest(env, '/api/admin/indexnow', {
    method: 'POST',
    body: JSON.stringify({ scope: 'sitemap' }),
  });
  assert.equal(anonymous.status, 401);

  const login = await apiRequest(env, '/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'local-admin', password: 'local-test-password-123' }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', { status: 200 })) as unknown as typeof fetch;
  try {
    const sitemap = await apiRequest(env, '/api/admin/indexnow', {
      method: 'POST',
      body: JSON.stringify({ scope: 'sitemap' }),
    }, cookie);
    assert.equal(sitemap.status, 200);
    assert.equal(sitemap.body.submitted, 1);
    assert.match(sitemap.body.keyLocation, /\/[0-9a-f]{32}\.txt$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/* ---------------------------------------------------------------------------
   CMS profile prerendering + sitemap image entries
   ---------------------------------------------------------------------------
   Repo profiles are prerendered at build time; CMS profiles exist only in
   D1. Before this fix they were served the homepage shell with its generic
   directory block as the body and appended to the sitemap as bare URLs
   with no image entries, so they read as thin homepage duplicates.
--------------------------------------------------------------------------- */

function cmsShell(): string {
  return '<!doctype html><html><head><title>FA — Browse Creator Profiles</title>'
    + '<meta name="description" content="Browse creator profiles on FA" />'
    + '<meta name="robots" content="index, follow" />'
    + '<link rel="canonical" href="http://127.0.0.1:8788/" />'
    + '<meta property="og:type" content="website" />'
    + '<meta property="og:url" content="http://127.0.0.1:8788/" />'
    + '<meta property="og:title" content="FA — Browse Creator Profiles" />'
    + '<meta property="og:description" content="Browse creator profiles on FA" />'
    + '<meta property="og:image" content="https://example.com/og.jpg" />'
    + '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Homepage directory"}</script>'
    + '</head><body><div id="root"></div><script type="module" src="/assets/index.js"></script>'
    + '<style>.prerender-content{display:block}</style>'
    + '<div class="prerender-content" data-prerender><div><h1>Creator profiles, galleries &amp; free previews</h1>'
    + '<p>FA lists <strong>131</strong> creator profiles with their public details.</p><div><p>All creators</p></div></div></div>'
    + '</body></html>';
}

function cmsEnvWith(db: FakeD1, sitemapXml = ''): SiteCmsEnv {
  return {
    ...testEnv(db),
    ASSETS: {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === '/') return new Response(cmsShell(), { headers: { 'content-type': 'text/html' } });
        if (path === '/sitemap.xml') {
          return new Response(sitemapXml, { headers: { 'content-type': 'application/xml' } });
        }
        if (path === '/404') return new Response('<h1>Missing</h1>', { status: 200, headers: { 'content-type': 'text/html' } });
        return new Response('<h1>Missing</h1>', { status: 404, headers: { 'content-type': 'text/html' } });
      },
    },
  };
}

function seedCmsProfile(db: FakeD1, record: CmsProfileRecord): void {
  db.profiles.set(record.id, {
    id: record.id,
    status: record.status,
    origin: record.origin,
    record_json: JSON.stringify(record),
    created_at: '2026-12-16T00:00:00.000Z',
    updated_at: '2026-12-16T00:00:00.000Z',
  });
}

test('published CMS profile renders profile-specific body, gallery and JSON-LD instead of the homepage shell copy', async () => {
  const db = new FakeD1();
  const images = [
    ...Array.from({ length: 30 }, (_, i) => media(`cmscreator-${String(i + 1).padStart(3, '0')}`)),
    media('cmscreator-hidden', { isVisible: false }),
    media('cmscreator-video', { mediaType: 'video', url: 'https://example.com/clip.mp4', thumbnailUrl: 'https://example.com/clip.mp4' }),
    media('cmscreator-mp4thumb', { thumbnailUrl: 'https://example.com/thumb.mp4' }),
  ];
  seedCmsProfile(db, {
    id: 'cmscreator',
    status: 'published',
    origin: 'cms',
    profile: profile('cmscreator', {
      name: 'CMS Creator',
      handle: '@cmscreator',
      bio: 'A CMS-only creator bio that Google should read.',
      category: 'Cosplay',
      images,
    }),
  });

  const response = await handleProfileRequest({
    env: cmsEnvWith(db),
    params: { id: 'cmscreator' },
    request: new Request('http://127.0.0.1:8788/profile/cmscreator/'),
  } as any);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-robots-tag'), 'index, follow');
  // React mount and module script survive; the generic homepage copy does not.
  assert.match(html, /<div id="root"><\/div>/);
  assert.match(html, /<script type="module" src="\/assets\/index\.js"><\/script>/);
  assert.doesNotMatch(html, /Creator profiles, galleries/);
  assert.doesNotMatch(html, /lists <strong>131<\/strong> creator profiles/);
  assert.doesNotMatch(html, /Homepage directory/);
  // Profile-specific body: H1, handle, category, bio, avatar, gallery count.
  assert.match(html, /<h1>CMS Creator<\/h1>/);
  assert.match(html, /@cmscreator · Cosplay/);
  assert.match(html, /A CMS-only creator bio that Google should read\./);
  assert.match(html, /alt="CMS Creator profile picture on FA"/);
  assert.match(html, /<dt>Gallery previews<\/dt><dd>32<\/dd>/);
  // Gallery: first 24 visible image-type items as real imgs with caption alt.
  const galleryImgs = html.match(/gallery preview|Caption cmscreator-/g) || [];
  assert.ok(galleryImgs.length >= 24, 'gallery alt text present');
  assert.equal((html.match(/width="300" height="300"/g) || []).length, 24, 'gallery capped at 24');
  assert.match(html, /alt="Caption cmscreator-001 — CMS Creator on FA"/);
  assert.doesNotMatch(html, /cmscreator-hidden/);
  assert.doesNotMatch(html, /clip\.mp4/);
  assert.doesNotMatch(html, /thumb\.mp4/);
  // Canonical, robots and social tags describe this profile, once each.
  assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
  assert.match(html, /<link rel="canonical" href="http:\/\/127\.0\.0\.1:8788\/profile\/cmscreator\/" \/>/);
  assert.equal((html.match(/name="robots"/g) || []).length, 1);
  assert.match(html, /<meta name="robots" content="index, follow/);
  assert.match(html, /<meta property="og:type" content="profile" \/>/);
  assert.match(html, /<meta property="og:url" content="http:\/\/127\.0\.0\.1:8788\/profile\/cmscreator\/" \/>/);
  // JSON-LD: ProfilePage + ImageGallery of ImageObjects for the same 24.
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ld, 'JSON-LD present');
  const structured = JSON.parse(ld[1]);
  assert.deepEqual(structured.map((item: any) => item['@type']), ['ProfilePage', 'BreadcrumbList', 'ImageGallery']);
  assert.equal(structured[0].mainEntity.name, 'CMS Creator');
  assert.equal(structured[0].mainEntity.alternateName, '@cmscreator');
  assert.equal(structured[2].numberOfItems, 24);
  assert.equal(structured[2].image[0]['@type'], 'ImageObject');
  assert.equal(structured[2].image[0].contentUrl, 'https://example.com/cmscreator-001.jpg');
});

test('hidden, deleted and invisible CMS profiles still 404 with noindex', async () => {
  for (const status of ['hidden', 'deleted'] as const) {
    const db = new FakeD1();
    seedCmsProfile(db, { id: 'gone', status, origin: 'cms', profile: profile('gone') });
    const response = await handleProfileRequest({
      env: cmsEnvWith(db),
      params: { id: 'gone' },
      request: new Request('http://127.0.0.1:8788/profile/gone/'),
    } as any);
    assert.equal(response.status, 404, status);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
  }

  const db = new FakeD1();
  seedCmsProfile(db, {
    id: 'invisible',
    status: 'published',
    origin: 'cms',
    profile: profile('invisible', { isVisible: false }),
  });
  const response = await handleProfileRequest({
    env: cmsEnvWith(db),
    params: { id: 'invisible' },
    request: new Request('http://127.0.0.1:8788/profile/invisible/'),
  } as any);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('sitemap adds CMS image entries, caps at 24, skips video/hidden media and never duplicates a URL', async () => {
  const { onRequest: handleSitemapRequest } = await import('../functions/sitemap.xml.ts');
  const db = new FakeD1();
  const images = [
    ...Array.from({ length: 30 }, (_, i) => media(`cmscreator-${String(i + 1).padStart(3, '0')}`)),
    media('cmscreator-hidden', { isVisible: false }),
    media('cmscreator-video', { mediaType: 'video', thumbnailUrl: 'https://example.com/clip.mp4' }),
    media('cmscreator-mp4thumb', { thumbnailUrl: 'https://example.com/thumb.mp4' }),
    media('cmscreator-nothumb', { thumbnailUrl: '' }),
  ];
  seedCmsProfile(db, {
    id: 'cmscreator',
    status: 'published',
    origin: 'cms',
    profile: profile('cmscreator', { name: 'CMS Creator', images }),
  });
  seedCmsProfile(db, { id: 'hiddenone', status: 'hidden', origin: 'cms', profile: profile('hiddenone') });
  seedCmsProfile(db, {
    id: 'invisible',
    status: 'published',
    origin: 'cms',
    profile: profile('invisible', { isVisible: false }),
  });

  const staticSitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>http://127.0.0.1:8788/</loc>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>http://127.0.0.1:8788/profile/hiddenone/</loc>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>http://127.0.0.1:8788/profile/invisible/</loc>
    <priority>0.8</priority>
  </url>
</urlset>
`;
  const response = await handleSitemapRequest({
    env: cmsEnvWith(db, staticSitemap),
    request: new Request('http://127.0.0.1:8788/sitemap.xml'),
  } as any);
  const xml = await response.text();
  assert.equal(response.status, 200);
  assert.equal((xml.match(/<loc>http:\/\/127\.0\.0\.1:8788\/profile\/cmscreator\/<\/loc>/g) || []).length, 1);
  assert.equal((xml.match(/<image:image>/g) || []).length, 24, 'image entries capped at 24');
  assert.match(xml, /<image:loc>https:\/\/example\.com\/cmscreator-001\.jpg<\/image:loc>/);
  assert.match(xml, /<image:title>Caption cmscreator-001 — CMS Creator<\/image:title>/);
  assert.doesNotMatch(xml, /cmscreator-hidden|clip\.mp4|thumb\.mp4|cmscreator-nothumb/);
  assert.doesNotMatch(xml, /profile\/hiddenone\//);
  assert.doesNotMatch(xml, /profile\/invisible\//);

  // An existing bare entry for the same URL gains images in place, once.
  const bareSitemap = staticSitemap.replace('</urlset>', `  <url>
    <loc>http://127.0.0.1:8788/profile/cmscreator/</loc>
    <priority>0.6</priority>
  </url>
</urlset>`);
  const second = await handleSitemapRequest({
    env: cmsEnvWith(db, bareSitemap),
    request: new Request('http://127.0.0.1:8788/sitemap.xml'),
  } as any);
  const secondXml = await second.text();
  assert.equal((secondXml.match(/<loc>http:\/\/127\.0\.0\.1:8788\/profile\/cmscreator\/<\/loc>/g) || []).length, 1);
  assert.equal((secondXml.match(/<image:image>/g) || []).length, 24);
});

test('CMS gallery emits a video poster, never the video file, and de-duplicates', async () => {
  const { cmsGalleryImages, cmsSitemapImageEntries } = await import('../functions/_lib/cmsProfileSeo');
  const creator = profile('postercreator', {
    name: 'Poster Creator',
    images: [
      media('poster-video', {
        mediaType: 'video',
        url: 'https://example.com/clip.mp4',
        thumbnailUrl: 'https://example.com/clip-poster.jpg',
      }),
      media('poster-video-no-poster', {
        mediaType: 'video',
        url: 'https://example.com/raw.mp4',
        thumbnailUrl: 'https://example.com/raw.mp4',
      }),
      media('poster-duplicate', { thumbnailUrl: 'https://example.com/clip-poster.jpg' }),
      media('poster-hidden', { isVisible: false }),
    ],
  });
  assert.deepEqual(
    cmsGalleryImages(creator).map(image => image.thumbnailUrl),
    ['https://example.com/clip-poster.jpg'],
  );
  const entries = cmsSitemapImageEntries(creator);
  assert.equal((entries.match(/<image:image>/g) || []).length, 1);
  assert.match(entries, /clip-poster\.jpg/);
  assert.doesNotMatch(entries, /\.mp4/);
});
