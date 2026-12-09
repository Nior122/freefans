import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adminPanel = fs.readFileSync(path.join(ROOT, 'components', 'AdminPanel.tsx'), 'utf8');
const apiRoute = fs.readFileSync(path.join(ROOT, 'functions', 'api', '[[path]].ts'), 'utf8');
const siteCms = fs.readFileSync(path.join(ROOT, 'functions', '_lib', 'siteCms.ts'), 'utf8');

/** Return the source of the unauthenticated login screen. */
function loginScreenSource(source) {
  const start = source.indexOf('if (!session?.authenticated)');
  assert.notEqual(start, -1, 'login branch not found');
  const end = source.indexOf('const tabs: Array<{ id: AdminTab', start);
  assert.notEqual(end, -1, 'end of login branch not found');
  return source.slice(start, end);
}

// The login page is public. Copy on it is readable by anyone who guesses /admin,
// so it must not describe the stack, the storage, or the secret names.
test('the public admin login page does not describe the stack', () => {
  const login = loginScreenSource(adminPanel);
  for (const phrase of [
    'Secure server-side login',
    'profiles, scraping and adverts',
    'Forgot the old login',
    'no real old password',
    'Admin setup is incomplete',
  ]) {
    assert.ok(!login.includes(phrase), `login page still shows: ${phrase}`);
  }
});

test('the public admin login page does not name bindings or secrets', () => {
  const login = loginScreenSource(adminPanel);
  for (const identifier of ['SITE_DB', 'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'ADMIN_SESSION_SECRET', 'D1', 'Cloudflare Pages']) {
    assert.ok(!login.includes(identifier), `login page leaks "${identifier}"`);
  }
});

test('unauthenticated API errors do not disclose configuration names', () => {
  for (const [name, source] of [['api route', apiRoute], ['siteCms', siteCms]]) {
    assert.ok(!/is not configured\.\s*Bind/i.test(source), `${name} still explains how to configure it in an error`);
    assert.ok(!/not configured[\s\S]{0,80}SITE_DB/.test(source), `${name} mentions SITE_DB in an error message`);
  }
});

test('the setup instructions still exist behind the login', () => {
  // Removing public detail must not remove the owner's own documentation.
  assert.ok(adminPanel.includes('Cloudflare Pages setup order'), 'Setup & Secrets tab kept its instructions');
  assert.ok(adminPanel.includes('Variables and secrets to add'), 'Setup & Secrets tab kept the variable table');
  assert.ok(adminPanel.includes('Media locker URL'), 'locker URL control still present');
});
