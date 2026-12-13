/**
 * Renders the Help, Terms and Privacy pages from `services/legalContent.json`.
 *
 * These pages have to exist in two places that cannot share React:
 *
 *   1. dist/<page>/index.html - written by scripts/prerender.mjs, and the first
 *      thing a crawler reads. Google indexes HTML, not the app.
 *   2. The React page at /help, /terms, /privacy - what a visitor navigates to.
 *
 * Rather than keeping two copies of the same legal text (which drift, and then
 * the page says something different from what the crawler saw), both are built
 * from one JSON file. This module is the prerender half.
 *
 * Markup support is deliberately tiny - **bold**, `code` and [text](url) - because
 * these are legal pages. Anything richer invites HTML injection into a document
 * that talks about liability.
 */
import { escapeHtml } from './site.mjs';
import { parseInline } from './inline-markup.mjs';
import { TELEGRAM_CHANNEL_HANDLE, TELEGRAM_CHANNEL_URL } from '../../services/telegramLinks.ts';
import { telegramButton } from './prerendered-content.mjs';

const html = escapeHtml;

/**
 * The one Telegram account removal requests go to.
 *
 * Duplicated across three documents by necessity - it appears in each - so it is
 * asserted to be consistent by tests/legal-pages.test.mjs, and rewritten here so
 * a changed handle cannot leave one document pointing at a dead account.
 *
 * Re-exported from services/telegramLinks.ts rather than typed again. This is now
 * the same account as the top-right button and the Subscribe button: there is one
 * Telegram destination on the site, and this file used to name a different one.
 */
export { TELEGRAM_CHANNEL_HANDLE as CONTACT_HANDLE, TELEGRAM_CHANNEL_URL as CONTACT_URL } from '../../services/telegramLinks.ts';

/**
 * Inline markup, rendered from the shared token list (scripts/lib/inline-markup.mjs).
 *
 * Escaping happens on text tokens only - every other token carries its payload as
 * data, so no document content can become a tag. The recursion into `strong` and
 * link labels mirrors exactly what components/LegalPages.tsx does, which is what
 * stopped the two renderers disagreeing.
 */
export function renderInline(rawText, config) {
  return renderTokens(parseInline(rawText, config));
}

/** @param {import('./inline-markup.mjs').Token[]} tokens */
export function renderTokens(tokens) {
  return tokens
    .map((token) => {
      if (token.type === 'strong') return `<strong>${renderTokens(token.children || [])}</strong>`;
      if (token.type === 'code') return `<code>${html(token.value)}</code>`;
      if (token.type === 'link') {
        const external = /^https:\/\/t\.me\//.test(token.url);
        const rel = external ? ' rel="noopener noreferrer"' : '';
        return `<a href="${html(token.url)}"${rel}>${renderTokens(token.children || [])}</a>`;
      }
      return html(token.value);
    })
    .join('');
}

/** A run of blocks from one JSON section. */
function renderBlocks(blocks, config) {
  return blocks
    .map((block) => {
      if (block.type === 'h3') return `<h3>${renderInline(block.text, config)}</h3>`;
      if (block.type === 'ul') {
        const items = block.items
          .map((item) => `<li>${renderInline(item, config)}</li>`)
          .join('\n            ');
        return `<ul>\n            ${items}\n          </ul>`;
      }
      if (block.type === 'callout') {
        // Used for the two statements that matter most: "we host nothing" and
        // "ask and we remove it". Kept visible rather than styled away.
        return `<div class="rounded-xl border border-red-900/40 bg-red-950/20 p-4">${renderInline(block.text, config)}</div>`;
      }
      return `<p>${renderInline(block.text, config)}</p>`;
    })
    .join('\n          ');
}

/**
 * Crawlable HTML for one document. Wrapped in `data-prerender` so the shell check
 * in scripts/check-seo.mjs can tell a rendered page from an empty React mount.
 */
export function legalContent(doc, config, siteName) {
  const sections = doc.sections
    .map(
      (section, index) => `<section aria-labelledby="s${index + 1}">
          <h2 id="s${index + 1}">${html(section.heading)}</h2>
          ${renderBlocks(section.blocks, config)}
        </section>`,
    )
    .join('\n        ');

  const otherPages = ['help', 'terms', 'privacy']
    .filter((slug) => slug !== doc.slug)
    .map((slug) => {
      const labels = { help: 'Help & Support', terms: 'Terms of Service', privacy: 'Privacy Policy' };
      return `<a href="/${slug}/">${html(labels[slug])}</a>`;
    })
    .join('\n        ');

  return `<div class="max-w-[720px] mx-auto px-4 py-6" data-prerender="legal">
      <nav aria-label="Primary">
        <a href="/">${html(siteName)}</a>
        <a href="/search/">Search</a>
        <a href="/hashtags/">Hashtags</a>
        <a href="/more/">More</a>
        ${telegramButton()}
      </nav>
      <header>
        <h1>${html(doc.title)}</h1>
        <p class="text-sm text-gray-400">${renderInline(doc.lede, config)}</p>
        <p class="text-sm text-gray-400">Effective date: ${html(config.effectiveDate)}. Contact: <a href="${TELEGRAM_CHANNEL_URL}" rel="noopener noreferrer">${html(TELEGRAM_CHANNEL_HANDLE)}</a> on Telegram.</p>
      </header>
      <main>
        ${sections}
      </main>
      <footer>
        <p class="text-sm text-gray-400">FA owns no image or video on this site. Media is linked from the services that publish it, and any of it will be removed on request to <a href="${TELEGRAM_CHANNEL_URL}" rel="noopener noreferrer">${html(TELEGRAM_CHANNEL_HANDLE)}</a> on Telegram.</p>
        <nav aria-label="Other policies">
        ${otherPages}
        </nav>
      </footer>
    </div>`;
}
