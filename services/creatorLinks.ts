/**
 * Creator links: where a profile's Subscribe button should send a visitor.
 *
 * Resolved from coomer.st, which is also where the profile media comes from.
 * coomer indexes a creator as `https://coomer.st/<service>/user/<handle>`, so the
 * public profile URL is derived from that same service + handle:
 *
 *   https://coomer.st/onlyfans/user/hannahowo  -> https://onlyfans.com/hannahowo
 *   https://coomer.st/fansly/user/CalistaMelissa -> https://fansly.com/CalistaMelissa
 *
 * Profiles that cannot be resolved (not on coomer, ambiguous, or unresolved yet)
 * fall back to the Telegram bot, which is the behaviour the site had before.
 */

export type CreatorService = 'onlyfans' | 'fansly' | 'candfans';

const PLATFORM_HOSTS: Record<CreatorService, string> = {
  onlyfans: 'onlyfans.com',
  fansly: 'fansly.com',
  candfans: 'candfans.jp',
};

export interface CreatorLinkRecord {
  /** Platform profile URL, e.g. https://onlyfans.com/hannahowo */
  url: string;
  service: CreatorService;
  /** Handle exactly as indexed by coomer. */
  handle: string;
  /** coomer handles that also matched, kept so an owner can correct the choice. */
  alternatives?: Array<{ service: CreatorService; handle: string; favourites?: number }>;
}

export type CreatorLinkMap = Record<string, CreatorLinkRecord>;

/**
 * Build the public creator URL for a coomer service + handle.
 * Returns null for anything that would not produce a safe https URL.
 */
export function buildCreatorUrl(service: string, handle: string): string | null {
  const key = String(service || '').toLowerCase() as CreatorService;
  const host = PLATFORM_HOSTS[key];
  if (!host) return null;
  const cleaned = String(handle || '').trim().replace(/^\/+/, '');
  if (!cleaned) return null;
  // Fansly pages use the username; numeric ids are coomer-internal and have no
  // public equivalent, so they are rejected rather than guessed at.
  if (key === 'fansly' && /^\d+$/.test(cleaned)) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(cleaned)) return null;
  return `https://${host}/${cleaned}`;
}

/**
 * Only https URLs on a known creator platform are trusted from the generated map.
 * Anything else is ignored so a bad data file cannot inject a javascript: link.
 */
export function isSafeCreatorUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return Object.values(PLATFORM_HOSTS).some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

/**
 * Pick the URL for the Subscribe button.
 * Order: profile-specific imported URL, verified generated-map link, then Telegram.
 */
export function creatorSubscribeUrl(
  profileId: string,
  links: CreatorLinkMap | null | undefined,
  telegramFallback: string,
  profileUrl?: string,
): string {
  if (isSafeCreatorUrl(profileUrl)) return profileUrl;
  const record = links ? links[profileId] : undefined;
  if (record && isSafeCreatorUrl(record.url)) return record.url;
  return telegramFallback;
}
