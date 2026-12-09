import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanCopy, sanitizeText } from '../scripts/lib/site.mjs';
import { displayName } from '../scripts/lib/prerendered-content.mjs';

/**
 * Every URL used to be served with an empty body:
 *
 *   <body><div id="root"></div></body>
 *
 * 46 characters of text, no heading, no internal links, identical on all 136
 * routes. Google ranks pages, not apps, so that alone made the site unrankable
 * regardless of how good its metadata was. These tests protect the two pieces of
 * logic that make the prerendered HTML trustworthy.
 */

test('a name that cannot be read falls back to handle, then id', () => {
  // ruri's stored name is mojibake plus a private-use glyph (U+E0A0), neither of
  // which survives cleaning. An empty <h1> is worse than the handle.
  assert.equal(displayName({ id: 'ruri', name: '銉儶馃拵', handle: '@ruri_diamond' }), 'ruri_diamond');
  assert.equal(displayName({ id: 'ruri', name: '\ue0a0', handle: '@ruri_diamond' }), 'ruri_diamond');
  assert.equal(displayName({ id: 'x', name: '', handle: '' }), 'x');
});

test('cleanCopy keeps readable text and drops only unreadable bytes', () => {
  assert.equal(cleanCopy('Hannah Owo'), 'Hannah Owo');
  // Emoji and punctuation are fine in visible copy; they are only a problem in
  // <title>/description length budgets, which sanitizeText still handles.
  assert.equal(cleanCopy('Your new addiction 🔥 | daily posts'), 'Your new addiction 🔥 | daily posts');
  // Invisible private-use glyphs would otherwise render as an empty heading.
  assert.equal(cleanCopy('\ue0a0'), '');
  assert.equal(cleanCopy('🔥🔥'), '');
  assert.equal(cleanCopy('   '), '');
});

test('cleanCopy truncates on a word boundary without cutting mid-word', () => {
  const long = 'Diamond Beauty Creator Sparkling like a diamond bringing you exclusive premium content with Japanese elegance';
  const cut = cleanCopy(long, 40);
  assert.ok(cut.length <= 40, `expected <= 40 chars, got ${cut.length}`);
  assert.ok(!/\s$/.test(cut), 'no trailing whitespace');
  assert.ok(long.startsWith(cut.replace(/…$/, '').trim()), 'kept text must be a prefix');
});

test('sanitizeText still strips non-ASCII for meta tag budgets', () => {
  // Meta descriptions are measured in bytes by some tools, and the mojibake in
  // the source data renders as tofu in search results.
  assert.equal(sanitizeText('Café 🔥 銉儶', 40), 'Caf');
  assert.ok(!/[^\x20-\x7E]/.test(sanitizeText('Café 🔥 銉儶', 40)));
});
