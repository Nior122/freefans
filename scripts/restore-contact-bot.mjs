#!/usr/bin/env node
/**
 * Verify a `wrangler d1 export` dump before you delete an old Cloudflare account.
 *
 * Deleting an account destroys every D1 database on it. This script is read-only:
 * it never talks to Cloudflare and never runs wrangler. It answers one question —
 * "does this dump really contain my orders/customers/receipts, or is it empty?"
 * — because a dump that looks fine but has zero rows is the usual way this goes
 * wrong.
 *
 * Usage:
 *   node scripts/restore-contact-bot.mjs --dir ~/fansleak-backup
 *   node scripts/restore-contact-bot.mjs --dir <dir> --json
 */
import fs from 'node:fs';
import path from 'node:path';

/** Tables that hold data you cannot rebuild from code. */
export const CRITICAL_TABLES = [
  'contact_requests',
  'service_orders',
  'payment_receipt_submissions',
  'creator_contacts',
  'delivery_drafts',
  'user_language_preferences',
];

export const EXPECTED_DUMPS = [
  { file: 'fansleak-contact-requests.sql', label: 'contact bot (orders, customers, receipts)' },
  { file: 'fansleak-site-cms.sql', label: 'website CMS (profiles, adverts, settings)' },
];

const IDENT = String.raw`(?:"([^"]+)"|'([^']+)'|` + '`([^`]+)`' + String.raw`|([A-Za-z_][\w$]*))`;

/**
 * Count INSERT statements per table in a D1 export.
 * Exported so the behaviour is covered by tests without touching the filesystem.
 */
export function summarizeDump(sql) {
  const perTable = new Map();
  const insertRe = new RegExp(String.raw`INSERT\s+INTO\s+` + IDENT, 'gi');
  for (const match of String(sql || '').matchAll(insertRe)) {
    const name = (match[1] || match[2] || match[3] || match[4] || '').trim();
    if (!name) continue;
    perTable.set(name, (perTable.get(name) || 0) + 1);
  }
  const tables = [...perTable.entries()]
    .map(([table, statements]) => ({ table, statements }))
    .sort((a, b) => a.table.localeCompare(b.table));
  const totalStatements = tables.reduce((sum, t) => sum + t.statements, 0);
  return { tables, totalStatements, bytes: Buffer.byteLength(String(sql || ''), 'utf8') };
}

/** Return the problems that make a dump unsafe to rely on. */
export function assessDump(file, summary) {
  const problems = [];
  if (!summary.bytes) problems.push(`${file} is empty`);
  if (!summary.totalStatements) problems.push(`${file} contains no INSERT statements`);
  const byTable = new Map(summary.tables.map((t) => [t.table, t.statements]));
  if (byTable.has('contact_requests')) {
    for (const table of CRITICAL_TABLES) {
      if (!byTable.has(table)) problems.push(`${file} has no rows for critical table "${table}"`);
    }
  }
  return problems;
}

function main(argv) {
  const dirArg = argv.indexOf('--dir');
  const asJson = argv.includes('--json');
  const dir = dirArg >= 0 ? argv[dirArg + 1] : '';
  if (!dir) {
    console.error('Usage: node scripts/restore-contact-bot.mjs --dir <backup-directory> [--json]');
    return 1;
  }

  const report = [];
  let failures = 0;

  for (const expected of EXPECTED_DUMPS) {
    const file = path.join(dir, expected.file);
    if (!fs.existsSync(file)) {
      report.push({ file: expected.file, label: expected.label, present: false, problems: ['missing'], summary: null });
      failures += 1;
      continue;
    }
    const summary = summarizeDump(fs.readFileSync(file, 'utf8'));
    const problems = assessDump(expected.file, summary);
    if (problems.length) failures += 1;
    report.push({ file: expected.file, label: expected.label, present: true, problems, summary });
  }

  if (asJson) {
    console.log(JSON.stringify({ ok: failures === 0, report }, null, 2));
    return failures === 0 ? 0 : 2;
  }

  for (const entry of report) {
    console.log(`\n== ${entry.file} — ${entry.label}`);
    if (!entry.present) {
      console.log('  MISSING: this dump was not found in that directory.');
      continue;
    }
    const { bytes, totalStatements, tables } = entry.summary;
    console.log(`  ${(bytes / 1024).toFixed(1)} KiB, ${totalStatements} INSERT statements, ${tables.length} tables`);
    for (const t of tables) console.log(`    ${t.table.padEnd(34)} ${t.statements}`);
    if (entry.problems.length) {
      console.log('  PROBLEMS:');
      for (const p of entry.problems) console.log(`    - ${p}`);
    } else {
      console.log('  OK: critical tables present.');
    }
  }

  console.log('\nBefore deleting the old account, also confirm:');
  console.log('  - a second copy of these dumps is stored elsewhere (not the same disk)');
  console.log('  - every bot secret value is recorded or regenerable (values cannot be read back)');
  console.log('  - account id, workers.dev subdomain and database ids are written down');
  console.log('  - the Telegram bot is offline from deletion until you restore + setWebhook');
  console.log('See website-cms/BACKUP-AND-RESTORE.md for the full checklist.\n');

  return failures === 0 ? 0 : 2;
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  process.exitCode = main(process.argv.slice(2));
}
