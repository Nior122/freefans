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

const html = escapeHtml;

/**
 * The one Telegram handle removal requests go to.
 *
 * Duplicated across three documents by necessity - it appears in each - so it is
 * asserted to be consistent by tests/legal-pages.test.mjs, and rewritten here so
 * a changed handle cannot leave one document pointing at a dead account.
 */
export const CONTACT_HANDLE = '@dreamgirlteam';
export const CONTACT_URL = 'https://t.me/dreamgirlteam';

/** Replace {{PLACEHOLDERS}} from the JSON's top-level configuration. */
export function applyConfig(doc, config, text) {
  return text
    .replace(/\{\{GOVERNING_LAW\}\}/g, config.governingLaw)
    .replace(/\{\{OPERATOR\}\}/g, config.operator);
}

/**
 * Inline markup. Escapes first, then introduces tags, so nothing in the source
 * text can inject markup - and links are restricted to https URLs.
 */
export function renderInline(rawText, config) {
  let text = html(applyConfig(null, config, rawText));

  text = text.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, (_match, label, url) => {
    const external = /^https:\/\/t\.me\//.test(url);
    const rel = external ? ' rel="noopener noreferrer"' : '';
    return `<a href="${url}"${rel}>${label}</a>`;
  });
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/`([^`]+)`/g, '<code>$1</code>');
  return text;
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
      </nav>
      <header>
        <h1>${html(doc.title)}</h1>
        <p class="text-sm text-gray-400">${renderInline(doc.lede, config)}</p>
        <p class="text-sm text-gray-400">Effective date: ${html(config.effectiveDate)}. Contact: <a href="${CONTACT_URL}" rel="noopener noreferrer">${html(CONTACT_HANDLE)}</a> on Telegram.</p>
      </header>
      <main>
        ${sections}
      </main>
      <footer>
        <p class="text-sm text-gray-400">FA owns no image or video on this site. Media is linked from the services that publish it, and any of it will be removed on request to <a href="${CONTACT_URL}" rel="noopener noreferrer">${html(CONTACT_HANDLE)}</a> on Telegram.</p>
        <nav aria-label="Other policies">
        ${otherPages}
        </nav>
      </footer>
    </div>`;
}
