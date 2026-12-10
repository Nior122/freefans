import { useCallback, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

/**
 * Theme handling.
 *
 * The applied theme lives on `<html class="dark">`, and it is decided by an
 * inline script in index.html *before first paint* - see the comment there. This
 * hook only reads that decision, keeps React in step with it, and lets the user
 * change it. Anything that sets the class during render instead would flash: the
 * page is already on screen by the time React runs.
 *
 * Storage is treated as best-effort. In private mode or with storage blocked,
 * `localStorage` throws; the theme still applies for the session, it just is not
 * remembered, which is better than a page that fails to load.
 */

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'fa-theme';

/** The theme currently applied to the document, as the bootstrap left it. */
function appliedTheme(): Theme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  // Native form controls, scrollbars and the URL bar follow this.
  root.style.colorScheme = theme;
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(appliedTheme);

  // The bootstrap script and this hook must not disagree. If they ever do - a
  // second tab changed the theme, or storage was written elsewhere - the
  // document is the source of truth, so re-read it.
  useEffect(() => {
    setTheme(appliedTheme());
  }, []);

  const setThemeAndStore = useCallback((next: Theme) => {
    applyTheme(next);
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Remembering the choice is a convenience, not a requirement.
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeAndStore(appliedTheme() === 'dark' ? 'light' : 'dark');
  }, [setThemeAndStore]);

  return { theme, setTheme: setThemeAndStore, toggleTheme };
}

/**
 * The visible switch.
 *
 * Deliberately labelled: a bare sun/moon icon is ambiguous about which theme it
 * *is* versus which it switches *to*. The accessible name states the outcome.
 */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`inline-flex items-center gap-2 rounded-full border border-red-900/40 px-3 py-2 text-sm text-gray-300 transition hover:border-red-500/60 hover:text-white dark:border-red-900/40 dark:text-gray-300 dark:hover:text-white ${className}`}
    >
      {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
      <span className="hidden sm:inline">{isDark ? 'Light' : 'Dark'}</span>
    </button>
  );
}
