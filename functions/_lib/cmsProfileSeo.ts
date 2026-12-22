import type { Image, Profile } from '../../types';

/**
 * Server-rendered SEO copy for published CMS-origin profiles.
 *
 * Repo profiles are prerendered at build time (scripts/prerender.mjs +
 * scripts/lib/prerendered-content.mjs): profile-specific body copy, a real
 * <img> gallery and ImageObject JSON-LD. CMS profiles only exist in D1, so
 * they cannot be prerendered at build time; before this module the profile
 * Function served them the homepage shell with only title/description/
 * canonical/og:image changed, leaving the generic homepage prerender block
 * as the body Google read, and the sitemap Function appended them as bare
 * URLs with no image entries. They indexed (if at all) as thin duplicates
 * of the homepage despite holding hundreds of media items.
 *
 * This module renders the same standard at request time from the CMS
 * record, and supplies the sitemap image entries, so current and future
 * admin/CMS profiles are covered, not only the ones already published.
 * Everything emitted comes from the record itself; nothing is fabricated.
 */

export const CMS_GALLERY_LIMIT = 24;
const SITE_NAME = 'FA';

export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Collapse whitespace and bound length; escaping happens at emission. */
export function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

const VIDEO_EXTENSION = /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i;

/**
 * A media URL safe to emit in markup/sitemap: absolute http(s), or a
 * same-origin path. Protocol-relative and script/data URLs are refused,
 * matching the CMS API's own media validation.
 */
export function safeMediaUrl(value: unknown): string {
  const url = String(value ?? '').trim();
  if (!url) return '';
  if (/^https?:\/\/[^\s"'<>]+$/i.test(url)) return url;
  if (/^\/(?![/\\])[^\s"'<>]*$/.test(url)) return url;
  return '';
}

/**
 * The real image thumbnail for one gallery item, or '' when it has none.
 * A video item may contribute its poster image; the video file itself must
 * never be emitted as an <img>, an ImageObject or a sitemap <image:loc>.
 * Mirrors galleryThumbnailUrl() in scripts/lib/site.mjs.
 */
function cmsThumbnailUrl(image: Image): string {
  if (!image || image.isVisible === false) return '';
  const thumbnail = safeMediaUrl(image.thumbnailUrl);
  if (thumbnail && !VIDEO_EXTENSION.test(thumbnail)) return thumbnail;
  if (image.mediaType === 'video') return '';
  const url = safeMediaUrl(image.url);
  return url && !VIDEO_EXTENSION.test(url) ? url : '';
}

function isImageMedia(image: Image): boolean {
  return Boolean(cmsThumbnailUrl(image));
}

/**
 * The gallery items that reach the rendered page and the sitemap: visible
 * items with a real image thumbnail (a video's poster counts, the video
 * file never does), de-duplicated by thumbnail URL, capped at 24, in
 * record order. The same selection feeds the <img> markup, the
 * ImageObject JSON-LD and the sitemap image entries so all three agree.
 */
export function cmsGalleryImages(profile: Profile, limit = CMS_GALLERY_LIMIT): Image[] {
  const images = Array.isArray(profile?.images) ? profile.images : [];
  const selected: Image[] = [];
  const seen = new Set<string>();
  for (const image of images) {
    const thumbnailUrl = cmsThumbnailUrl(image);
    if (!thumbnailUrl || seen.has(thumbnailUrl)) continue;
    seen.add(thumbnailUrl);
    selected.push({ ...image, thumbnailUrl });
    if (selected.length >= limit) break;
  }
  return selected;
}

/** Visible media of any type, for the gallery count fact. */
export function cmsVisibleMediaCount(profile: Profile): number {
  const images = Array.isArray(profile?.images) ? profile.images : [];
  return images.filter(image => image && image.isVisible !== false).length;
}

export function cmsDisplayName(profile: Profile): string {
  return (
    cleanText(profile?.name, 60) ||
    cleanText(String(profile?.handle || '').replace(/^@/, ''), 60) ||
    cleanText(profile?.id, 60) ||
    'Creator'
  );
}

function galleryImageSrc(image: Image): string {
  return safeMediaUrl(image.thumbnailUrl) || safeMediaUrl(image.url);
}

/**
 * ImageObject structured data for the rendered gallery, mirroring
 * galleryImageObjects() in scripts/lib/prerendered-content.mjs.
 */
export function cmsGalleryImageObjects(profile: Profile, limit = CMS_GALLERY_LIMIT) {
  const name = cmsDisplayName(profile);
  return cmsGalleryImages(profile, limit).map(image => ({
    '@type': 'ImageObject',
    contentUrl: galleryImageSrc(image),
    name: cleanText(image.caption, 120) || `${name} gallery preview`,
    description: cleanText(image.caption, 200) || `Gallery preview from ${name} on ${SITE_NAME}.`,
    ...(Number(image.width) > 0 ? { width: Number(image.width) } : {}),
    ...(Number(image.height) > 0 ? { height: Number(image.height) } : {}),
  }));
}

/**
 * Sitemap <image:image> entries for a CMS profile: up to 24 real image
 * thumbnails (a video's poster counts, never a video file), caption as
 * title, mirroring imageEntries() in scripts/generate-sitemap.mjs.
 */
export function cmsSitemapImageEntries(profile: Profile, limit = CMS_GALLERY_LIMIT): string {
  const name = cmsDisplayName(profile);
  const blocks = cmsGalleryImages(profile, Number.MAX_SAFE_INTEGER)
    .filter(image => {
      const thumb = safeMediaUrl(image.thumbnailUrl);
      return Boolean(thumb) && !VIDEO_EXTENSION.test(thumb);
    })
    .slice(0, limit)
    .map(image => {
      const caption = cleanText(image.caption, 120);
      const title = caption ? `${caption} — ${name}` : `${name} gallery preview`;
      return `    <image:image>\n      <image:loc>${escapeXml(safeMediaUrl(image.thumbnailUrl))}</image:loc>\n      <image:title>${escapeXml(title)}</image:title>\n    </image:image>`;
    });
  return blocks.length ? `\n${blocks.join('\n')}` : '';
}

/**
 * Inline styles for the prerender block, mirroring prerenderStyles() in
 * scripts/lib/prerendered-content.mjs. The shell this replaces already
 * carries these rules for its homepage block, but emitting them with the
 * profile block keeps the copy styled even if the shell changes.
 */
export function cmsPrerenderStyles(): string {
  return `<style>
      .prerender-content{display:block;max-width:640px;margin:0 auto;padding:24px 16px;
        font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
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
 * Profile-specific body copy for a CMS profile, mirroring profileContent()
 * in scripts/lib/prerendered-content.mjs minus the related-profiles list
 * and subscribe link, which need data this Function does not load.
 */
export function cmsProfileContent(profile: Profile): string {
  const name = cmsDisplayName(profile);
  const handle = cleanText(profile.handle || `@${profile.id}`, 40);
  const bio = cleanText(profile.bio, 400);
  const category = cleanText(profile.category, 40);
  const totalImages = cmsVisibleMediaCount(profile);
  const avatar = safeMediaUrl(profile.avatarUrl);

  const hero = avatar
    ? `<img src="${escapeHtml(avatar)}" alt="${escapeHtml(name)} profile picture on ${SITE_NAME}" width="192" height="192" class="rounded-full object-cover" style="width:192px;height:192px" />`
    : '';

  const facts = [
    handle ? `<dt>Handle</dt><dd>${escapeHtml(handle)}</dd>` : '',
    category ? `<dt>Category</dt><dd>${escapeHtml(category)}</dd>` : '',
    totalImages ? `<dt>Gallery previews</dt><dd>${totalImages}</dd>` : '',
  ].filter(Boolean).join('');

  const gallery = cmsGalleryImages(profile);
  const gallerySection = gallery.length
    ? `<section aria-labelledby="gallery-heading">
      <h2 id="gallery-heading">${escapeHtml(name)} gallery previews</h2>
      <p class="text-sm text-gray-400">A preview of the images on this profile. Every item is also listed as structured data on this page.</p>
      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          ${gallery.map((image, index) => {
            const caption = cleanText(image.caption, 120);
            const alt = caption
              ? `${caption} — ${name} on ${SITE_NAME}`
              : `${name} gallery preview ${index + 1} on ${SITE_NAME}`;
            return `<li>\n            <img src="${escapeHtml(galleryImageSrc(image))}" alt="${escapeHtml(alt)}" width="300" height="300" loading="lazy" decoding="async" class="rounded-xl object-cover" style="width:300px;height:300px" />\n          </li>`;
          }).join('\n          ')}
      </ul>
    </section>`
    : '';

  return `<div class="max-w-[600px] mx-auto px-4 py-6">
      <nav aria-label="Primary">
        <a href="/">${SITE_NAME}</a>
        <a href="/">Home</a>
        <a href="/search/">Search</a>
        <a href="/hashtags/">Hashtags</a>
      </nav>
      <article>
        <header>
          ${hero}
          <h1>${escapeHtml(name)}</h1>
          <p>${escapeHtml(handle)}${category ? ` · ${escapeHtml(category)}` : ''}</p>
          ${bio ? `<p>${escapeHtml(bio)}</p>` : ''}
        </header>
        <dl>${facts}</dl>
        <p>This page collects ${escapeHtml(name)}'s public profile details and gallery previews. The full gallery loads in the app and can be paged through one photo at a time.</p>
      </article>
      ${gallerySection}
      <p class="text-sm text-gray-400">${SITE_NAME} is a directory of creator profiles. Each profile page collects that creator's public details and gallery previews in one place.</p>
      <footer>
        <p class="text-sm text-gray-400">${escapeHtml(name)} is an adult creator; this page is intended for adults. <a href="/">Back to all creators</a>.</p>
      </footer>
    </div>`;
}

/**
 * JSON-LD for a CMS profile page, mirroring the repo profile structured
 * data in scripts/prerender.mjs: ProfilePage + BreadcrumbList, plus an
 * ImageGallery of ImageObjects when the gallery has image items.
 */
export function cmsProfileJsonLd(profile: Profile, canonical: string, siteUrl: string) {
  const name = cmsDisplayName(profile);
  const handle = cleanText(profile.handle || `@${profile.id}`, 40);
  const bio = cleanText(profile.bio, 200);
  const category = cleanText(profile.category, 40);
  const avatar = safeMediaUrl(profile.avatarUrl);
  const tags = Array.isArray(profile.tags)
    ? profile.tags.map(tag => cleanText(tag, 40)).filter(Boolean)
    : [];
  const images = cmsGalleryImageObjects(profile);

  return [
    {
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      url: canonical,
      name: `${name} — profile & gallery`,
      isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${siteUrl}/` },
      mainEntity: {
        '@type': 'Person',
        name,
        ...(handle ? { alternateName: handle } : {}),
        ...(bio ? { description: bio } : {}),
        ...(avatar ? { image: avatar } : {}),
        ...(category ? { knowsAbout: category } : {}),
        ...(tags.length ? { keywords: tags.join(', ') } : {}),
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
        { '@type': 'ListItem', position: 2, name, item: canonical },
      ],
    },
    ...(images.length
      ? [{
          '@context': 'https://schema.org',
          '@type': 'ImageGallery',
          url: canonical,
          name: `${name} gallery previews on ${SITE_NAME}`,
          numberOfItems: images.length,
          image: images,
        }]
      : []),
  ];
}

export function cmsJsonLdScript(profile: Profile, canonical: string, siteUrl: string): string {
  const json = JSON.stringify(cmsProfileJsonLd(profile, canonical, siteUrl)).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}
