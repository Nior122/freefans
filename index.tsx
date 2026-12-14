import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './components/App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

/**
 * Retire the prerendered copy once the app has actually drawn something.
 *
 * The copy at the end of <body> is real, visible content now - that is the whole
 * point, because Google's renderer has to be able to read it. A visitor,
 * however, has the app, and the same content once is enough: leaving it would
 * put a second, plainer copy of the page underneath the real one.
 *
 * Why not remove it immediately: the app mounts empty and fills in when data
 * arrives, so removing the copy on the first effect would flash a blank page on
 * a slow connection - the exact problem the copy was originally there to avoid.
 * So we wait for the app to be big enough to be the page, then remove it.
 *
 * Why not remove it with a `<noscript>`-style CSS rule instead: a removed element
 * cannot be un-removed, and this is the only direction that is safe. If the check
 * never fires - a failed script, an old browser - the copy simply stays, which is
 * the harmless failure. The other order would leave a page with no content at
 * all.
 *
 * Google renders the page and *then* indexes it, and it does not run this in a
 * way that can hide the copy from itself: the removal only happens when React
 * has produced a larger subtree, so there is always a full copy of the content in
 * the DOM while the page is being read.
 */
const MIN_MOUNTED_CHARS = 600;
const GIVE_UP_AFTER_MS = 15000;

function retirePrerenderedCopy(): void {
  const copy = document.querySelector('[data-prerender]');
  if (!copy) return;

  const startedAt = Date.now();
  const check = () => {
    const mountedChars = rootElement?.textContent?.trim().length ?? 0;
    if (mountedChars >= MIN_MOUNTED_CHARS) {
      copy.remove();
      return;
    }
    if (Date.now() - startedAt > GIVE_UP_AFTER_MS) return;
    window.setTimeout(check, 150);
  };

  check();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', retirePrerenderedCopy, { once: true });
} else {
  retirePrerenderedCopy();
}
