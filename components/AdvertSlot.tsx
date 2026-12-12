import React, { useEffect, useMemo, useRef } from 'react';
import { ExternalLink } from 'lucide-react';
import { useMockData } from '../services/mockData';
import { isAdvertLive } from '../services/cms';
import type { Advert, AdvertPlacement } from '../types';

const NetworkAdvert = ({ advert }: { advert: Advert }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const injectedRef = useRef(false);
  const injectionKey = `${advert.id}:${advert.updatedAt || ''}:${advert.scriptUrl || ''}:${advert.code?.length || 0}`;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || injectedRef.current) return;
    injectedRef.current = true;
    container.replaceChildren();

    const appendScript = (source: HTMLScriptElement | null, src?: string) => {
      const script = document.createElement('script');
      if (source) {
        for (const attr of Array.from(source.attributes)) script.setAttribute(attr.name, attr.value);
        script.textContent = source.textContent;
      }
      if (src) {
        script.src = src;
        /**
         * Not `async`.
         *
         * Provider renderers measure the slot element (width/height) when they
         * run. A below-the-fold slot is measured while the page is still
         * settling, and an async script can execute mid-layout and read the
         * wrong dimensions - or run before the container exists at all. The
         * script is appended inside a layout-effect-adjacent pass, so ordered
         * execution is both safer and what the snippets assume.
         */
        script.async = false;
      }
      container.appendChild(script);
    };

    if (advert.scriptUrl) appendScript(null, advert.scriptUrl);

    /* Legacy rows stored a bare tag URL in `code`. Injecting it as markup makes
       a text node, which does nothing - the advert was "live" and invisible.
       Treat a lone URL as the script URL it clearly is. */
    const legacyUrl = (advert.code || '').trim();
    const codeIsBareUrl = Boolean(legacyUrl) && !legacyUrl.includes('<') && !/\s/.test(legacyUrl) && /^https?:\/\//i.test(legacyUrl);
    if (codeIsBareUrl) {
      if (!advert.scriptUrl) appendScript(null, legacyUrl);
    } else if (advert.code) {
      const template = document.createElement('template');
      template.innerHTML = advert.code;
      for (const node of Array.from(template.content.childNodes)) {
        if (node instanceof HTMLScriptElement) appendScript(node);
        else container.appendChild(node.cloneNode(true));
      }
    }

    return () => {
      injectedRef.current = false;
      container.replaceChildren();
    };
  }, [injectionKey]);

  return <div ref={containerRef} data-advert-id={advert.id} data-advert-kind={advert.kind} className="fansleak-network-advert" />;
};

const ManagedAdvert = ({ advert }: { advert: Advert }) => {
  const compact = advert.placement === 'sidebar';
  const content = (
    <>
      {advert.videoUrl ? (
        <video
          src={advert.videoUrl}
          poster={advert.imageUrl || undefined}
          autoPlay
          muted
          loop
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : advert.imageUrl ? (
        <img
          src={advert.imageUrl}
          alt={advert.headline || advert.title}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-transparent" />
      <div className="relative flex h-full flex-col justify-end p-4 text-white">
        {advert.headline && <p className={`${compact ? 'text-base' : 'text-xl'} font-black leading-tight`}>{advert.headline}</p>}
        {advert.description && <p className="mt-1 line-clamp-2 text-sm text-white/75">{advert.description}</p>}
        {advert.destinationUrl && (
          <span className="mt-3 inline-flex w-fit items-center gap-2 rounded-full bg-red-600 px-4 py-2 text-xs font-black uppercase tracking-wide text-white shadow-lg shadow-red-950/40">
            {advert.ctaLabel || 'Visit sponsor'} <ExternalLink size={14} />
          </span>
        )}
      </div>
    </>
  );

  const className = `group relative block overflow-hidden rounded-2xl bg-[#12090b] shadow-xl shadow-black/40 ${compact ? 'min-h-44' : 'min-h-48 md:min-h-56'}`;
  return advert.destinationUrl ? (
    <a href={advert.destinationUrl} target="_blank" rel="nofollow sponsored noopener noreferrer" className={className} aria-label={advert.headline || advert.title}>
      {content}
    </a>
  ) : (
    <div className={className}>{content}</div>
  );
};

export const AdvertSlot = ({
  placement,
  className = '',
  limit,
}: {
  placement: AdvertPlacement;
  className?: string;
  limit?: number;
}) => {
  const { adverts } = useMockData();
  const visible = useMemo(() => {
    const filtered = adverts
      .filter(advert => advert.placement === placement && isAdvertLive(advert))
      /**
       * A network advert with nothing to inject still creates a container.
       *
       * That is not harmless: provider scripts look for a slot element and
       * render into the first one they find, so an empty record left behind in
       * an earlier placement swallows the render that belonged to a real advert
       * further down the page - the "it shows on top but not at the bottom"
       * symptom. An empty container can also reserve a blank box on its own.
       * Records like these are placeholders, not adverts, so they render
       * nothing at all.
       */
      .filter(advert => advert.kind === 'managed' || Boolean(advert.scriptUrl) || Boolean((advert.code || '').trim()))
      .sort((a, b) => a.priority - b.priority || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    /**
     * One advert per *type* within a placement, never one per placement.
     *
     * `global` is wired without a limit and holds adverts that were never
     * alternatives to each other: a popunder and a social bar are different
     * formats that the provider serves independently, and letting one suppress
     * the other meant that raising or lowering a priority number silently
     * switched off a whole format. Two records of the *same* kind in one
     * placement are still rivals, and there priority decides which serves -
     * two scripts of one format in one container would race, and whichever
     * finished first would take the slot.
     */
    const cap = typeof limit === 'number' ? limit : Number.POSITIVE_INFINITY;
    const served: typeof filtered = [];
    const kindsTaken = new Set<string>();
    for (const advert of filtered) {
      const key = `${advert.kind}:${advert.placement}`;
      if (kindsTaken.has(key)) continue;
      kindsTaken.add(key);
      served.push(advert);
      if (served.length >= cap) break;
    }
    return served;
  }, [adverts, placement, limit]);

  if (!visible.length) return null;

  if (placement === 'global') {
    return (
      <div className={className} aria-hidden="true">
        {visible.map(advert => <NetworkAdvert key={advert.id} advert={advert} />)}
      </div>
    );
  }

  return (
    <section aria-label="Advertisements" className={`space-y-4 ${className}`}>
      {visible.map(advert => advert.kind === 'managed'
        ? <ManagedAdvert key={advert.id} advert={advert} />
        : <NetworkAdvert key={advert.id} advert={advert} />)}
    </section>
  );
};
