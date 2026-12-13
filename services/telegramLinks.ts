/**
 * The one Telegram account the site sends visitors to.
 *
 * There used to be three different accounts typed by hand across the codebase -
 * the Get videos button and the top-right button went to one, every profile's
 * Subscribe button went to a bot, and the removal and takedown contact on the
 * legal pages went to a third. This file is now the only place a username is
 * written down, so they cannot drift apart again.
 *
 * Both the React bundle and the prerender scripts import this file. That works
 * because `scripts/lib/legal-content.mjs` and friends are already imported by
 * components for the same reason (`scripts/lib/inline-markup.mjs`), and the build
 * runs on Node 22, which loads `.ts` by stripping the types. There is no build
 * step, so a type-only file like this one is the only way to have a single value
 * in both worlds.
 *
 * ## This is a channel, not a bot - read before changing how it is linked
 *
 * `@Amateurbae` is a Telegram **channel**. Two things follow:
 *
 * 1. A channel is read-only for visitors. Nobody can start a conversation with
 *    it, so the Subscribe button no longer starts the per-profile request flow
 *    that the old bot handled. It opens the channel. That step does not exist on
 *    the other side any more and no link can restore it - see the profile page,
 *    whose Subscribe label no longer promises a subscribe it cannot deliver.
 *
 * 2. Deep links are gone on purpose. `https://t.me/Amateurbae?start=contact_<id>`
 *    is silently discarded by Telegram for a channel: the URL resolves, the
 *    visitor lands on the channel, nothing errors, and the payload is lost.
 *    Shipping a parameter that cannot work would look correct and do nothing, so
 *    the site does not ship one.
 */

/** The Telegram channel every link on the site opens. */
export const TELEGRAM_CHANNEL_URL = 'https://t.me/Amateurbae';

/**
 * The channel's handle, in the form it is written in prose.
 *
 * Kept beside the URL because legal text names the contact as well as linking
 * it, and a handle written by hand in six documents is how one of them ends up
 * pointing at an account nobody reads.
 */
export const TELEGRAM_CHANNEL_HANDLE = '@Amateurbae';
