/**
 * Prose sections for the hub pages, rendered from services/siteCopy.json.
 *
 * Same arrangement as the legal pages, and for the same reason: the words have
 * to exist twice - as visible React content on screen, and inside the prerendered
 * HTML that a crawler reads - and two hand-written copies drift. One JSON file,
 * one renderer per target, no second copy of the text.
 *
 * Two things this deliberately does NOT do:
 *
 *  - It does not invent statistics. Claims about how galleries are paged and how
 *    many items are shown are asserted against the real components by
 *    tests/site-copy.test.mjs, so the copy cannot quietly describe a different
 *    site than the one that ships. {{COUNT}} is replaced with the live profile
 *    count at render time.
 *
 *  - It does not hide anything. This text is rendered visibly by the React pages
 *    (components/ContentSections.tsx). The prerendered copy is the crawler's
 *    snapshot of the same content, not a separate block of keyword text.
 */
import { escapeHtml } from './site.mjs';
import { parseInline } from './inline-markup.mjs';
import { renderTokens } from './legal-content.mjs';

/**
 * Fill {{COUNT}} and any other placeholders. Unknown placeholders are left alone
 * so a typo shows up in tests rather than silently rendering "undefined".
 */
export function fillCopy(text, values) {
  return String(text).replace(/\{\{([A-Z_]+)\}\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}

/**
 * Renders a document's prose to HTML. Supports the same minimal markup as the
 * legal pages (**bold**, `code`, [text](https://url)) via the shared token list,
 * so a heading or a link inside prose behaves the same everywhere.
 */
export function sectionContent(page, values, siteName = 'FA') {
  const sections = (page.sections || [])
    .map(
      (section, index) => `<section aria-labelledby="sec-${index + 1}">
        <h2 id="sec-${index + 1}">${escapeHtml(section.heading)}</h2>
        ${section.blocks.map((block) => renderBlock(block, values)).join('\n        ')}
      </section>`,
    )
    .join('\n      ');

  /**
   * This prose block's heading is an <h2>, not an <h1>.
   *
   * Every page that uses it already has its own <h1> - the directory heading on
   * the homepage, "Search creator profiles", "Help & Support" and so on - so an
   * <h1> here gave those pages two. React's version of this same block has always
   * rendered it as an <h2> (components/ContentSections.tsx), which means the
   * prerendered copy and the app disagreed about the document outline; only the
   * prerendered one was ever read by a crawler without JS.
   */
  return `<div class="prose" data-site-copy="1">
      <h2>${escapeHtml(fillCopy(page.heading, values))}</h2>
      ${sections}
    </div>`;
}

/** One block, as HTML. Links are restricted to https by the shared parser. */
function renderBlock(block, values) {
  const inline = (text) => renderInlineHtml(fillCopy(text, values));

  if (block.type === 'h3') return `<h3>${inline(block.text)}</h3>`;
  if (block.type === 'ul') {
    return `<ul>${block.items.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`;
  }
  return `<p>${inline(block.text)}</p>`;
}

/**
 * Re-uses the legal pages' inline renderer rather than growing a second one.
 * Those two renderers disagreeing is precisely the bug that shipped once already.
 */
function renderInlineHtml(text) {
  return renderTokens(parseInline(text, { governingLaw: '', operator: '' }));
}

/** Plain text of a page, for word counts and tests. */
export function sectionPlainText(page, values) {
  const blocks = (page.sections || []).flatMap((section) =>
    section.blocks.flatMap((block) => (block.type === 'ul' ? block.items : [block.text])),
  );
  return blocks
    .map((text) =>
      fillCopy(text, values)
        .replace(/\*\*|`/g, '')
        .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '$1'),
    )
    .join(' ');
}
