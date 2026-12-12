import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, FileText, HelpCircle, Shield } from 'lucide-react';
import legalSource from '../services/legalContent.json';
import { parseInline, type Token } from '../scripts/lib/inline-markup.mjs';

/**
 * Help & Support, Terms of Service and Privacy Policy.
 *
 * The words are not in this file. They live in services/legalContent.json, which
 * is also what scripts/prerender.mjs turns into the crawlable HTML - so what a
 * visitor reads and what Google indexes are the same document. Editing one and
 * not the other used to be a real failure mode for pages like these.
 *
 * The inline markup parser is intentionally the same tiny subset the prerender
 * uses (**bold**, `code`, [text](url)). It is not a general-purpose renderer, and
 * that is the point: nothing here can inject HTML into a liability clause.
 */

type Block =
  | { type: 'p' | 'h3' | 'callout'; text: string }
  | { type: 'ul'; items: string[] };

interface LegalSection {
  heading: string;
  blocks: Block[];
}

interface LegalDocument {
  slug: string;
  path: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  lede: string;
  sections: LegalSection[];
}

interface LegalSource {
  effectiveDate: string;
  governingLaw: string;
  operator: string;
  contactHandle: string;
  contactUrl: string;
  documents: LegalDocument[];
}

const source = legalSource as LegalSource;

const LABELS: Record<string, string> = {
  help: 'Help & Support',
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
};

const ICONS: Record<string, React.ReactNode> = {
  help: <HelpCircle size={18} />,
  terms: <FileText size={18} />,
  privacy: <Shield size={18} />,
};

/**
 * Renders the shared token list (scripts/lib/inline-markup.mjs) as React nodes.
 *
 * The recursion is the point. The prerender renders the same nested tokens, so
 * `**bold with a [link](url) inside**` produces the same structure on both sides.
 * An earlier version parsed bold and links independently here and printed markdown
 * literally on screen while crawlers got a link; see the header of the shared
 * module. There is no innerHTML anywhere in this file - React escapes text itself.
 */
function inline(text: string, keyPrefix: string): React.ReactNode {
  return renderTokens(parseInline(text, source), keyPrefix);
}

function renderTokens(tokens: Token[], keyPrefix: string): React.ReactNode {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}-${index}`;

    if (token.type === 'strong') {
      return <strong key={key} className="font-bold text-white">{renderTokens(token.children || [], key)}</strong>;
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

const LegalPage: React.FC<{ slug: 'help' | 'terms' | 'privacy' }> = ({ slug }) => {
  const doc = source.documents.find(item => item.slug === slug);
  const location = useLocation();

  /**
   * These pages are prerendered as real HTML, so the document title and
   * description arrive with the file. A client-side route change does not reload
   * that file, so set them here too - otherwise navigating from /more to /terms
   * leaves the previous page's title in the browser tab.
   */
  useEffect(() => {
    if (!doc) return;
    document.title = doc.metaTitle;
    const description = document.querySelector('meta[name="description"]');
    if (description) description.setAttribute('content', doc.metaDescription);
  }, [doc, location.pathname]);

  if (!doc) {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-16 text-center text-gray-400">
        <p>That page does not exist.</p>
        <Link to="/more/" className="mt-4 inline-block font-bold text-red-400">Back to More</Link>
      </div>
    );
  }

  const others = source.documents.filter(item => item.slug !== doc.slug);

  return (
    <div className="mx-auto max-w-[760px] px-4 py-6 pb-24">
      <Link to="/more/" className="mb-5 inline-flex items-center gap-2 text-sm font-bold text-gray-400 transition hover:text-white">
        <ArrowLeft size={15} /> Back to More
      </Link>

      <header className="rounded-2xl border border-red-900/30 bg-[#0a0a0a] p-6">
        <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.22em] text-red-400">
          {ICONS[doc.slug]} {LABELS[doc.slug]}
        </p>
        <h1 className="mt-2 text-3xl font-black text-white">{doc.title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-400">{inline(doc.lede, 'lede')}</p>
        <p className="mt-3 text-xs text-gray-500">
          Effective date: {source.effectiveDate}. Contact:{' '}
          <a href={source.contactUrl} target="_blank" rel="noopener noreferrer" className="font-bold text-red-400 hover:text-red-300">
            {source.contactHandle}
          </a>{' '}
          on Telegram.
        </p>
      </header>

      <article className="mt-6 space-y-8">
        {doc.sections.map((section, sectionIndex) => (
          <section key={section.heading}>
            <h2 className="text-xl font-black text-white">{section.heading}</h2>
            <div className="mt-3 space-y-3">
              {section.blocks.map((block, blockIndex) => {
                const key = `${sectionIndex}-${blockIndex}`;
                if (block.type === 'h3') {
                  return <h3 key={key} className="pt-2 text-base font-bold text-gray-200">{inline(block.text, key)}</h3>;
                }
                if (block.type === 'ul') {
                  return (
                    <ul key={key} className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-gray-400 marker:text-red-700">
                      {block.items.map((item, itemIndex) => (
                        <li key={`${key}-${itemIndex}`}>{inline(item, `${key}-${itemIndex}`)}</li>
                      ))}
                    </ul>
                  );
                }
                if (block.type === 'callout') {
                  return (
                    <div key={key} className="rounded-xl border border-red-900/40 bg-red-950/20 p-4 text-sm leading-relaxed text-gray-300">
                      {inline(block.text, key)}
                    </div>
                  );
                }
                return <p key={key} className="text-sm leading-relaxed text-gray-400">{inline(block.text, key)}</p>;
              })}
            </div>
          </section>
        ))}
      </article>

      <footer className="mt-10 rounded-2xl border border-white/10 bg-white/[0.02] p-5">
        <p className="text-sm leading-relaxed text-gray-400">
          FA owns no image or video on this site. Media is linked from the services that publish it, and any of it
          will be removed on request to{' '}
          <a href={source.contactUrl} target="_blank" rel="noopener noreferrer" className="font-bold text-red-400 hover:text-red-300">
            {source.contactHandle}
          </a>{' '}
          on Telegram.
        </p>
        <nav aria-label="Other policies" className="mt-4 flex flex-wrap gap-2">
          {others.map(item => (
            <Link
              key={item.slug}
              to={`${item.path}/`}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm font-bold text-gray-300 transition hover:bg-white/5 hover:text-white"
            >
              {ICONS[item.slug]} {LABELS[item.slug]}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  );
};

export const HelpPage = () => <LegalPage slug="help" />;
export const TermsPage = () => <LegalPage slug="terms" />;
export const PrivacyPage = () => <LegalPage slug="privacy" />;
