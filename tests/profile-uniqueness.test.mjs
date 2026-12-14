import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { readProfiles } from '../scripts/lib/site.mjs';

const ROOT = new URL('..', import.meta.url);
// readProfiles(), not a regex over mockData.tsx: three profiles are referenced
// constants (MEENFOX_PROFILE...) and one id is double-quoted, so an
// `id: '...'` regex silently undercounts the bundle - which is how those
// profiles went missing from the sitemap, prerender and catalogue.
const ids = readProfiles().map((profile) => profile.id);

// A profile id is the public URL and the CMS key: two entries for one id means
// the second silently shadows the first (its media never renders) and the
// catalogue/sitemap stop agreeing with the profile count.
test('every bundled profile id is unique', () => {
  const seen = new Map();
  for (const id of ids) seen.set(id, (seen.get(id) || 0) + 1);
  const duplicates = [...seen].filter(([, count]) => count > 1);
  assert.deepEqual(duplicates, [], `duplicate profile ids: ${JSON.stringify(duplicates)}`);
});

test('the contact catalogue lists the same unique ids as the bundle', () => {
  const catalogue = JSON.parse(fs.readFileSync(new URL('public/contact-catalogue.json', ROOT), 'utf8'));
  const entries = Array.isArray(catalogue) ? catalogue : catalogue.profiles;
  const catalogueIds = entries.map((entry) => entry.id);
  assert.equal(new Set(catalogueIds).size, catalogueIds.length, 'catalogue has duplicate ids');
  assert.deepEqual([...catalogueIds].sort(), [...new Set(ids)].sort());
});
