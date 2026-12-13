/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional override for the contact-bot worker base URL (no trailing slash). */
  readonly VITE_CONTACT_BOT_URL?: string;
  /** Telegram bot username used for Subscribe deep links. */
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
