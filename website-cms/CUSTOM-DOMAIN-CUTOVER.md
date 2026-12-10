# Moving the site to `fans.amateurbae.com`

The site lives on the **subdomain `fans.amateurbae.com`**, not the apex. That
choice simplifies two steps and changes others:

- **No nameserver move is required.** A subdomain does not need to be a
  Cloudflare zone. A CNAME from your DNS provider to `fansleak.pages.dev` is
  enough. (An apex domain *does* require the zone on the same account - that is
  the step the subdomain lets you skip.)
- **The apex `amateurbae.com` stays free**, for a future landing page, email, or
  nothing at all. It does not serve this site.
- **No `www`.** `www.fans.amateurbae.com` does not exist and must not be created;
  the only hostname to redirect away from is `fansleak.pages.dev`.

This is the ordered cutover. **Do not skip to step 5** — telling Google that
`fans.amateurbae.com` is canonical *before* that hostname actually serves the
site makes Google drop the pages it can currently see.

Nothing here requires a code change. Two build-time variables do the work:

| Variable | Value | Why |
| --- | --- | --- |
| `SITE_URL` | `https://fans.amateurbae.com` | Every canonical, sitemap URL, `og:url` and `robots.txt` line is built from it |
| `GOOGLE_SITE_VERIFICATION` | *(usually not needed)* | Only if you verify the new domain as a **URL-prefix** property. A **Domain** property needs no token |

Both are read at build time, so they take effect on the next deployment, not on
save.

---

## Phase 1 — make the subdomain serve the site

1. **Buy `amateurbae.com`.** The site will live at `fans.amateurbae.com`; the
   apex itself serves nothing.

2. **In Cloudflare: Pages → `fansleak` → Custom domains → Set up a domain** →
   enter `fans.amateurbae.com` → Continue.

   Cloudflare now shows the DNS record you need. Two paths, both valid:

   **Path A - the domain is (or will be) a Cloudflare zone.** Add `amateurbae.com`
   as a zone on the same account and point the registrar's nameservers at
   Cloudflare. Turn **DNSSEC off at the registrar first** - changing nameservers
   with DNSSEC active makes the domain unreachable. Cloudflare then creates the
   record for you automatically.

   **Path B - keep DNS at your registrar (simpler for a subdomain).** Leave the
   nameservers alone. At your DNS provider, add:

   | Type | Name | Value | TTL |
   | --- | --- | --- | --- |
   | CNAME | `fans` | `fansleak.pages.dev` | Auto / 3600 |

   Delete any existing `A`, `AAAA` or `CNAME` on the name `fans` first - a parking
   page record will shadow this and produce a 522.

   Path B is fewer moving parts and is the reason a subdomain is easier than an
   apex. You can move DNS to Cloudflare later without changing anything the site
   does.

3. **Wait for the custom domain to read Active** in Pages. Then the certificate is
   issued automatically - usually minutes. If it sits at "Verifying", the CNAME
   is missing or not resolving yet.

4. **Enable SSL/TLS → Edge Certificates → Always Use HTTPS** (only applies if the
   zone is on Cloudflare, i.e. Path A; on Path B Cloudflare Pages still serves
   HTTPS with a valid certificate).

5. **Confirm it actually serves before touching config.** In a normal browser,
   with no cache:

   ```
   https://fans.amateurbae.com/
   https://fans.amateurbae.com/profile/hannahowo/
   ```

   Both must load the real site. If you get 522, the CNAME was created before the
   custom domain was added in step 2 - remove and re-add it in the Pages dashboard.

## Phase 2 — point the site at the new domain

6. **Pages → `fansleak` → Settings → Variables and Secrets → Production**:
   add `SITE_URL = https://fans.amateurbae.com`. **Do not** add a trailing slash.

7. **Redeploy** (Deployments → Retry deployment, or push any commit).

8. **Verify the deploy**, which is the whole point of this exercise:

   ```
   curl -s https://fans.amateurbae.com/sitemap.xml | head -5
   ```

   - Every `<loc>` must start with `https://fans.amateurbae.com/`
   - **No** `*.pages.dev` anywhere in it

   ```
   curl -s https://fans.amateurbae.com/profile/hannahowo/ | grep -o '<link rel="canonical"[^>]*>'
   ```

   - Must be `https://fans.amateurbae.com/profile/hannahowo/`

   The build also checks this itself: `npm run check-seo` fails the build if any
   sitemap URL is off-host.

9. **Retire the old address.** Cloudflare → **Bulk Redirects** → create a list:
   source `fansleak.pages.dev`, target `https://fans.amateurbae.com`, **301**, with
   *Preserve query string*, *Subpath matching* and *Preserve path suffix* ticked.
   Then create a rule that uses the list.

   Without this, both hosts serve the same pages and search signals split
   between them.

10. **Search Console** (as `fans.amateurbae.com` becomes primary):
    - A **Domain property** for `amateurbae.com` covers `fans.amateurbae.com` and
      every other subdomain, and verifies by **DNS TXT record** - no token in the
      HTML. This is the recommended property for a subdomain.
    - Alternatively add a **URL-prefix property** for `https://fans.amateurbae.com/`
      and set `GOOGLE_SITE_VERIFICATION` to the token it gives you in the Pages
      build variables.
    - Submit `https://fans.amateurbae.com/sitemap.xml`.
    - URL Inspection → `https://fans.amateurbae.com/` → **Request indexing**.
    - In the **old** `fansleak.pages.dev` property: **Settings → Change of
      Address** → select the new property. This transfers existing indexing. It
      only works while both properties are verified, so do it before removing
      anything.

11. **Telegram bot** (Workers → `fansleak-contact-bot` → Settings → Variables):
    set `SITE_URL = https://fans.amateurbae.com` so its "Visit the website" buttons
    point at the new domain. If you use `PUBLIC_ALLOWED_ORIGINS`, add
    `https://fans.amateurbae.com` there too. Redeploy the worker.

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
