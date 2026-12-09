import assert from 'node:assert/strict';
import test from 'node:test';
import { assessDump, CRITICAL_TABLES, summarizeDump } from '../scripts/restore-contact-bot.mjs';

// A `wrangler d1 export` dump is the only copy of orders/customers once an old
// Cloudflare account is deleted, so the checker that gates deletion gets tests.

const fullDump = `
CREATE TABLE IF NOT EXISTS "contact_requests" (id INTEGER PRIMARY KEY, note TEXT);
CREATE TABLE IF NOT EXISTS "service_orders" (id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS "payment_receipt_submissions" (id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS "creator_contacts" (id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS "delivery_drafts" (id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS "user_language_preferences" (id INTEGER PRIMARY KEY);
INSERT INTO "contact_requests" VALUES(1,'a');
INSERT INTO "contact_requests" VALUES(2,'b');
INSERT INTO "service_orders" VALUES(9);
INSERT INTO "payment_receipt_submissions" VALUES(3);
INSERT INTO "creator_contacts" VALUES(4);
INSERT INTO "delivery_drafts" VALUES(5);
INSERT INTO "user_language_preferences" VALUES(6);
`;

test('summarizeDump counts INSERT statements per table regardless of quoting', () => {
  const summary = summarizeDump(fullDump);
  const byTable = new Map(summary.tables.map((t) => [t.table, t.statements]));
  assert.equal(byTable.get('contact_requests'), 2);
  assert.equal(byTable.get('service_orders'), 1);
  assert.equal(summary.totalStatements, 7);
  assert.ok(summary.bytes > 0);
});

test('summarizeDump handles named columns, backticks and no quotes', () => {
  const summary = summarizeDump(`
INSERT INTO contact_requests (id) VALUES (1);
INSERT INTO \`service_orders\` (id) VALUES (2);
insert into "creator_contacts" (id) values (3);
INSERT OR REPLACE INTO delivery_drafts VALUES (4);
`);
  const byTable = new Map(summary.tables.map((t) => [t.table, t.statements]));
  assert.equal(byTable.get('contact_requests'), 1);
  assert.equal(byTable.get('service_orders'), 1);
  assert.equal(byTable.get('creator_contacts'), 1);
  assert.equal(summary.totalStatements, 3, 'INSERT OR REPLACE is not counted as a plain INSERT');
});

test('a complete dump passes', () => {
  assert.deepEqual(assessDump('fansleak-contact-requests.sql', summarizeDump(fullDump)), []);
});

test('an empty dump is rejected — the classic silent failure', () => {
  const problems = assessDump('fansleak-contact-requests.sql', summarizeDump(''));
  assert.ok(problems.some((p) => /empty/.test(p)));
});

test('a dump with schema but no data is rejected', () => {
  const schemaOnly = 'CREATE TABLE "contact_requests" (id INTEGER);';
  const problems = assessDump('fansleak-contact-requests.sql', summarizeDump(schemaOnly));
  assert.ok(problems.some((p) => /no INSERT statements/.test(p)));
});

test('a dump missing a critical table is rejected', () => {
  const partial = fullDump.replace(/INSERT INTO "creator_contacts" VALUES\(4\);\n/, '');
  const problems = assessDump('fansleak-contact-requests.sql', summarizeDump(partial));
  assert.ok(problems.some((p) => p.includes('creator_contacts')), 'creator_contacts must be present');
});

test('every critical table is a real table name from the bot schema', () => {
  assert.deepEqual(CRITICAL_TABLES, [
    'contact_requests',
    'service_orders',
    'payment_receipt_submissions',
    'creator_contacts',
    'delivery_drafts',
    'user_language_preferences',
  ]);
});
