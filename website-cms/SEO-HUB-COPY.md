# Hub page copy (home, search, hashtags)

The homepage, `/search/` and `/hashtags/` carry explanatory prose below their listings.
It exists because a directory of creator cards gives a search engine almost nothing
to read: a list of names says what the site *contains* but never what it *is*.

## Edit the words in one place

**`services/siteCopy.json`** is the only copy. Both renderers read it:

| Output | Built by | Seen by |
|---|---|---|
| visible prose on the page | `components/ContentSections.tsx` | visitors |
| `<div data-site-copy>` in `dist/**/index.html` | `scripts/lib/section-content.mjs` | crawlers |

`{{COUNT}}` is replaced with the live profile count at render time, so the copy can
never claim a number the site does not have.

## The copy is checked against the code

Explanatory copy about a website is easy to write and easy to become untrue.
`tests/site-copy.test.mjs` asserts the claims against the components that implement
them:

- "pages of twenty items" is compared with `ITEMS_PER_PAGE` in `ProfilePage.tsx`;
- "ninety-seven posts reads as page one of five" is recomputed from that number;
- "favourites are remembered in your browser only" fails if favourites ever start
  reaching a server;
- the copy is rendered **visibly** — no `display:none`, no `visibility:hidden`, no
  off-screen positioning, no `aria-hidden`;
- word counts stay inside 600–1000 (home) and 300–500 (search, hashtags).

`scripts/check-seo.mjs` also fails the build if any hub page drops below its floor
of crawlable words, or if `max-snippet:-1` comes back.

## Why `max-snippet:-1` was changed

Google's documentation defines `-1` as "no limit", and for years that was the intent.
In practice it is the value that suppresses snippets, and it was on every page. It is
now `max-snippet:160`, which asks for a snippet of a defined length. The text these
pages were given is the whole point, and a result that quotes none of it wastes the
ranking.

## What is deliberately NOT done

A report suggested **Prerender.io / Rendertron**, **SSR/SSG conversion**, and paid
**"SEO promotion services"** (Semalt / FullSEO). None of those are used:

- Pre-rendering is already done at build time by `scripts/prerender.mjs` — every one
  of the 135 routes is written as real HTML. Adding a third-party rendering service
  on top would mean paying rent on something the build already produces, and routing
  crawler traffic through an outside host.
- SSR would mean rewriting the app.
- Paid link networks sell links, which Google treats as link spam. They raise risk
  without raising durable authority.
