import React from 'react';
import { Send } from 'lucide-react';
import { TELEGRAM_CHANNEL_URL } from '../services/telegramLinks';

/**
 * The Telegram button in the top-right corner, on every page.
 *
 * Where it lives matters more than how it looks. It is rendered *inside* the
 * header row on mobile and *inside* the fixed top-right cluster on desktop,
 * rather than as a `position: fixed` button floating over the page.
 *
 * That was the deliberate choice. A floating button anchored to the viewport
 * corner sits on top of whatever is underneath it, and on this site the things
 * underneath are the advert slots (`global` and the social bar), the mobile menu
 * button, and the theme switch. A button that covers a pay-per-impression advert
 * or the only way to open the menu is a real loss to the site, and it would be
 * invisible in a screenshot of an empty page.
 *
 * Being in the layout means it can never cover anything: the header grows to fit
 * it, and nothing is ever underneath.
 *
 * It is deliberately not enormous. Visible enough to be found, small enough not
 * to dominate the one thing the page is for - the directory.
 */

/**
 * The Telegram channel this button points at.
 *
 * Re-exported rather than typed here so the top-right button, the Get videos
 * button and the removal contact cannot end up on three different accounts,
 * which is exactly what had happened.
 */
export const TELEGRAM_URL = TELEGRAM_CHANNEL_URL;

/** Compact, for the mobile header where the row is tight. */
export function TelegramButtonCompact({ className = '' }: { className?: string }) {
  return (
    <a
      href={TELEGRAM_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Open our Telegram channel"
      title="Open our Telegram channel"
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#229ED9] px-3 py-2 text-sm font-bold text-white transition hover:bg-[#1c8abf] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#229ED9] focus-visible:ring-offset-2 ${className}`}
    >
      <Send size={16} aria-hidden="true" />
      <span className="hidden sm:inline">Telegram</span>
    </a>
  );
}

/**
 * Labelled version for the desktop header.
 *
 * The label is worth the width: an icon-only link in a corner gets missed, and
 * "Telegram" says what happens when you press it. The word also carries the
 * accessible name, so it does not depend on the icon being recognised.
 */
export function TelegramButton({ className = '' }: { className?: string }) {
  return (
    <a
      href={TELEGRAM_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Open our Telegram channel (opens in a new tab)"
      className={`inline-flex items-center gap-2 rounded-full bg-[#229ED9] px-3.5 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-[#1c8abf] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#229ED9] focus-visible:ring-offset-2 dark:ring-offset-black ${className}`}
    >
      <Send size={16} aria-hidden="true" />
      <span>Telegram</span>
    </a>
  );
}
