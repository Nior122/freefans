# Backing up and restoring — before you delete an old Cloudflare account

Deleting a Cloudflare account destroys, permanently and immediately:

- every **D1 database** on it, and all the rows inside,
- every **Worker** (including its secrets),
- every **Pages project** and its deployments,
- the **workers.dev subdomain**, which is what the Telegram webhook points at.

None of that is recoverable from this repository. The repo holds *code and
schema*; it does not hold your orders, customers, receipts, drafts or CMS edits.

> **Rule:** do not delete the old account until the checks in
> [Before you delete anything](#before-you-delete-anything) all pass.

---

## What holds real data

| Database | Owner | Tables | What you lose |
| --- | --- | --- | --- |
| `fansleak-contact-requests` | contact bot | 20 tables — `contact_requests`, `service_orders`, `payment_receipt_submissions`, `creator_contacts`, `delivery_drafts`, `admin_*`, `user_language_preferences`, … | Every order, request, receipt, customer language preference and admin draft |
| `fansleak-site-cms` | website | `cms_profiles`, `cms_adverts`, `cms_settings`, `cms_audit_log`, `cms_login_attempts` | Admin profile overlays, adverts, media-locker URL |

`creator_contacts` is the one people forget: it is the only copy of creator
contact details.

---

## Step 1 — Dump both databases

Run this on the **old** account (sign in with `wrangler login`, or pass a token
that still has access to it). Use a private folder, not the repo — `.gitignore`
does not protect a dump you put in a tracked path.

```bash
mkdir -p ~/fansleak-backup && cd ~/fansleak-backup

# Contact bot database (orders, customers, receipts)
npx --yes wrangler@4 d1 export fansleak-contact-requests \
  --remote --output=fansleak-contact-requests.sql

# Website CMS database (profiles, adverts, settings)
npx --yes wrangler@4 d1 export fansleak-site-cms \
  --remote --output=fansleak-site-cms.sql
```

`d1 export` writes plain SQL (`CREATE TABLE` + `INSERT`), which is exactly what
you need to rebuild on another account.

### Verify the dumps before you trust them

A dump that looks fine but is empty is the classic failure here:

```bash
for f in *.sql; do
  echo "== $f: $(wc -c < "$f") bytes, $(grep -c '^INSERT INTO' "$f" || true) INSERT statements"
done

# Spot-check real rows in the data you cannot lose
grep -c "^INSERT INTO .contact_requests" fansleak-contact-requests.sql
grep -c "^INSERT INTO .service_orders"     fansleak-contact-requests.sql
grep -c "^INSERT INTO .creator_contacts"   fansleak-contact-requests.sql
```

If a table you know has rows reports `0`, the export failed — stop and redo it.
Store copies somewhere durable (encrypted drive, private storage). These files
contain customer data: do not commit them, email them, or upload them to a public
location.

## Step 2 — Record the Worker secrets

Secret **values** can never be read back out of Cloudflare — that is the point of
them. Before deleting, open the old account → the `fansleak-contact-bot` Worker →
**Settings → Variables and Secrets** and confirm you still hold each value
elsewhere:

| Secret | Where the value should live |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | BotFather / your password manager |
| `TELEGRAM_WEBHOOK_SECRET` | Your password manager |
| `ADMIN_TELEGRAM_ID` | Known (numeric ID) |
| `SELAR_WEBHOOK_SECRET` | Selar dashboard |
| `SELAR_CHECKOUT_URL`, `SELAR_PRODUCT_ID`, `SERVICE_CHECKOUT_URL`, `SERVICE_PRODUCT_ID` | Selar dashboard / the deploy workflow inputs |

Also record the **non-secret** settings from this repo, which restore
automatically: `contact-bot/wrangler.toml` (D1 binding, `[ai]`, crons, `SITE_URL`,
`PAYMENT_PROVIDER`, `PAYMENT_METHODS`, `AI_MODEL`).

If any secret value is lost, you cannot "reconnect everything" later — you must
regenerate that credential (new bot token via BotFather, new webhook secret, new
Selar secret).

## Step 3 — Record the bot's identity

```bash
# Numeric account id (used by the deploy workflow)
npx --yes wrangler@4 whoami

# workers.dev subdomain — part of the webhook URL
curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain"
```

Write down: account id, workers.dev subdomain, Worker name
(`fansleak-contact-bot`), the D1 database name and its id.

The webhook URL has the form
`https://fansleak-contact-bot.<subdomain>.workers.dev/telegram/webhook`, and it
**changes** when you recreate the Worker on a different account. That is why a
restore always ends with re-running `setWebhook` (step 5), never by assuming the
old URL still works.

## Step 4 — Copy the website CMS data to the new account

The website is already on the new account. If the old CMS database has profiles,
adverts or settings you want to keep, restore the dump into the new
`fansleak-site-cms`:

```bash
# Target the NEW account
npx --yes wrangler@4 d1 execute fansleak-site-cms \
  --remote --file=~/fansleak-backup/fansleak-site-cms.sql
```

If you prefer a clean start, skip this — the bundled catalogue and
`website-cms/schema.sql` rebuild an empty, working CMS on their own.

> If both databases carry the *same* profile rows, restoring the dump can
> reintroduce data the new site has since changed. Restore only if you know the
> old CMS is the newer copy.

---

## Before you delete anything

Tick every line. Each one is a real way people lose data.

- [ ] `fansleak-contact-requests.sql` exists, is non-trivial in size, and its
      `INSERT` counts match what you expect.
- [ ] `fansleak-site-cms.sql` exists **or** you consciously chose a clean CMS.
- [ ] A second copy of both dumps is stored somewhere else (not the same disk).
- [ ] Every bot secret value is recorded or known to be regenerable.
- [ ] Account id, workers.dev subdomain and database ids are written down.
- [ ] The **new** Pages site is live and `/api/health` returns
      `{"ok":true,"databaseConfigured":true,"authConfigured":true}`.
- [ ] You accept that from the moment you delete, the Telegram bot is **offline**
      (its webhook 404s) until you do the restore below.

If you are keeping the bot running, do the restore **before** deletion instead:
create the new database, restore the dump, deploy the Worker, then re-point the
webhook, and only delete once the bot answers on the new account.

---

## Restoring on a fresh account (the "reconnect everything" path)

Run `scripts/restore-contact-bot.mjs` for the interactive checks, or do it by hand:

```bash
# 1. Create the database on the NEW account
npx --yes wrangler@4 d1 create fansleak-contact-requests
#    → copy the printed database_id into contact-bot/wrangler.toml

# 2. Load the data. This can take a while; re-running a partially loaded dump
#    will collide on primary keys — restore into an empty database.
npx --yes wrangler@4 d1 execute fansleak-contact-requests \
  --remote --file=~/fansleak-backup/fansleak-contact-requests.sql

# 3. Re-apply any migrations newer than the dump (idempotent, safe to run)
node scripts/migrate-d1.mjs --remote

# 4. Deploy the Worker (first run the required GitHub secrets, see the runbook)
#    Use the "Deploy FansLeak contact bot" workflow, or:
npx --yes wrangler@4 deploy --config contact-bot/wrangler.toml

# 5. Re-point the Telegram webhook at the NEW workers.dev subdomain
#    (the deploy workflow does this for you; manually it is:)
curl -sS -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  --data-urlencode "url=https://fansleak-contact-bot.<NEW-SUBDOMAIN>.workers.dev/telegram/webhook" \
  --data-urlencode "secret_token=$TELEGRAM_WEBHOOK_SECRET"
```

Then verify, in this order:

1. `https://fansleak-contact-bot.<new-subdomain>.workers.dev/health` returns
   `{"ok":true,...}`.
2. Send the bot a message from your admin Telegram account — it answers.
3. A test order still shows in the admin flow (do **not** create fake production
   orders or use real customer data to test).
4. Website admin → hide one profile → reload in a second browser → still hidden
   (this proves the CORS fix and `VITE_CONTACT_BOT_URL`).

## The one thing a backup cannot bring back

The **workers.dev subdomain**. It is tied to the account. If the old subdomain
appears in any saved link — Telegram webhook, emails, docs, the website's
`VITE_CONTACT_BOT_URL` — all of them point at a host that no longer exists after
deletion. Expect to update them; that is normal, not a failed restore.
