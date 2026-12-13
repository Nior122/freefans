# Moving FansLeak to a new Cloudflare account

A step-by-step runbook for taking the website (and, only if you choose to, the
contact bot) from one Cloudflare account to another.

Written after a failed migration where the new project was created as a
**Worker** and its build died with:

```
Executing user deploy command: npx wrangler deploy
✘ [ERROR] The version of Vite used in the project ("5.4.21") cannot be automatically configured.
        Please update the Vite version to at least "6.0.0" and try again.
Failed: error occurred while running deploy command
```

Read [Why that error happened](#why-that-error-happened) first — the obvious fix
for it is the wrong fix for this project.

---

## Why that error happened

Two separate mistakes were stacked on top of each other:

1. **The new project was a Worker, not a Pages project.** The build log's
   `npx wrangler deploy`, `Worker Name: freefans` and framework auto-detection
   are all Workers Builds behaviour.
2. **Wrangler ran its own Vite auto-setup** (because the repo had no Wrangler
   config at the root). That auto-setup only supports Vite 6+, and this project
   was on Vite 5.4.21.

**The build itself was never broken.** The log says
`Success: Build command completed` before the deploy step failed.

> ### Do not "fix" this with a static-assets `wrangler.jsonc`
>
> The widely repeated answer to this exact error is to add
>
> ```jsonc
> { "name": "freefans", "assets": { "directory": "./dist" } }
> ```
>
> That makes `wrangler deploy` succeed — **and silently deploys the site as a
> static-only Worker**. This project is not static: `functions/` holds the entire
> admin panel, the scraper, `/api/health`, the dynamic profile pages and the
> sitemap/catalogue endpoints. As a static Worker they do not exist, the build
> reports success, and you only find out when `/admin` is dead.
>
> This repo deliberately has **no root Wrangler config**. Keep it that way for
> the website; the only Wrangler config is `contact-bot/wrangler.toml`.

For reference, the live site proves it is Pages + Functions:

```bash
curl https://fansleak.pages.dev/api/health
# {"ok":true,"databaseConfigured":true,"authConfigured":true}
```

---

## What must be recreated on the new account

| Thing | Old value | Where it lives | Notes |
| --- | --- | --- | --- |
| Pages project | `fansleak` | Cloudflare Pages | The website. Create this, not a Worker. |
| Pages D1 database | `fansleak-site-cms` | D1, bound as **`SITE_DB`** | Website profiles/adverts/settings only. |
| Bot Worker | `fansleak-contact-bot` | Workers, `contact-bot/wrangler.toml` | Optional — see step 8. |
| Bot D1 database | `fansleak-contact-requests` | D1, bound as **`DB`** | Holds orders, requests, receipts. |
| GitHub secrets | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub repo settings | Account id is now required; it is no longer pinned in `wrangler.toml`. |

Two code-level changes made for this migration (already in the repo):

- `services/mockData.tsx` reads the hidden-profile list from
  `VITE_CONTACT_BOT_URL` when it is set, falling back to the previous host.
- `contact-bot/wrangler.toml` no longer pins `account_id`, and the bot's public
  CORS allow-list now follows its `SITE_URL`/`PUBLIC_ALLOWED_ORIGINS` instead of
  a hardcoded `https://fansleak.pages.dev`.

---

## Step 1 — Create the Pages project (not a Worker)

Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** →
**Connect to Git**.

If the dashboard pushes you toward **Workers Builds** ("Create a Worker",
`npx wrangler deploy` as the deploy command), back out and use
**Pages → Connect to Git**. Newer dashboards default to Workers.

Project settings:

| Setting | Value |
| --- | --- |
| Framework preset | `Vite` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Root directory | *(empty / repo root)* |
| Deploy command | **leave empty** — Pages does not need one |

### If you cannot create a Pages project

Cloudflare has been steering accounts toward Workers, and on some accounts the
Pages option is not offered for a new project. In that case **stop and tell me
before adding any Wrangler config**. Serving this app correctly as a Worker
requires a small adapter that runs the existing `functions/` handlers on top of
`env.ASSETS`, so `/admin` and the other Pages Functions keep working. That is a
separate, reviewable change — do not deploy a static-only Worker in the meantime.

## Reference configuration (working old-account project)

Settings → **Variables and secrets**:

| Type | Name | Value |
| --- | --- | --- |
| Text | `ADMIN_USERNAME` | the admin login name |
| Secret | `ADMIN_PASSWORD` | the new password |
| Secret | `ADMIN_SESSION_SECRET` | 32+ random characters |
| Text | `NODE_VERSION` | `22` |
| Text | `SITE_URL` | `https://fansleak.pages.dev` |

Settings → **Bindings**:

| Type | Name | Value |
| --- | --- | --- |
| D1 database | `SITE_DB` | `fansleak-site-cms` |

Settings → **Build**:

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Build output | `dist` |
| Root directory | *(empty)* |
| Production branch | `fan` |
| Build comments | Enabled |
| Build cache | Disabled |

Settings → **Runtime**: placement *Default*, compatibility date `2026-10-22`.

## Step 2 — Environment variables and secrets (Pages)

Pages project → **Settings → Variables and Secrets → Production**.

| Name | Type | Required | Value |
| --- | --- | --- | --- |
| `SITE_URL` | Text | Yes | `https://fansleak.pages.dev`, or the custom domain if you have moved it. |
| `ADMIN_USERNAME` | **Text** (not Secret) | Yes | Admin username. Plain text is fine and easier to correct later — it is a login name, not a credential. |
| `ADMIN_PASSWORD` | Secret | Yes (unless hashing) | New strong admin password. |
| `ADMIN_SESSION_SECRET` | Secret | Yes | 32+ random characters. |
| `VITE_CONTACT_BOT_URL` | Text | Only if the bot moved too | e.g. `https://fansleak-contact-bot.<new-subdomain>.workers.dev` |
| ~~`VITE_TELEGRAM_BOT_USERNAME`~~ | — | No longer used. Every Telegram link now opens the `@Amateurbae` channel, set in `services/telegramLinks.ts`. Delete the variable if it is set. | — |
| `ADMIN_SESSION_HOURS` | Text | No | Default `8`. |
| `SCRAPER_MAX_ITEMS` / `SCRAPER_MAX_PAGES` / `SCRAPER_USER_AGENT` | Text | No | Scraper tuning; defaults are fine. |

`VITE_*` values are compiled into the JavaScript at build time, so changing one
requires a **new deployment**, not just a restart. `NODE_VERSION` (`22`) is also
optional but recommended, so the build does not drift to a newer Node major.

**Each environment is separate.** A variable added to *Production* does nothing
for a *Preview* deployment. A preview will report
`{"ok":true,"databaseConfigured":false,"authConfigured":false}` even when
Production is fully configured — that is expected, not a bug.

**Verify the environment after saving.** The health endpoint tells you which
environment the current host belongs to:

```bash
curl https://fansleak.pages.dev/api/health
# fully configured: {"ok":true,"databaseConfigured":true,"authConfigured":true}
```

If it still reports `false` after adding everything, the deployment that host
points at is a **preview** deployment, not Production.

Never commit any of these values to Git, and never paste secrets into an issue
or chat.

## Step 3 — Create and bind the website D1 database

1. **Workers & Pages → D1 SQL database → Create** → name it `fansleak-site-cms`.
2. Pages project → **Settings → Bindings → Add → D1 database**.
3. Variable name exactly **`SITE_DB`** (this is a binding, not a text variable).
4. Select `fansleak-site-cms`, environment **Production**.

The Functions run `CREATE TABLE IF NOT EXISTS` on first use, so a fresh empty
database starts working without manual SQL. To create the tables up front:

```bash
npx --yes wrangler@4 d1 execute fansleak-site-cms --remote --file=website-cms/schema.sql
```

**Do not** run `contact-bot/` migrations against this database, and do not point
`SITE_DB` at the bot's database. They are separate by design.

## Step 4 — Deploy and verify the website

Push to the Pages production branch (or use **Retry deployment**).

Verify in this order — each one exercises a different part of the stack:

1. **Build log** shows `Success: Build command completed` **and** a successful
   deploy line. If the log mentions `wrangler deploy`, this is the wrong project
   type — go back to step 1.
2. `/` loads with images.
3. `/api/health` returns `{"ok":true,"databaseConfigured":true,"authConfigured":true}`.
   - `databaseConfigured:false` → the `SITE_DB` binding is missing or misnamed.
   - `authConfigured:false` → admin vars/secrets are missing.
4. `/admin/` accepts the new username and password.
5. `/sitemap.xml` lists your **real** host (never a `<hash>.pages.dev` alias),
   and `/contact-catalogue.json` returns 128 profiles.
6. A profile page such as `/profile/shiftymine/` shows 200 posts.

If `/api/health` 404s entirely, the Functions are not being picked up: the
project is a Worker, or `functions/` was not present at the deployed commit.

## Step 5 — Point DNS / the custom domain (optional, do it last)

Pages project → **Custom domains → Set up a domain**. Then set `SITE_URL` to
the custom domain and redeploy, so canonicals, robots.txt and the sitemap all
switch to it in one go.

There is a bonus to leaving `pages.dev`: the runbook in the main `README.md`
explains that a `pages.dev` host is not a zone you own, so you cannot tune WAF
or bot settings for it. A custom domain gives you those controls.

---

## Step 6 — The contact bot (optional)

Only needed if the bot is moving as well. Skip if it stays on the old account.

1. **Do not** delete the old account until you have a verified backup. Deleting
   it destroys every D1 database on it — orders, customers, receipts,
   `creator_contacts` — and none of that can be rebuilt from this repo. Follow
   [`BACKUP-AND-RESTORE.md`](BACKUP-AND-RESTORE.md), and gate the deletion on
   `node scripts/restore-contact-bot.mjs --dir <backup>`, which fails when a dump
   is missing, empty, or short of a critical table.
2. Create a D1 database `fansleak-contact-requests` on the new account.
3. Either sign in with `wrangler login` (so Wrangler resolves the account
   itself), or add these GitHub repository secrets:
   - `CLOUDFLARE_API_TOKEN` — new account, Workers + D1 permissions.
   - `CLOUDFLARE_ACCOUNT_ID` — new account id.
4. Run the **Deploy FansLeak contact bot** workflow (workflow_dispatch).

   It now fails fast in the preflight step if `CLOUDFLARE_ACCOUNT_ID` is
   missing, instead of silently targeting a deleted account.
5. The workflow reconnects the Telegram webhook to
   `https://fansleak-contact-bot.<new-subdomain>.workers.dev/telegram/webhook`
   automatically.
6. Set `VITE_CONTACT_BOT_URL` on Pages to that new worker URL and redeploy, so
   admin profile-hiding works site-wide again.
7. Update the bot's `SITE_URL` var (in `contact-bot/wrangler.toml`) if the
   website host changed, so its public CORS allow-list and catalogue fetch point
   at the right site.

### Order of operations that avoids downtime

```
new bot deployed and /health OK on new account
  → Telegram webhook moved (workflow does this)
  → VITE_CONTACT_BOT_URL updated on Pages + redeploy
  → customer-facing checks pass
  → only then retire the old account
```

Deleting the old account first is the one irreversible step here. It takes the
Telegram webhook and the order database with it.

---

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Vite ... cannot be automatically configured` | Worker project, no root Wrangler config | Create a **Pages** project (step 1). Do not add a static-assets config. |
| Build succeeds, deploy fails, log mentions `wrangler deploy` | Worker project | Same as above. |
| `/admin` loads but every action says API unavailable | Functions not served (static-only Worker) | Recreate as Pages. |
| `/api/health` shows `databaseConfigured:false` | `SITE_DB` binding missing or named differently | Step 3 — binding, not text variable. |
| `/api/health` shows `authConfigured:false` | Admin secrets missing | Step 2. |
| Hidden profiles stop applying across browsers | Page can't reach the bot, or CORS rejected | Set `VITE_CONTACT_BOT_URL`, redeploy, and set the bot's `SITE_URL`. |
| Bot deploy fails on auth/account | `account_id` no longer pinned | Add `CLOUDFLARE_ACCOUNT_ID` secret (step 6). |

## Tests that cover this migration

- `tests/contact-bot.test.ts` → *hidden-profiles CORS follows SITE_URL and echoes
  only allowed origins* — fails if the CORS host is hardcoded again.
- `tests/profile-uniqueness.test.mjs` — profile ids and the contact catalogue stay
  in sync, so a post-migration deploy cannot ship duplicate or missing profiles.
