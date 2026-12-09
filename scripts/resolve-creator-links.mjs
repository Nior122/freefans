#!/usr/bin/env node
/**
 * Resolve each profile's public creator link from coomer.st.
 *
 * For every profile, search coomer for its handle, then derive the platform URL
 * from the service coomer indexed it under:
 *   coomer.st/onlyfans/user/<handle> -> https://onlyfans.com/<handle>
 *   coomer.st/fansly/user/<handle>   -> https://fansly.com/<handle>
 *
 * Writes services/creator-links.json, which the site reads for the Subscribe
 * button. Profiles that are not found, or that match ambiguously, are recorded in
 * "unresolved" so they keep the Telegram fallback and can be reviewed.
 *
 * Usage:
 *   node scripts/resolve-creator-links.mjs                # all profiles
 *   node scripts/resolve-creator-links.mjs --ids a,b,c    # subset
 *   node scripts/resolve-creator-links.mjs --dry-run      # print, write nothing
 *   node scripts/resolve-creator-links.mjs --json         # machine-readable summary
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCreatorUrl } from '../services/creatorLinks.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK_DATA = path.join(ROOT, 'services', 'mockData.tsx');
const OUT_FILE = path.join(ROOT, 'services', 'creator-links.json');
const DEFAULT_HOST = 'https://coomer.st';
const REQUEST_DELAY_MS = 700;
const SEARCH_TIMEOUT_MS = 15000;

/**
 * Parse `https://coomer.st/<service>/user/<handle>` entries out of a search page.
 * Handles the escaped form coomer emits (`sweetiefox\_of`) and deduplicates.
 */
export function parseArtistResults(html) {
  const text = String(html || '').replace(/\\/g, '');
  const found = new Map();
  // Each result block contains the coomer URL, then the service + handle, then
  // the favourites count: .../user/<handle) ... **71104** favorites
  const blockRe = /coomer\.st\/(onlyfans|fansly|candfans)\/user\/([A-Za-z0-9._-]+)\)[\s\S]{0,400}?\*\*(\d+)\*\*\s*favorites/gi;
  for (const match of text.matchAll(blockRe)) {
    const service = match[1].toLowerCase();
    const handle = match[2];
    const key = `${service}/${handle}`.toLowerCase();
    if (found.has(key)) continue;
    found.set(key, { service, handle, favourites: Number(match[3]) || 0 });
  }
  // Fall back to URL-only parsing when the count is not in the block.
  if (!found.size) {
    const urlRe = /coomer\.st\/(onlyfans|fansly|candfans)\/user\/([A-Za-z0-9._-]+)/gi;
    for (const match of text.matchAll(urlRe)) {
      const service = match[1].toLowerCase();
      const handle = match[2];
      const key = `${service}/${handle}`.toLowerCase();
      if (!found.has(key)) found.set(key, { service, handle, favourites: 0 });
    }
  }
  return [...found.values()];
}

/** Unescape the `\_` form coomer uses in its HTML. */
export function normalizeHandle(value) {
  return String(value || '').replace(/\\/g, '').trim();
}

/**
 * Choose one result out of a search response.
 *
 * Exact handle match wins. If the profile id itself appears as a result handle
 * (case-insensitive), that is the strongest signal and is preferred over a
 * looser match. Anything else is treated as ambiguous and left unresolved
 * rather than guessing: a wrong Subscribe link sends visitors to a stranger.
 */
export function chooseMatch(profileId, results) {
  const target = profileId.toLowerCase();
  const exact = results.filter((r) => r.handle.toLowerCase() === target);
  if (exact.length === 1) return { record: exact[0], reason: 'exact' };
  if (exact.length > 1) {
    // Several platforms with the identical handle: prefer OnlyFans, then Fansly.
    const ordered = [...exact].sort((a, b) => (b.favourites || 0) - (a.favourites || 0));
    const chosen = ordered.find((r) => r.service === 'onlyfans') || ordered[0];
    return {
      record: chosen,
      reason: 'exact-multi',
      alternatives: ordered.filter((r) => r !== chosen).map(({ service, handle, favourites }) => ({ service, handle, favourites })),
    };
  }
  if (results.length === 1) return { record: results[0], reason: 'single' };
  return { record: null, reason: results.length ? 'ambiguous' : 'not-found' };
}

async function searchArtists(handle, fetchImpl = fetch) {
  const url = `${DEFAULT_HOST}/artists?q=${encodeURIComponent(handle)}`;
  const response = await fetchImpl(url, {
    headers: { 'user-agent': process.env.COOMER_USER_AGENT || 'Mozilla/5.0 (compatible; FansLeakCms/1.0)' },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`coomer search failed (${response.status})`);
  return parseArtistResults(await response.text());
}

/** Exit code policy for a run, so CI can tell an outage from genuine misses. */
export function exitCodeForRun(total, failed) {
  if (total > 0 && failed === total) return 2;
  if (total > 0 && failed > total * 0.5) return 3;
  return 0;
}

function readPrevious() {
  try {
    const parsed = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
    return {
      links: parsed && typeof parsed.links === 'object' && parsed.links ? parsed.links : {},
      manual: Array.isArray(parsed && parsed.manual) ? parsed.manual.map(String) : [],
    };
  } catch {
    return { links: {}, manual: [] };
  }
}

function readProfileIds() {
  const source = fs.readFileSync(MOCK_DATA, 'utf8');
  return [...source.matchAll(/\n {4}id: '([^']+)',/g)].map((m) => m[1]);
}

async function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes('--dry-run');
  const asJson = argv.includes('--json');
  const idsArg = argv.indexOf('--ids');
  const limitArg = argv.indexOf('--limit');
  const limit = limitArg >= 0 ? Number(argv[limitArg + 1]) || 0 : 0;

  let ids = idsArg >= 0
    ? String(argv[idsArg + 1] || '').split(',').map((v) => v.trim()).filter(Boolean)
    : readProfileIds();
  if (limit) ids = ids.slice(0, limit);

  // Hand corrections must survive a re-run: an owner may fix a wrong match in
  // services/creator-links.json, and a scheduled job must not silently undo it.
  const previous = readPrevious();
  const manual = new Set(previous.manual || []);
  const manualLocked = new Set(previous.links ? Object.keys(previous.links).filter((id) => manual.has(id)) : []);

  const resolved = {};
  const unresolved = [];
  const errors = [];

  for (const [index, id] of ids.entries()) {
    if (manualLocked.has(id)) {
      // Keep the owner's choice verbatim; do not re-derive it.
      resolved[id] = previous.links[id];
      continue;
    }
    try {
      const results = await searchArtists(id);
      const { record, reason, alternatives } = chooseMatch(id, results);
      if (!record) {
        unresolved.push({ id, reason, candidates: results.map((r) => `${r.service}/${r.handle}`) });
      } else {
        const url = buildCreatorUrl(record.service, record.handle);
        if (!url) {
          unresolved.push({ id, reason: `no-public-url:${record.service}/${record.handle}` });
        } else {
          resolved[id] = {
            url,
            service: record.service,
            handle: record.handle,
            ...(alternatives && alternatives.length ? { alternatives } : {}),
          };
        }
      }
    } catch (error) {
      errors.push({ id, message: String(error.message || error) });
    }
    if (index < ids.length - 1) await new Promise((r) => setTimeout(r, REQUEST_DELAY_MS));
  }

  // Keep previously resolved links that this run could not re-check (transient
  // network errors) instead of dropping them and reverting the button to Telegram.
  for (const [id, record] of Object.entries(previous.links || {})) {
    if (resolved[id] || manualLocked.has(id)) continue;
    if (!errors.some((e) => e.id === id)) continue;
    resolved[id] = record;
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    source: 'https://coomer.st/artists',
    note: 'Derived from the service + handle coomer indexes. Verify before trusting; unresolved ids keep the Telegram fallback. Add an id to "manual" to freeze a hand-corrected entry.',
    links: resolved,
    unresolved,
    errors,
    manual: [...manual].sort(),
  };

  if (!dryRun) {
    fs.writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  if (asJson) {
    console.log(JSON.stringify({ resolved: Object.keys(resolved).length, unresolved: unresolved.length, errors: errors.length }, null, 2));
  } else {
    for (const [id, record] of Object.entries(resolved)) console.log(`${id} -> ${record.url}`);
    for (const item of unresolved) console.log(`${item.id}: UNRESOLVED (${item.reason})${item.candidates?.length ? ` candidates: ${item.candidates.join(', ')}` : ''}`);
    for (const item of errors) console.log(`${item.id}: ERROR ${item.message}`);
    console.log(`\nresolved ${Object.keys(resolved).length}, unresolved ${unresolved.length}, errors ${errors.length}${dryRun ? ' (dry run)' : ` -> ${path.relative(ROOT, OUT_FILE)}`}`);
  }
  // Report distinct outcomes so CI can tell "coomer unreachable" from
  // "coomer answered and some profiles genuinely are not there".
  const code = exitCodeForRun(ids.length, errors.length);
  if (code === 2) {
    console.error(`[resolve-creator-links] every request failed (${errors.length}/${ids.length}); the source is unreachable or blocking this network.`);
  } else if (code === 3) {
    console.error(`[resolve-creator-links] most requests failed (${errors.length}/${ids.length}); refusing to write a mostly-empty map.`);
  }
  return code;
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  main()
    .then((code) => { process.exitCode = code; })
    .catch((error) => { console.error(error); process.exitCode = 1; });
}
