/**
 * Minimal markup for the legal pages: **bold**, `code` and [text](https://url).
 *
 * Why this is a shared module and not a function inside each renderer:
 *
 * The text is rendered twice - once to HTML by scripts/lib/legal-content.mjs for
 * crawlers, once to React nodes by components/LegalPages.tsx for visitors. The
 * first version parsed in each own way, and they disagreed. `**Contact:
 * [@dreamgirlteam](https://t.me/...)**` came out of the prerender as a bold run
 * containing a working link, and out of React as the literal markdown text
 * `[@dreamgirlteam](https://t.me/...)` in bold, because the bold pattern matched
 * first and nothing was parsed inside it. Visitors saw the raw markdown; crawlers
 * saw a link.
 *
 * Rather than keeping two parsers in step, this file parses once into a nested
 * token list and both renderers walk it. Nested matters: bold and link labels can
 * contain other markup, and the two sides must recurse identically or the drift
 * comes straight back.
 *
 * Safety: tokens are the only way a tag can be produced, so any document text
 * renders as inert escaped text. Links must be `https://`; a `javascript:` URL
 * never matches the pattern and stays visible plain text.
 */

/** Placeholders that come from the JSON's top-level configuration. */
export function applyConfig(text, config) {
  return String(text)
    .replace(/\{\{GOVERNING_LAW\}\}/g, config.governingLaw)
    .replace(/\{\{OPERATOR\}\}/g, config.operator);
}

const PATTERN = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^\s)]+)\))/g;

/**
 * @typedef {Object} Token
 * @property {'text'|'code'|'strong'|'link'} type
 * @property {string} [value]           text and code
 * @property {Token[]} [children]       strong: parsed contents
 * @property {string} [url]             link
 */

/**
 * @returns {Token[]}
 */
export function parseInline(text, config) {
  const resolved = applyConfig(text, config);
  /** @type {Token[]} */
  const tokens = [];
  let cursor = 0;

  for (const match of resolved.matchAll(PATTERN)) {
    const start = match.index ?? 0;
    if (start > cursor) tokens.push({ type: 'text', value: resolved.slice(cursor, start) });

    if (match[2] !== undefined) {
      // Contents are parsed again, so `**[x](url)**` is bold *containing* a link
      // in both renderers rather than bold swallowing the markup.
      tokens.push({ type: 'strong', children: parseInline(match[2], config) });
    } else if (match[3] !== undefined) {
      // Code is literal by definition - no recursion inside it.
      tokens.push({ type: 'code', value: match[3] });
    } else {
      tokens.push({ type: 'link', url: match[5], children: parseInline(match[4], config) });
    }

    cursor = start + match[0].length;
  }

  if (cursor < resolved.length) tokens.push({ type: 'text', value: resolved.slice(cursor) });
  return tokens;
}

/** Flatten any token list to the text a reader would see. */
export function tokensToPlainText(tokens) {
  return tokens
    .map((token) => (token.children ? tokensToPlainText(token.children) : token.value ?? ''))
    .join('');
}

/** Flatten a block of markup to plain text, for lengths, excerpts and tests. */
export function plainInline(text, config) {
  return tokensToPlainText(parseInline(text, config));
}
