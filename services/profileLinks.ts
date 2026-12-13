/**
 * The Telegram destination shared by a profile's Subscribe button and the
 * Videos-tab Get videos button.
 *
 * ## What this used to be, and why it is not that any more
 *
 * This used to build `https://t.me/<bot>?start=contact_<profileId>`, a deep link
 * that told a bot which profile the visitor had come from so it could open that
 * profile's request flow. The account the site now points at is a channel, and
 * Telegram discards a `start` payload aimed at a channel - the link resolves, the
 * visitor lands on the channel, and nothing errors while the payload is dropped.
 *
 * So the parameter is deliberately not built any more. Emitting one would put a
 * link on the site that looks like it carries the profile and does not. The
 * profile page shows the visitor what to send instead, in its own words.
 *
 * Dots needed `_dot_` encoding because the old bot contract could not carry a
 * bare dot. That encoding exists only to serve the payload, so it went with it.
 */
import { TELEGRAM_CHANNEL_URL } from './telegramLinks.ts';

/**
 * The Telegram destination for a profile.
 *
 * `profileId` is still accepted because every caller has one and the signature
 * documents which profile the caller is dealing with; the answer no longer
 * depends on it.
 */
export function profileSubscribeUrl(_profileId: string): string {
  return TELEGRAM_CHANNEL_URL;
}
