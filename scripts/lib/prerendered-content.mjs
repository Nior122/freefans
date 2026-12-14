/**
 * Static, crawlable HTML for every prerendered route.
 *
 * Before this existed, every URL served the same shell:
 *
 *   <body><div id="root"></div></body>
 *
 * That is 46 characters of visible text, no <h1>, no images and no internal
 * links, for all 136 routes. Google ranks pages, not apps: a page it cannot read
 * has nothing to rank, and a site whose every URL is byte-identical in the body
 * reads as one thin page duplicated 136 times.
 *
 * The markup below is written into dist/, so it is the first thing both crawlers
 * and visitors get. React replaces it on mount, so it is deliberately kept small
 * and structurally close to the real UI. Everything in it is fact: the creator's
 * real name, handle, bio, category and resolved creator page. The "Browse" lists
 * are links that already exist in the app's own navigation.
 *
 * Class names are limited to utilities the app's CSS already ships or that are
 * harmless if absent - this markup is replaced on mount, it is not styled anew.
 */
import { cleanCopy, escapeHtml } from './site.mjs';
// One Telegram account for the whole site. Plain .ts, no build step: Node 22
// strips the types when this module is loaded by the prerender script, and Vite
// resolves it normally for the React bundle.
import { TELEGRAM_CHANNEL_URL } from '../../services/telegramLinks.ts';

const html = escapeHtml;

/**
 * The styles the prerendered copy needs, inline in the page that contains it.
 *
 * This is the fix for "hidden from Google's renderer", and it is deliberately
 * NOT done by reusing Tailwind utilities.
 *
 * Before this, the copy had three marks against it: it sat inside `<noscript>`,
 * it carried `aria-hidden="true"`, and a rule in <head> gave it
 * `display: none !important`. The first two meant Google's renderer had no
 * visible body text at all on 136 pages - what it saw was an empty `#root`,
 * which it then had to rebuild from React. That is the classic route to
 * "Crawled - currently not indexed".
 *
 * Why inline and not in index.css: the flash this markup was moved out of `#root`
 * to avoid happened because the *stylesheet* arrived after first paint. Reusing
 * Tailwind here would reintroduce exactly that - and worse, Tailwind's `content`
 * globs (tailwind.config.js) do not scan this file, so most of the utilities used
 * below would not even be compiled into index.css. A stylesheet that always
 * arrives with the markup it styles removes both problems at once.
 *
 * The copy is a plain, static document: one narrow column, real headings, a list
 * of links, and nothing that needs a utility class. ~1.5 KB, inlined once per
 * page, which a crawler and a phone both prefer to an external request.
 */
export function prerenderStyles() {
  return `<style>
      /* The contract this block is built on: it sits at the end of the page body,
         in normal flow. React only ever renders inside #root, which is above it,
         so the app cannot overlap it. An earlier design put an absolutely-
         positioned overlay on top of this copy, and the app's own z-indexed
         layers (adverts, social bar) painted over the overlay, leaving hidden
         text between a visitor and the page they came for. In flow there is
         nothing on top of anything.
         (No angle-bracketed tag names in this comment: a style block is not a
         place to put them, and a naive parser reading the document for tag
         boundaries can mistake one for the real thing.) */
      .prerender-content{display:block;max-width:640px;margin:0 auto;padding:24px 16px;
        font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
        /* Both themes are declared so this needs no class on <html>, which the
           theme bootstrap may not have set yet when a crawler renders. */
        background:#fff;color:#111}
      @media (prefers-color-scheme:dark){.prerender-content{background:#000;color:#f3f4f6}}
      .prerender-content h1{font-size:1.75rem;line-height:1.2;font-weight:700;margin:0 0 12px}
      .prerender-content h2{font-size:1.25rem;font-weight:700;margin:24px 0 8px}
      .prerender-content p{margin:0 0 12px;line-height:1.6}
      .prerender-content ul{list-style:none;margin:0 0 16px;padding:0;
        display:flex;flex-wrap:wrap;gap:8px 16px}
      .prerender-content li{display:flex;align-items:center;gap:8px;margin:0 0 4px}
      .prerender-content img{border-radius:8px;object-fit:cover}
      .prerender-content a{color:#b91c1c;text-decoration:underline}
      .prerender-content nav{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 16px;
        padding:0 0 12px;border-bottom:1px solid rgba(128,128,128,.35)}
      .prerender-content header{margin:0 0 16px}
      .prerender-content dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0 0 16px}
      .prerender-content dt{font-weight:600}
      .prerender-content dd{margin:0}
      .prerender-content footer{margin-top:24px;padding-top:12px;
        border-top:1px solid rgba(128,128,128,.35);font-size:.875rem}
    </style>`;
}

/**
 * A creator's display name, with fallbacks.
 *
 * Some names in the source data are mojibake - `ruri` is stored as `銉儶馃拵` -
 * and cleaning that leaves an empty string. An empty <h1> or a title starting
 * with " - profile" is worse than the handle, so fall back to it and then to the
 * id, which is always present and always readable.
 */
export function displayName(profile) {
  return (
    cleanCopy(profile.name, 60) ||
    cleanCopy(String(profile.handle || '').replace(/^@/, ''), 60) ||
    cleanCopy(profile.id, 60)
  );
}

/** Shown on every page: who runs the site, briefly. */
function aboutSite(siteName) {
  return (
    `<p class="text-sm text-gray-400">${html(siteName)} is a directory of creator profiles. ` +
    `Each profile page collects that creator's public details and gallery previews in one place.</p>`
  );
}

/**
 * The Telegram contact link, top-right of every page.
 *
 * The React version is the one visitors use after the app mounts. This copy
 * exists because the prerendered HTML is what is on screen before that - and what
 * a crawler reads. Without it the button would appear to pop into existence on
 * every page load, and a visitor on a slow connection would look for it and not
 * find it.
 *
 * Plain anchor, no tracking parameter: it is a contact route, and it should not
 * collect anything about the person using it.
 *
 * The account comes from services/telegramLinks.ts, the same constant the React
 * button reads. There is one username in the codebase, not five.
 */
export function telegramButton() {
  return `<a href="${TELEGRAM_CHANNEL_URL}" rel="noopener noreferrer" aria-label="Open our Telegram channel" style="float:right;display:inline-block;border-radius:9999px;background:#229ED9;color:#fff;font-weight:700;padding:6px 12px;text-decoration:none">Telegram</a>`;
}

/** Navigation that exists in the app itself, emitted as real <a> tags so the
 * crawler can walk the site instead of relying on the sitemap alone.
 */
function nav(siteName, currentPath) {
  const items = [
    { path: '/', label: 'Home' },
    { path: '/search/', label: 'Search' },
    { path: '/hashtags/', label: 'Hashtags' },
  ];
  const links = items
    .map((item) =>
      item.path === currentPath
        ? `<span aria-current="page">${html(item.label)}</span>`
        : `<a href="${item.path}">${html(item.label)}</a>`,
    )
    .join('\n        ');
  return `<nav aria-label="Primary">\n        <a href="/">${html(siteName)}</a>\n        ${links}\n        ${telegramButton()}\n      </nav>`;
}

/**
 * A creator card, used for the browse lists. Small on purpose: the point is a
 * descriptive anchor and an accessible image, not a styled component.
 */
function profileCard(profile, siteName) {
  const name = displayName(profile);
  const handle = cleanCopy(profile.handle || `@${profile.id}`, 40);
  const meta = [handle, profile.category ? `${profile.category} creator` : ''].filter(Boolean).join(' · ');
  const img = profile.avatarUrl
    ? `<img src="${html(profile.avatarUrl)}" alt="${html(name)} — ${html(siteName)} profile picture" width="96" height="96" loading="lazy" decoding="async" class="rounded-full object-cover" style="width:96px;height:96px" />\n          `
    : '';
  return `<li>\n          ${img}<a href="/profile/${encodeURIComponent(profile.id)}/">${html(name)}</a>\n          <span class="text-sm text-gray-400">${html(meta)}</span>\n        </li>`;
}

/** Gallery preview links: real followable links into each profile page. */
function browseList(profiles, siteName, heading, intro) {
  const items = profiles.map((profile) => profileCard(profile, siteName)).join('\n        ');
  return `<section aria-labelledby="browse-heading">\n      <h2 id="browse-heading">${html(heading)}</h2>\n      <p class="text-sm text-gray-400">${html(intro)}</p>\n      <ul>\n        ${items}\n      </ul>\n    </section>`;
}

/* Home ------------------------------------------------------------------- */

export function homeContent({ profiles, siteName, totalProfiles }) {
  // Every profile, not a first-60 sample: profiles past the slice were
  // discoverable only through the sitemap, with no internal link pointing at
  // them, which is exactly the set Google left unindexed.
  const featured = profiles;
  const categories = [...new Set(profiles.map((p) => p.category).filter(Boolean))].slice(0, 12);
  const categoryText = categories.length ? ` Categories include ${categories.join(', ')}.` : '';

  return `<div class="max-w-[600px] mx-auto px-4 py-6">
      ${nav(siteName, '/')}
      <header>
        <h1>Creator profiles, galleries &amp; free previews</h1>
        <p>${html(siteName)} lists <strong>${totalProfiles}</strong> creator profiles with their public details, handles and gallery previews. Browse the directory, search by name or handle, or open a profile to see what each creator shares.${html(categoryText)}</p>
      </header>
      ${browseList(featured, siteName, 'All creators', `Every creator profile in the ${siteName} directory.`)}
      <section aria-labelledby="how-heading">
        <h2 id="how-heading">How ${html(siteName)} works</h2>
        <p>Every profile page shows the creator's handle, a short description and a preview of their gallery. Where the creator publishes on OnlyFans or Fansly, their page is linked from that profile. Where we could not confirm an official page, the profile points to our contact channel instead, so you are never sent to an account that might not be the creator.</p>
        <p>Creator pages are linked by profile; ${html(siteName)} is a directory and does not claim to be affiliated with any creator.</p>
      </section>
      ${aboutSite(siteName)}
      <footer>
        <p class="text-sm text-gray-400">${html(siteName)} contains adult material intended for adults. <a href="/more/">More about this site</a>.</p>
      </footer>
    </div>`;
}

/* Profile ---------------------------------------------------------------- */

/**
 * The gallery, as real markup.
 *
 * The live page builds this in React, so a crawler reading the static HTML saw a
 * profile page with no images on it at all - the avatar was the only <img>. That
 * left nothing for Google Images to index, which looked like a ranking problem
 * and was really an absence of content. These are real <img> elements with the
 * caption as alt text, so the images exist in the document that is served.
 *
 * Only files the page already loads are emitted, and only a bounded number: a
 * profile with 280 items must not turn into a 280-image document on every crawl.
 */
function gallerySection(images, name, siteName, limit = 24) {
  const visible = (images || [])
    .filter((image) => image && image.isVisible !== false && (image.thumbnailUrl || image.url))
    .slice(0, limit);
  if (!visible.length) return '';

  const items = visible
    .map((image, index) => {
      const src = image.thumbnailUrl || image.url;
      const caption = cleanCopy(image.caption, 120);
      // The caption is the useful alt text; fall back to a factual description
      // rather than a bare filename.
      const alt = caption
        ? `${caption} — ${name} on ${siteName}`
        : `${name} gallery preview ${index + 1} on ${siteName}`;
      return `<li>\n            <img src="${html(src)}" alt="${html(alt)}" width="300" height="300" loading="lazy" decoding="async" class="rounded-xl object-cover" style="width:300px;height:300px" />\n          </li>`;
    })
    .join('\n          ');

  return `<section aria-labelledby="gallery-heading">
      <h2 id="gallery-heading">${html(name)} gallery previews</h2>
      <p class="text-sm text-gray-400">A preview of the images on this profile. Every item is also listed as structured data on this page.</p>
      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          ${items}
      </ul>
    </section>`;
}

/**
 * ImageObject structured data for the same images.
 *
 * Emitted alongside the markup so both routes agree: the <img> elements make the
 * images part of the document, and this describes them for consumers that read
 * JSON-LD instead.
 */
export function galleryImageObjects(profile, siteName, limit = 24) {
  const name = displayName(profile);
  return (profile.images || [])
    .filter((image) => image && image.isVisible !== false && (image.thumbnailUrl || image.url))
    .slice(0, limit)
    .map((image) => ({
      '@type': 'ImageObject',
      contentUrl: image.thumbnailUrl || image.url,
      name: cleanCopy(image.caption, 120) || `${name} gallery preview`,
      description: cleanCopy(image.caption, 200) || `Gallery preview from ${name} on ${siteName}.`,
      width: image.width || undefined,
      height: image.height || undefined,
    }));
}

export function profileContent({ profile, siteName, subscribeUrl, subscribeIsCreator, related, totalImages }) {
  const name = displayName(profile);
  const handle = cleanCopy(profile.handle || `@${profile.id}`, 40);
  const bio = cleanCopy(profile.bio, 400);
  const category = cleanCopy(profile.category, 40);

  const hero = profile.avatarUrl
    ? `<img src="${html(profile.avatarUrl)}" alt="${html(name)} profile picture on ${html(siteName)}" width="192" height="192" class="rounded-full object-cover" style="width:192px;height:192px" />`
    : '';

  const facts = [
    handle ? `<dt>Handle</dt><dd>${html(handle)}</dd>` : '',
    category ? `<dt>Category</dt><dd>${html(category)}</dd>` : '',
    totalImages ? `<dt>Gallery previews</dt><dd>${totalImages}</dd>` : '',
  ]
    .filter(Boolean)
    .join('');

  const relatedList = related.length
    ? browseList(related, siteName, `More ${category || 'creator'} profiles`, `Other creators in the same category on ${siteName}.`)
    : '';

  return `<div class="max-w-[600px] mx-auto px-4 py-6">
      ${nav(siteName, null)}
      <article>
        <header>
          ${hero}
          <h1>${html(name)}</h1>
          <p>${html(handle)}${category ? ` · ${html(category)}` : ''}</p>
          ${bio ? `<p>${html(bio)}</p>` : ''}
        </header>
        <p><a href="${html(subscribeUrl)}" rel="noopener noreferrer nofollow">${
          subscribeIsCreator
            ? `Open ${html(name)}'s creator page`
            : `Ask us for ${html(name)}'s official page`
        }</a></p>
        <dl>${facts}</dl>
        <p>This page collects ${html(name)}'s public profile details and gallery previews. The full gallery loads in the app and can be paged through one photo at a time.</p>
      </article>
      ${gallerySection(profile.images, name, siteName)}
      ${relatedList}
      ${aboutSite(siteName)}
      <footer>
        <p class="text-sm text-gray-400">${html(name)} is an adult creator; this page is intended for adults. <a href="/">Back to all creators</a>.</p>
      </footer>
    </div>`;
}

/* Static pages ----------------------------------------------------------- */

export function searchContent({ profiles, siteName, prose = '' }) {
  return `<div class="max-w-[600px] mx-auto px-4 py-6">
      ${nav(siteName, '/search/')}
      <header>
        <h1>Search creator profiles</h1>
        <p>Search ${html(siteName)} by creator name, handle or hashtag. Every result opens a profile page with that creator's public details and gallery previews.</p>
      </header>
      ${browseList(profiles, siteName, 'Creators you can search for', 'The full directory. Use the search box to filter it by name or handle.')}
      ${aboutSite(siteName)}
      ${prose}
    </div>`;
}

export function hashtagsContent({ categories, siteName, totalProfiles, prose = '' }) {
  const groups = categories
    .map(({ category, profiles }) => {
      // All of them: slicing to 12 per category left most profiles with no
      // hub-page link at all.
      const links = profiles
        .map((p) => `<a href="/profile/${encodeURIComponent(p.id)}/">${html(displayName(p))}</a>`)
        .join(', ');
      return `<section>\n        <h2>${html(category)} creators</h2>\n        <p>${links}</p>\n      </section>`;
    })
    .join('\n      ');

  return `<div class="max-w-[600px] mx-auto px-4 py-6">
      ${nav(siteName, '/hashtags/')}
      <header>
        <h1>Creator categories &amp; hashtags</h1>
        <p>${html(siteName)} groups its ${totalProfiles} profiles into ${categories.length} categories so you can find creators by style rather than by name.</p>
      </header>
      ${groups}
      ${aboutSite(siteName)}
      ${prose}
    </div>`;
}

export function moreContent({ siteName }) {
  return `<div class="max-w-[600px] mx-auto px-4 py-6">
      ${nav(siteName, '/more/')}
      <header>
        <h1>About ${html(siteName)}</h1>
      </header>
      <section>
        <h2>What this site is</h2>
        <p>${html(siteName)} is an independent creator directory. Each profile page gathers a creator's public details, handle and gallery previews, and links to their official OnlyFans or Fansly page when we have been able to confirm it.</p>
      </section>
      <section>
        <h2>Where the links go</h2>
        <p>Subscribe buttons lead to the creator's own page on their platform. If we could not confirm which page belongs to a creator, the button leads to our contact channel instead - we would rather send you nowhere than to an account that might not be them.</p>
      </section>
      <section>
        <h2>Adults only</h2>
        <p>This site contains adult material and is intended for adults. Profiles are presented for reference; ${html(siteName)} is not affiliated with the creators listed.</p>
      </section>
      ${aboutSite(siteName)}
    </div>`;
}

export function notFoundContent({ siteName }) {
  return `<div class="max-w-[600px] mx-auto px-4 py-6">
      ${nav(siteName, null)}
      <h1>Page not found</h1>
      <p>That page does not exist on ${html(siteName)}. Try the <a href="/">creator directory</a> or <a href="/search/">search</a>.</p>
    </div>`;
}
