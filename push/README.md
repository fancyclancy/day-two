# Day Two push server

A Cloudflare Worker that sends Day Two's reminders as Web Push, because an iPhone Home Screen web app can receive a push but can't schedule a notification itself. See PLAN.md, phase 8.

| File | What it does |
|---|---|
| `src/worker.js` | API (`POST /subscribe`, `PUT /reminders`, `POST /done`, `POST /test`, `DELETE /subscribe`) and the 5-minute cron that sends due reminders |
| `src/webpush.js` | VAPID (ES256 JWT) and aes128gcm payload encryption with Web Crypto only, no npm packages |
| `src/schedule.js` | Is a reminder due? Wall-clock time in the phone's own zone, 15-minute catch-up window |
| `schema.sql` | D1 tables `devices` and `reminders` |
| `src/sync.js` | Sync API under `/sync/` (accounts, encrypted records, encrypted media files in R2, usage); see the comment at its top |
| `sync-schema.sql` | D1 `day-two-sync`: `users`, `records`, `blobs` |
| `make-vapid.mjs` | Makes the VAPID key pair once into `.dev.vars` (gitignored) and prints the public key |
| `test/` | `npm test`: encryption checked against `http_ece`, the VAPID token against Node's ECDSA, the schedule (zones, weekdays, midnight, DST). `test/e2e.mjs`: the whole flow against `npm run dev` with a fake push service that decrypts each push |

## What the server holds

The push address Apple gave the phone, reminder schedules (time, days, zone, journal id, pack), the public prompt text the phone picked for the coming days, and the dates "already written" applied. Nothing written in the journal. The phone authenticates with a random device id and key it makes itself; the server keeps only the key's SHA-256.

## Message the phone receives

```json
{"title": "Gratitude", "body": "What made you smile today?", "tag": "r-gratitude",
 "url": "#/new?j=<journal>&p=<prompt id>&r=<reminder id>", "reminder": "gratitude", "date": "2026-12-16"}
```

Reminder sent by the app in `PUT /reminders`: `{id, name, time: "21:00", days: [0-6, 0 = Sunday], journal, pack, on, skip, prompts: {"YYYY-MM-DD": {id, text}}}`. Without a prompt for the day the body is "A few minutes for today's page."

## Local testing

    npm install
    node make-vapid.mjs                       # once; refuses to replace an existing key
    npx wrangler d1 execute day-two-push --local --file schema.sql
    npm run dev                               # then, in another terminal:
    node test/e2e.mjs

`test/fake-phone.mjs` is the same fake push service on its own, for testing the app in the preview: it prints a subscription to hand the page and writes each decrypted push to `.wrangler/fake-phone.log` (see the app's CLAUDE.md).

`.dev.vars` also sets `DEV=1` (enables `POST /__run?time=<ms>`, which runs the cron at a chosen moment) and `DEV_PUSH_HOSTS=localhost:8799`. Neither exists in the deployed Worker.

**Live:** https://day-two-push.fancyclancy.workers.dev (Cloudflare account `0293184927024b4cd3a3596108876acf`, D1 `day-two-push`, cron `*/5 * * * *`). Redeploy after a change with `npx wrangler deploy` (no prompts: `workers_dev` and `preview_urls` are set in `wrangler.toml`).

## First deploy (done 2026-12-16; after the owner has a Cloudflare account and has run `npx wrangler login` here)

    npx wrangler d1 create day-two-push       # put the printed database_id in wrangler.toml
    npx wrangler d1 execute day-two-push --remote --file schema.sql
    npx wrangler secret put VAPID_PRIVATE_JWK # paste the JSON from .dev.vars
    npx wrangler deploy                       # prints https://day-two-push.<account>.workers.dev

Keep `.dev.vars` safe (or the secret in Cloudflare): a new VAPID key means every phone has to turn reminders on again.

## Sync (phase 9)

Encrypted journal copies for each person's devices: D1 `day-two-sync` (binding `SYNC`) and R2 `day-two-media` (binding `MEDIA`). The server never sees a passphrase or an encryption key, only ciphertext. Local test: `npx wrangler d1 execute day-two-sync --local --file sync-schema.sql`, `npm run dev`, then `node test/sync-e2e.mjs`. Against the live Worker: `SYNC_URL=https://day-two-push.fancyclancy.workers.dev node test/sync-e2e.mjs` (it deletes the accounts it makes).

First deploy (done 2026-12-20, after the owner switched on R2 in the Cloudflare dashboard):

    npx wrangler r2 bucket create day-two-media
    npx wrangler d1 execute day-two-sync --remote --file sync-schema.sql
    npx wrangler secret put SYNC_INVITE      # the invite code people need to make an account (copy in .dev.vars)
    npx wrangler deploy
