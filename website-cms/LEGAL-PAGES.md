# Help, Terms and Privacy pages

Live at `/help/`, `/terms/` and `/privacy/`. Linked from `/more/`.

## Edit the words in one place

**`services/legalContent.json`** is the only copy. Both of these are generated from it:

- the crawlable HTML in `dist/<page>/index.html` (`scripts/lib/legal-content.mjs`, called by `scripts/prerender.mjs`);
- the React page a visitor sees (`components/LegalPages.tsx`).

Editing the React component will not change the text. Editing the JSON changes both.

The markup parser itself is `scripts/lib/inline-markup.mjs`, shared by both renderers. **Do not add a second parser.** The first version had one per renderer and they disagreed: bold-wrapped links rendered as literal markdown on screen while crawlers got a working link. Tests now compare the visitor's words against the crawler's words directly.

Supported inline markup, and nothing else:

| Markup | Result |
|---|---|
| `**bold**` | bold — used for the statements that matter (we host nothing, we remove on request) |
| `` `code` `` | monospace — used for the `fa-theme` storage key |
| `[label](https://url)` | link, **https only**; `javascript:` and `http:` stay as plain text |

`{{GOVERNING_LAW}}` and `{{OPERATOR}}` are placeholders filled from the top of the JSON.

## What is configured, and what was deliberately left open

```json
"effectiveDate": "12 December 2026",
"governingLaw": "the country in which the operator of FA is established",
"operator": "FA"
```

- **Governing law** is a real decision. It should name where the site is actually operated from. The current wording is honest but vague on purpose — narrowing it is the owner's call, not a default to be guessed.
- **Operator** is deliberately just "FA". No personal or company name is published.

## The removal route

**@Amateurbae on Telegram**, asserted to be identical across all three documents by `tests/legal-pages.test.mjs`. The single source of truth is `services/telegramLinks.ts`; `scripts/lib/legal-content.mjs` re-exports it so the prerendered pages and the React pages cannot disagree. If the handle changes, change that file **and** the `contactHandle`/`contactUrl` values plus the inline mentions in `services/legalContent.json` and `services/siteCopy.json` — the test fails if they disagree.

## Checks

`npm test` covers the things that broke or could break quietly:

- every document is routed in `App.tsx` in both `/help` and `/help/` form;
- the `/more/` menu rows are links, not buttons without handlers;
- every document prerenders with an `<h1>`, real text and internal links;
- the removal contact appears in every document;
- each document still says FA owns nothing and removes on request;
- inline markup cannot inject HTML, and only https links become anchors;
- no unfilled `{{PLACEHOLDER}}` reaches a page.

`scripts/check-seo.mjs` additionally fails the build if any of the three pages is missing from `dist/`.

## What these pages cannot do

They set expectations, give a clear removal channel, and state plainly that the site hosts nothing. They are **not** legal immunity:

- **"We do not host any image or video" is true because media is hotlinked** (`img.coomer.st`). Uploading files to Cloudflare would make that sentence false and change the exposure materially. Keep hotlinking.
- **US DMCA safe harbour is a status, not a sentence.** It needs a designated agent registered with the US Copyright Office and a repeat-infringer policy. These pages describe a removal process that is actually run — useful and true, but not the same thing.
- **No 18 U.S.C. §2257 statement is included**, deliberately. Signing an inaccurate records statement is worse than not having one. That is a lawyer conversation about the actual setup.
