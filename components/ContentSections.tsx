import React from 'react';
import siteCopy from '../services/siteCopy.json';
import { parseInline, type Token } from '../scripts/lib/inline-markup.mjs';

/**
 * The prose at the bottom of the hub pages.
 *
 * Why this exists at all: a directory of creator cards gives a search engine
 * almost nothing to read. Every page was a list of names with no explanation of
 * what the site is, how galleries work, or how to find someone - so there was no
 * text for a search result to quote and no reason for a crawler to treat one hub
 * page as more relevant than another. This is genuine explanatory copy, rendered
 * visibly, not keyword padding and not a hidden block.
 *
 * The words live in services/siteCopy.json, which is also what
 * scripts/lib/section-content.mjs writes into the prerendered HTML. One source,
 * two renderers, identical text - the same arrangement as the legal pages, for
 * the same reason.
 *
 * Placement is deliberate: this sits BELOW the listing, so the cards are still
 * the first thing a visitor sees and the page reads as a directory with an
 * explanation rather than an essay with a directory buried in it.
 */

type Block =
  | { type: 'p' | 'h3'; text: string }
  | { type: 'ul'; items: string[] };

interface CopySection {
  heading: string;
  blocks: Block[];
}

interface CopyPage {
  heading: string;
  sections: CopySection[];
}

interface CopySource {
  pages: Record<string, CopyPage>;
}

const pages = (siteCopy as CopySource).pages;

/** Fill {{COUNT}} and friends. Left visible if unfilled, so a mistake is obvious. */
function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}

function renderTokens(tokens: Token[], keyPrefix: string): React.ReactNode {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}-${index}`;
    if (token.type === 'strong') {
      return (
        <strong key={key} className="font-bold text-white">
          {renderTokens(token.children || [], key)}
        </strong>
      );
    }
    if (token.type === 'code') {
      return (
        <code key={key} className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[0.9em] text-red-300">
          {token.value}
        </code>
      );
    }
    if (token.type === 'link') {
      return (
        <a
          key={key}
          href={token.url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-bold text-red-400 underline decoration-red-400/40 underline-offset-2 hover:text-red-300"
        >
          {renderTokens(token.children || [], key)}
        </a>
      );
    }
    return <React.Fragment key={key}>{token.value}</React.Fragment>;
  });
}

/**
 * parseInline's second argument supplies {{GOVERNING_LAW}}/{{OPERATOR}} for the
 * legal pages; this copy uses neither, and fill() has already run, so an empty
 * config is correct here.
 */
const NO_CONFIG = { governingLaw: '', operator: '' };
const inline = (text: string, key: string) => renderTokens(parseInline(text, NO_CONFIG), key);

export const ContentSections: React.FC<{
  page: 'home' | 'search' | 'hashtags';
  profileCount: number;
}> = ({ page, profileCount }) => {
  const copy = pages[page];
  if (!copy) return null;

  const values = { COUNT: profileCount };
  const filled = (text: string) => fill(text, values);

  return (
    <section
      aria-labelledby={`about-${page}`}
      className="mt-12 border-t border-red-900/20 pt-10"
    >
      <h2 id={`about-${page}`} className="text-2xl font-black text-slate-900 dark:text-white">
        {filled(copy.heading)}
      </h2>

      <div className="mt-5 space-y-8">
        {copy.sections.map((section, sectionIndex) => (
          <div key={`${section.heading}-${sectionIndex}`}>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {filled(section.heading)}
            </h3>
            <div className="mt-3 space-y-3">
              {section.blocks.map((block, blockIndex) => {
                const key = `${sectionIndex}-${blockIndex}`;
                if (block.type === 'h3') {
                  return (
                    <h4 key={key} className="pt-1 text-base font-bold text-slate-800 dark:text-gray-200">
                      {inline(filled(block.text), key)}
                    </h4>
                  );
                }
                if (block.type === 'ul') {
                  return (
                    <ul
                      key={key}
                      className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-600 marker:text-red-700 dark:text-gray-400"
                    >
                      {block.items.map((item, itemIndex) => (
                        <li key={`${key}-${itemIndex}`}>{inline(filled(item), `${key}-${itemIndex}`)}</li>
                      ))}
                    </ul>
                  );
                }
                return (
                  <p key={key} className="text-sm leading-relaxed text-slate-600 dark:text-gray-400">
                    {inline(filled(block.text), key)}
                  </p>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
