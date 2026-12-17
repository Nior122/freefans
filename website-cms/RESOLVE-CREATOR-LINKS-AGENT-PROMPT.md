# Agent hand-off: fill in the creator links

> **You probably do not need this document any more.** A GitHub Actions workflow
> now does the job on GitHub's network:
> `.github/workflows/resolve-creator-links.yml` → Actions → **Resolve creator links**
> → *Run workflow*. It runs weekly on its own and commits
> `services/creator-links.json` + `reports/creator-links.txt`.
>
> Keep this prompt for the case where the workflow cannot be used (for example the
> repository's Actions are restricted), or for a one-off re-check with a specific
> list of ids.


Paste the block below into an agent that has network access and your Cloudflare
API access. It is written to be executed, not interpreted — every command is exact
and every acceptance check is verifiable.

---

## PROMPT — copy from here

You are working in the repository `Nior122/freefans` on branch `fan`.

### Context

The website is `https://fansleak.pages.dev`, a Cloudflare **Pages** project
(Functions live in `functions/`, the CMS database is the D1 binding `SITE_DB`).

Each profile page has a **Subscribe** button. It currently points at a Telegram
bot for every profile. The feature to point it at the creator's own platform page
is already merged; the only missing piece is data in
`services/creator-links.json`, which currently contains `"links": {}`.

Link resolution works like this: the site's media comes from `coomer.st`, which
indexes a creator as `https://coomer.st/<service>/user/<handle>`. The public page
is the same service and handle on the real platform:

| coomer | public URL |
| --- | --- |
| `coomer.st/onlyfans/user/belledelphine` | `https://onlyfans.com/belledelphine` |
| `coomer.st/fansly/user/CalistaMelissa` | `https://fansly.com/CalistaMelissa` |
| `coomer.st/candfans/user/<handle>` | `https://candfans.jp/<handle>` |

This mapping is already implemented in `services/creatorLinks.ts` and used by
`scripts/resolve-creator-links.mjs`. **Do not reimplement it, and do not
hand-write URLs into the JSON.**

### Goal

Populate `services/creator-links.json` for the site's profiles, then deploy, so
each Subscribe button opens the creator's platform page. Profiles that cannot be
resolved must keep the Telegram fallback — that is existing, correct behaviour,
not a failure.

### Steps

1. **Check out and install**

   ```bash
   git fetch origin fan && git checkout fan && git pull --ff-only
   npm ci --ignore-scripts
   ```

2. **Confirm the resolver works before trusting it**

   ```bash
   node scripts/resolve-creator-links.mjs --ids belledelphine,hannahowo --dry-run
   # (via npm it needs the extra -- : npm run resolve-creator-links -- --ids belledelphine,hannahowo --dry-run)
   ```

   Expected: two `https://onlyfans.com/...` lines and no `ERROR fetch failed`.
   If every line says `ERROR fetch failed`, this environment cannot reach
   `coomer.st` — stop and report that; do not continue, and do not substitute
   guessed URLs.

3. **Run the resolver for all profiles**

   ```bash
   npm run resolve-creator-links 2>&1 | tee /tmp/creator-links-run.txt
   ```

   It paces itself (about 700 ms between searches, ~128 profiles ≈ 2 minutes).
   It writes `services/creator-links.json` and prints:
   - one `id -> https://...` line per resolved profile
   - `id: UNRESOLVED (reason) candidates: ...` for the rest
   - a final `resolved N, unresolved M, errors E` summary

4. **Review the output — this is the step that matters**

   ```bash
   python3 - <<'PY'
   import json
   d = json.load(open('services/creator-links.json'))
   print('resolved  ', len(d['links']))
   print('unresolved', len(d['unresolved']))
   print('errors    ', len(d['errors']))
   for i, r in d['links'].items():
       print(f"{i:22} {r['service']:9} {r['url']}" + ('   [multiple matches]' if r.get('alternatives') else ''))
   for u in d['unresolved']:
       print('UNRESOLVED', u['id'], u['reason'], u.get('candidates', []))
   PY
   ```

   Then inspect for these known traps and fix them **in the JSON by hand**, not
   by changing the resolver:

   - `sweetiefox` may resolve to `sweetiefox_of`. That is correct — coomer
     indexed her under that handle. Leave it.
   - `calistamelissa` has two entries (Fansly `CalistaMelissa`, OnlyFans
     `freecalistamelissa`). The resolver prefers an exact-id match; if it picks
     the wrong one, correct `services/creator-links.json` for that id.
   - `zara_sky`, `lunaray_x`, `pixel_vixen` are placeholder profiles (renamed
     2026-12-17 from `profile-1`/`profile-2`/`profile-3`, which 301-redirect to
     them), not real creators. They must end up unresolved, not mapped to a
     real person.
   - Any profile whose `service` is `fansly` with a **numeric** handle is
     deliberately rejected (no public equivalent). Leave it unresolved.

5. **Validate**

   ```bash
   npx tsc --noEmit
   npm test
   npm run build
   ```

   All three must pass. `npm test` includes `tests/creator-links.test.mjs`, which
   rejects unsafe URLs and proves the fallback behaviour.

6. **Commit and deploy**

   ```bash
   git add services/creator-links.json
   git commit -m "Resolve creator links from coomer for Subscribe buttons"
   git push origin fan
   ```

   Cloudflare Pages builds `fan` automatically. If the project does not
   auto-deploy, trigger a deployment in the dashboard for the project on account
   `87f295ad35ffb84fc70f7776ec24fd71` (project `fansleak`, production branch `fan`).

   **Do not** run `wrangler deploy` from the repository root. This repo has no
   root Wrangler config on purpose: deploying the built `dist/` as a Worker
   produces a static-only site and kills `functions/` (the whole admin panel).
   If a Worker project named `freefans` still exists on the account, ignore it —
   it is not this site.

7. **Verify on production** (all four must hold)

   ```bash
   # a) health: both flags true
   curl -s https://fansleak.pages.dev/api/health

   # b) a resolved profile: Subscribe must be the platform URL, not t.me
   curl -s https://fansleak.pages.dev/profile/belledelphine/ | grep -o 'https://onlyfans.com/[a-z0-9._-]*' | head -1

   # c) an unresolved profile: Subscribe must still be the bot
   curl -s https://fansleak.pages.dev/profile/zara_sky/ | grep -o 'https://t.me/[^"]*' | head -1

   # d) the deployed link map matches the committed file
   curl -s https://fansleak.pages.dev/assets/ >/dev/null; \
   git show HEAD:services/creator-links.json | head -5
   ```

   Report the exact output of (a), (b) and (c). If (b) prints nothing, the map
   did not reach the build — report that rather than claiming success.

### Hard rules

- **Never invent a creator URL.** If it is not derived from a coomer result,
  leave the profile unresolved. A wrong link sends visitors to a stranger.
- Do not modify `services/creatorLinks.ts`, `scripts/resolve-creator-links.mjs`
  or `components/ProfilePage.tsx` to make data fit. If the resolver is wrong,
  report it; do not patch around it.
- Do not touch the Telegram bot's Worker, its D1 database, or any Cloudflare
  secrets. This task is website data plus a Pages deployment.
- Do not add a `wrangler.toml`/`wrangler.jsonc` at the repository root.
- Do not force-push, do not rewrite `fan` history.
- If a check fails, stop and report the failing command and its output. Never
  report "done" on a step you did not observe succeeding.

### Report back with

1. `resolved / unresolved / errors` counts from the run summary
2. The list of resolved profiles and their URLs (or a link to the committed JSON)
3. The list of unresolved ids **with reasons**
4. Output of the four production checks in step 7
5. Anything you corrected by hand in the JSON, and why

## PROMPT — copy to here
