# Moving the site to `amateurbae.com`

The new domain is **`amateurbae.com`** (apex, no `www`). This is the ordered
cutover. **Do not skip to step 6** — telling Google that `amateurbae.com` is
canonical *before* that domain actually serves the site makes Google drop the
pages it can currently see.

Nothing here requires a code change. Two build-time variables do the work:

| Variable | Value | Why |
| --- | --- | --- |
| `SITE_URL` | `https://amateurbae.com` | Every canonical, sitemap URL, `og:url` and `robots.txt` line is built from it |
| `GOOGLE_SITE_VERIFICATION` | *(usually not needed)* | Only if you verify the new domain as a **URL-prefix** property. A **Domain** property needs no token |

Both are read at build time, so they take effect on the next deployment, not on
save.

---

## Phase 1 — make the domain serve the site

1. **Buy `amateurbae.com`**, then **add it as a zone in the same Cloudflare
   account** as the `fansleak` Pages project. An apex domain only works with
   Pages when the zone is on that account — Cloudflare creates the CNAME for you
   via CNAME flattening.

2. **At the registrar:** turn **DNSSEC off** *before* changing nameservers.
   Changing nameservers with DNSSEC active makes the domain unreachable. Then
   replace the nameservers with the pair Cloudflare shows and wait for the zone
   to read **Active** (up to 24h). You can re-enable DNSSEC from Cloudflare later.

3. **Pages → `fansleak` → Custom domains → Set up a domain** → enter
   `amateurbae.com` → Activate. The free certificate is issued automatically;
   wait for status **Active** (usually minutes).

4. **Decide the canonical hostname: apex (`amateurbae.com`).** Then:
   - **Rules → Redirect Rules → Create**: when hostname equals
     `www.amateurbae.com`, redirect **301** to
     `https://amateurbae.com` + original path. Preserve query string.
   - **SSL/TLS → Overview**: mode **Full (strict)**.
   - **SSL/TLS → Edge Certificates**: enable **Always Use HTTPS**.

5. **Confirm it actually serves before touching config.** In a normal browser,
   with no cache:

   ```
   https://amateurbae.com/
   https://amateurbae.com/profile/hannahowo/
   ```

   Both must load the real site. If you get 522, the CNAME was created before the
   custom domain was added in step 3 — remove and re-add it in the Pages dashboard.

---

## Phase 2 — point the site at the new domain

6. **Pages → `fansleak` → Settings → Variables and Secrets → Production**:
   add `SITE_URL = https://amateurbae.com`. **Do not** add a trailing slash.

7. **Redeploy** (Deployments → Retry deployment, or push any commit).

8. **Verify the deploy**, which is the whole point of this exercise:

   ```
   curl -s https://amateurbae.com/sitemap.xml | head -5
   ```

   - Every `<loc>` must start with `https://amateurbae.com/`
   - **No** `*.pages.dev` anywhere in it

   ```
   curl -s https://amateurbae.com/profile/hannahowo/ | grep -o '<link rel="canonical"[^>]*>'
   ```

   - Must be `https://amateurbae.com/profile/hannahowo/`

   The build also checks this itself: `npm run check-seo` fails the build if any
   sitemap URL is off-host.

9. **Retire the old address.** Cloudflare → **Bulk Redirects** → create a list:
   source `fansleak.pages.dev`, target `https://amateurbae.com`, **301**, with
   *Preserve query string*, *Subpath matching* and *Preserve path suffix* ticked.
   Then create a rule that uses the list.

   Without this, both hosts serve the same pages and search signals split
   between them.

10. **Search Console** (as `amateurbae.com` becomes primary):
    - Add a **Domain property** for `amateurbae.com`. Verify with the **DNS TXT
      record** Cloudflare asks for — this covers apex, `www`, and both protocols
      in one property, and needs **no token in the HTML**.
    - Submit `https://amateurbae.com/sitemap.xml`.
    - URL Inspection → `https://amateurbae.com/` → **Request indexing**.
    - In the **old** `fansleak.pages.dev` property: **Settings → Change of
      Address** → select `amateurbae.com`. This transfers existing indexing. It
      only works while both properties are verified, so do it before removing
      anything.

11. **Telegram bot** (Workers → `fansleak-contact-bot` → Settings → Variables):
    set `SITE_URL = https://amateurbae.com` so its "Visit the website" buttons
    point at the new domain. If you use `PUBLIC_ALLOWED_ORIGINS`, add
    `https://amateurbae.com` there too. Redeploy the worker.

---

## Why the verification token is not a blocker

`index.html` ships this token, tied to the current **URL-prefix** property:

```
W8NUKGvl4cHSmctRzfmeO4Gw1zYinIrgFafJi_mMNa0
```

A new **URL-prefix** property would issue a *different* token, and the built HTML
would carry the old one — so Search Console would fail verification. Two ways
out, in order of preference:

1. **Use a Domain property** (step 10). Verification is a DNS TXT record; the HTML
   token is irrelevant and can stay as-is.
2. If you insist on a URL-prefix property, set `GOOGLE_SITE_VERIFICATION` to the
   new token in the Pages build variables. The build injects it into every page
   and `check-seo` verifies it matches, so a wrong token fails the build instead
   of silently failing verification.

---

## What this does *not* fix

- **The site is adult content, so SafeSearch applies.** Pages will not appear for
  users with SafeSearch on, and explicit pages are not eligible for rich results.
  A new domain changes none of that. This is Google policy on explicit content.
- **A new domain has no history.** Ranking begins from zero: expect weeks before
  meaningful indexing and months before real ranking, even with everything above
  done correctly.
- **The entry bundle is ~19 MB (2.8 MB gzipped)** because all 128 galleries ship
  in one chunk. That is a Core Web Vitals penalty on every visit and therefore a
  ranking factor, independent of the domain. Splitting galleries out of
  `services/mockData.tsx` is the next-highest-value change.
