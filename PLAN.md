# Day Two: plan

A personal journaling app modelled on Day One's feature set, built for my iPhone. Same delivery as Oppslag: plain HTML/CSS/JS, no build step, installed from Safari → Add to Home Screen, hosted on GitHub Pages (`fancyclancy/day-two`, public repo holds code only). Entries, audio and photos never leave the phone.

Design references: `design/inspiration/`. **`best.jpg` is the model**; the others are supporting mood.

## Decisions (2026-12-11)

| Topic | Decision |
|---|---|
| Name | **Day Two** |
| Must-haves | Voice memos, Calendar view, Map view |
| Transcription | On-device Whisper **base.en** (~75 MB, English only), downloaded once, runs offline |
| Colour means | **Journal**: each journal has its own colour (Personal, Travel, Dreams…) |
| Also in v1 | Photos, On This Day, weather + place name, tags, search, lock |
| Map | Quiet paper-toned map; pins in journal colours, numbered clusters when zoomed out |
| Lock | Face ID (passkey on this phone) + 6-digit passcode fallback; relocks after a few minutes in the background |
| Backup | Export .zip (entries + audio + photos) **plus a Markdown file per entry**; import restores; monthly reminder |

## Design direction (from `best.jpg`)

- **Full colour fields, carrying meaning.** Entry cards and day rows take their journal's colour. Palette lifted from the reference: oxblood, terracotta, lavender, sage, near-black, teal, mustard, navy, on a warm paper base. No colour for decoration.
- **Big typographic dates.** Huge numeral + month ("25 / JANUARY"), weekday above, place and temperature to the right behind a hairline, like the reference's Today header.
- **Outlined pill filters** (Today · This week · All) with a solid dark selected state, and a circled **+**.
- **Hairlines, not shadows** (Oppslag rule); shadows only on things that float (recorder sheet, menus).
- One confident grotesk for everything, tabular figures for times; chosen in the design pass with the Impeccable and taste skills.

### Japanese print accents (2026-12-11)

Inspiration: early-20th-century Japanese design prints in `design/inspiration/japanese-prints/`. The favourite is the sailboat on waves, from Kamisaka Sekka's *Kairo* (Sea Route). Related collections: NDL Image Bank, *Kairo* and *Kyūko zufu*. The owner's call: **accents on the "best" layout, not a full print world. Don't overdo it.**

- **Icon and launch screen:** concept A1, the first "Kairo" draft, which the owner chose over later versions (`design/icon/day-two-icon-1024.png`). Pink sky, ochre sun on a teal horizon, yellow sea, a terracotta sail half behind a front wave that curls into a spiral, a second wave behind; waves rise to about the middle of the icon. Drawn in `pipeline/icon_svg.py` (`concept_a1`) and rendered by `pipeline/render_icon.py` to `app/icons/dt3-*`. Bump the `dt3` prefix whenever it changes, because iOS caches icons by URL. The launch screen is the icon centred on paper.
- **Paper:** `#F2EADB`, a little warmer than the reference's grey, with a barely visible print grain on the page background only (never on cards or text).
- **Journal palette = print inks** in the reference's full-field card style: teal `#1F5A55`, terracotta `#B4532E`, ochre `#E2B950`, dusty pink `#D8A291`, jade `#2E9B80`, slate `#7F98A2`, plus the reference's oxblood, lavender and sage, and ink `#1B2F2C` for the "near-black" card. Text on each field is checked for contrast.
- **Three motifs, used sparingly:**
  - The **sun disk** (ochre) marks today in the calendar, and is the record button.
  - The **banded wave curl** appears in empty states and the launch screen. Voice memo waveforms are drawn as banded teal lines.
  - The **sail** marks the map pin for the entry you're viewing.
- Everything else stays the "best" reference: flat colour cards, big grotesk dates, pills, hairlines.
- **Snappy motion:** cards and sheets spring in on `cubic-bezier(.32,.72,0,1)`, press states under 100 ms, View Transitions between pages, swipe-back that follows the finger (reuse Oppslag's navigation layer).

## Screens

1. **Today** (reference, left phone): greeting, big date block with place + weather, filter pills, journal-coloured entry cards (title, time top right, place bottom left, mic/photo markers bottom right). On This Day card when past years have entries.
2. **Timeline** (reference, middle phone): month switcher "DEC ‹ JAN › FEB"; one row per day, coloured block with weekday / date / month, entries laid out by time with short chips; **+** on each row to write on that day.
3. **Calendar** (reference, right phone): year grid of month tiles. A month tile takes the colour of the journal you wrote in most that month; empty months stay paper. Days with entries are filled with their journal colour. Tap a month → month view with photo thumbnails on days; tap a day → that day's entries.
4. **Map**: all entries with a location as journal-coloured dots, clustered with counts; tap a pin or cluster → a sheet listing those entries. Filter by journal.
5. **Entry editor**: journal-coloured header with the big date, text body, toolbar: record, photo, tags, journal, location. Date/time editable.
6. **Voice recorder sheet**: big record button, live waveform, timer, pause/resume. Saved memos play inline with a scrubbable waveform; the transcript appears under the memo when ready and can be inserted into the entry text.
7. **Search & tags**, **Settings** (journals and colours, lock, export/import, transcription model, location + weather toggles).

Quick capture: press and hold **+** to start a voice memo straight away.

## How the hard parts work

- **Recording:** `MediaRecorder` (iOS records AAC in `audio/mp4`), stored as blobs in IndexedDB with precomputed waveform peaks. Requires HTTPS (GitHub Pages) or localhost.
- **Transcription:** transformers.js 4.3.2 (pinned jsDelivr URL, kept offline by the service worker) running `Xenova/whisper-base.en` (q8 ONNX, ~80 MB with the WebAssembly runtime) in a module Web Worker. Audio is decoded at 16 kHz with `OfflineAudioContext` (box-resampled when the browser won't decode at that rate). Model and runtime are cached by transformers.js in the Cache API (`transformers-cache`). Runs in the background; the memo shows "Transcribing…" until done.
- **Location + weather:** Geolocation when an entry is created (toggle). Place name from OpenStreetMap Nominatim; weather from Open-Meteo (both free, no key). Only the coordinates are sent, never entry content. Editable/removable per entry.
- **Map:** MapLibre GL JS 6.22.0 (pinned jsDelivr URL, loaded the first time the map opens) with OpenFreeMap vector tiles and a custom quiet paper style; built-in GeoJSON clustering. Needs a connection to load tiles (no offline map).
- **Photos:** file picker / camera, resized to 2048 px plus a thumbnail; EXIF date and GPS used when present.
- **Lock:** WebAuthn platform credential with user verification (Face ID prompt); passcode stored as a PBKDF2 hash. A gate against casual snooping, not encryption.
- **Storage:** IndexedDB, `navigator.storage.persist()` requested. Home Screen apps aren't subject to Safari's 7-day eviction, but export is the real backup.
- **Export:** a .zip with `entries.json`, media files and one Markdown file per entry, shared through the share sheet → Save to Files / iCloud Drive.

## Build order

1. **Shell**: PWA, launch screen, icon, IndexedDB model (journals, entries, media), Today list, entry editor, location + weather. **Built and published 2026-12-11** (see `CLAUDE.md`).
2. **Voice memos**: recorder sheet, waveform playback, Whisper transcription worker. **Built 2026-12-12** (see `CLAUDE.md`). The model is opt-in: the first Transcribe tap explains the ~80 MB one-time download; after that every new memo transcribes by itself.
3. **Calendar**: year grid → month → day. **Built 2026-12-12** (see `CLAUDE.md`). The chosen day's entries sit under the month grid rather than on a page of their own; photo thumbnails on days wait for photos (phase 5).
4. **Map**: paper style, clustered journal pins, entry sheet. **Built 2026-12-12** (see `CLAUDE.md`). Tapping a cluster zooms in to it rather than opening a sheet; a pin opens the sheet of its entries.
5. **Timeline**, photos, tags, search, On This Day. **Built 2026-12-12** (see `CLAUDE.md`). The Timeline is Today's "All" pill, as in the reference; its arrows skip months with nothing written. Search and Settings got their own header buttons beside Calendar and Map.
6. **Lock**, export/import with Markdown, settings. **Built 2026-12-12** (see `CLAUDE.md`).
7. **Polish** with Impeccable + taste: motion, transitions, accessibility (contrast check), then publish. **Pass done 2026-12-12**: contrast checked for every journal colour (chips and search highlights now ≥6.8:1), Impeccable detector clean apart from the chosen typeface, dark mode checked. Not yet published; real-iPhone testing (photos from the camera roll, Face ID, share sheet) still to do.

Each milestone is previewed on localhost, then published to GitHub Pages for testing on the phone (ask before publishing).

## Phase 8: Prompts and reminders (planned 2026-12-16)

Day One's version of this has three parts, and Day Two copies all three: a **daily prompt** on the home screen, a **prompt library** in packs (Gratitude, Reflection…), and **reminders**, each with a time, days of the week, a journal and an optional prompt. Tapping a reminder opens a new entry in that journal with the prompt already at the top. The headline reminder is a **daily Gratitude notification**.

### The catch: iPhone web apps can't schedule their own notifications

A Home Screen web app on iOS 16.4 or later can **receive Web Push** (Push API + Notification API, permission asked inside a tap). It **can't set a local alarm** for 9 pm: Safari has no Notification Triggers and no Periodic Background Sync. So a daily reminder needs a small server that sends the push at the right time. Options:

| Option | Cost | Timing | Notes |
|---|---|---|---|
| **Cloudflare Worker + Cron Trigger** (recommended) | Free tier | Within ~5 min | Owner makes a free Cloudflare account and runs `npx wrangler login` once; Claude does the rest from the terminal. Code lives in `day-two/push/` in the public repo; the VAPID private key is a Worker secret, never in git. |
| GitHub Actions cron | Free, no new account | Often 10–60 min late, sometimes skipped | Not good enough for "every night at 9". |
| iOS Shortcuts automation | Free, no server | Exact | Not a real push: a Shortcut at 9 pm shows a notification or opens Day Two. A fine stopgap, no prompt text in it. |

### What the server knows (privacy)

Entries still never leave the phone. The Worker stores only: the push address Apple gave the phone (`web.push.apple.com/…`), the reminder schedules (time, days, timezone, journal id, prompt pack) and a random device key that guards the API. The prompt text in a notification comes from the public prompt list, not from anything written. Optional "skip if I've already written": the phone tells the server "done today for reminder X", which reveals that you wrote that day, never what.

### Prompts (no server needed, can ship first)

- `app/js/prompts.js`: original prompts written for Day Two, in packs: **Gratitude** (~60), **Wisdom** (quotes, below), **Reflection**, **Day in review**, **Memories** (pairs with On This Day), **Dreams** (for the Dreams journal), **Travel**. Each prompt has a stable id (`g-012`).
- **Today's prompt** card on Today, under the date block, in the same paper-card style as On This Day: the prompt in large type, **Write** and a shuffle button. The prompt of the day is picked from the packs that are on, skipping ones already answered, chosen by date, so the card and that day's notification match.
- **In the editor**, a prompt sits above the text as a quiet quote line (stored `entry.prompt = {id, text}`); it can be removed. Search covers it; the Markdown export writes it as a `>` blockquote.
- **Prompts page** (`#/prompts`, from the card and Settings): packs as journal-coloured tiles, each prompt listed, answered ones ticked and linked to their entry; packs can be turned on or off.
- **Gratitude journal**: a new seeded journal, "Gratitude", in ochre (the sun colour), added to existing installs on upgrade and renameable like any journal. Gratitude entries open as **Five good things**: the prompt, then five numbered lines to fill in.

### Reminders

- **Settings › Reminders**: a list with a switch on each. Starts with one: *Gratitude, every day, 9:00 pm*. **Add reminder**: time, days (M T W T F S S pills), journal, prompt pack or none.
- **Turning the first one on** (inside the tap, as iOS requires): `Notification.requestPermission()` → `pushManager.subscribe()` with the VAPID public key → send the subscription, schedules and timezone to the Worker. In a Safari tab (not installed) the sheet explains that reminders need Add to Home Screen. If permission is denied, it says where to turn it back on in iOS Settings.
- **The notification:** title = reminder name ("Gratitude"), body = the day's prompt ("What made you smile today?"). iOS shows the Day Two icon.
- **Service worker:** `push` shows the notification (every push must show one, or Safari drops the subscription) and sets the app badge to 1; `notificationclick` opens or focuses Day Two at `#/new?j=<journal>&p=<prompt>`, which starts the entry. Writing in that journal clears the badge.
- **Worker** (`push/worker.js`, D1 database): `POST /subscribe`, `PUT /reminders`, `POST /done`, `DELETE /subscribe`; CORS only for `fancyclancy.github.io`. A cron every 5 minutes finds reminders due in that window in each phone's own timezone (so daylight saving is handled), sends VAPID-signed, encrypted pushes with Web Crypto (no npm packages), and deletes subscriptions Apple reports as gone (404/410). Changing a reminder in the app updates the Worker; if the phone is offline the change waits and is sent next time.
- **Later, not v1:** an "On This Day" morning push, streaks.

### Build order

1. **Prompts**: library, Today card, editor prompt line, Prompts page, Gratitude journal + Five good things, Wisdom pack, Markdown export. Preview-testable, publishable on its own. **Built 2026-12-16** (see `CLAUDE.md`): 180 prompts of our own in six packs plus 101 checked Wisdom quotes. Dreams and Travel start off. Not yet published.
2. **Push server**: Worker + D1 + cron + VAPID, deployed after the owner logs in to Cloudflare. Tested with `wrangler dev` and a test subscription. **Built 2026-12-16, not deployed** (`push/`, see `push/README.md`): Web Crypto VAPID + aes128gcm checked against `http_ece`; full flow tested in `wrangler dev` with a fake push service. The phone picks each reminder's prompts for the coming days and sends them with `PUT /reminders`, so the notification matches Today's card. VAPID public key: `BMyClcQInzEQcCTyUMfI1rnuxCtWozSGJketB8L2QWjJhOoaHKKubOcxkXAHNO_bY-V7g_BTBP-sQpuH3QEnuRc` (private half in `push/.dev.vars`, gitignored). Cloudflare set up 2026-12-16 (account `0293184927024b4cd3a3596108876acf`, D1 `day-two-push` in APAC, secret uploaded, Worker uploaded); **live at https://day-two-push.fancyclancy.workers.dev** with the 5-minute cron (subdomain `fancyclancy`). Live checks: refuses requests without a key, answers CORS only for fancyclancy.github.io, dev hook off. Next: step 3.
3. **Reminders in the app**: Settings UI, subscribe flow, service worker `push` / `notificationclick`, badge, `#/new` deep link. Bump `SHELL`. **Built 2026-12-17, not published** (`app/js/reminders.js`, see `CLAUDE.md`; shell v11). Tested in the preview against the local Worker with a fake push service: switch-on, server sync with 14 days of prompts, skip after writing, tomorrow's prompt in the push, test push, a tap while open, add/edit/delete. The service worker's own push and tap handlers can only be tried on the phone.
4. **Real iPhone test** (push can't be tested in the preview): publish (ask first), install, turn the reminder on, try a one-off "send a test now" button in Settings, then wait for the real 9 pm one.

### Decisions (2026-12-16)

| Topic | Decision |
|---|---|
| Push server | **Cloudflare Worker** + Cron Trigger + D1 (owner makes the account and logs in) |
| Gratitude format | **Five good things**: the day's prompt, then five numbered lines |
| Already written today | **Skip the reminder** (phone sends "done today"; server learns the day, not the words) |
| Packs | Gratitude, **Wisdom** (quotes, below), Reflection, Day in review, Memories, Dreams, Travel |
| Default reminder | Gratitude, every day, 9:00 pm (changeable) |

### Wisdom pack: a quote, then what I think

A quote from a contemplative or philosophical tradition (Buddhism, Zen, Hinduism, Taoism, Stoicism, mysticism, Sufism, Christian mystics, Transcendentalists and similar), its author and source, then a blank page under "What do you think about this?" In the editor the quote sits above the text as a larger quote block with the attribution under it. It can be a reminder's prompt pack too (e.g. a morning Wisdom reminder).

- **Accuracy rule (like Oppslag's):** every quote is checked against its original text, and only quotes found there go in. Many lines online are misattributed (the "Buddha quotes" problem), so no quote from quote sites alone.
- **Translations must be public domain** (the originals are, many modern translations aren't): e.g. Legge's *Tao Te Ching* and *Zhuangzi*, Müller's *Dhammapada*, Long's or Haines's Marcus Aurelius, Long's Epictetus, Seneca's letters (Gummere), Arnold's *Bhagavad Gita*, Emerson, Thoreau, Julian of Norwich, Meister Eckhart (Evans), Rumi (Nicholson). Each quote records author, work, passage and translator, shown in the attribution.
- Aim for about 100, a sentence or two each.

## Phase 9: Sync between phone and laptop (planned 2026-12-18, built 2026-12-19, live 2026-12-20)

The goal: write on the iPhone or the laptop and see the same journal on both. The laptop opens the same address (`fancyclancy.github.io/day-two/`) in Safari or Chrome, and Safari can also add it to the Dock as a Mac app. Each device keeps its own full copy in IndexedDB, so both still work offline. Sync copies changes between them through Cloudflare.

### Where the data goes

| Option | Decision |
|---|---|
| **Cloudflare D1 + R2** (chosen) | Entries, journals and tags in a D1 database; photos and voice memos in an R2 bucket. Free up to 10 GB in R2 (owner may have to add a card to switch R2 on, even on the free tier). Uses the account and Worker the reminders already use. |
| Google Drive app folder | Considered: owner already pays for Drive storage. Needs a Google Cloud project and a Worker-held sign-in to avoid hourly Google sign-ins on the Home Screen app. **Kept as the way out if R2 ever nears 10 GB.** |
| iCloud (CloudKit JS) | Needs the $99/year Apple developer membership. No. |

Rough size: a voice memo is about 1 MB a minute and a resized photo a few hundred KB to a couple of MB, so 10 GB should last years.

### Privacy: end-to-end encrypted

- The owner picks a **sync passphrase**. PBKDF2 (Web Crypto, high iteration count, random salt kept on the server) turns it into two keys: an **encryption key** that never leaves the devices, and an **access key** whose hash the Worker checks on every request.
- Every record and every media file is encrypted with AES-GCM on the device before upload. Cloudflare stores only ciphertext, plus what sync itself needs: record ids, kinds, edit times, a deleted flag and sizes.
- Lose the passphrase and the online copy can't be read. The copies on the devices are unaffected, and the .zip export stays as the backup.
- The passcode / Face ID lock stays per device and is not synced.

### What syncs and what doesn't

- **Syncs:** journals (names, colours, order), entries (text, title, tags, prompt, place, weather, dates), photos, voice memos with their waveforms and transcripts, prompt pack on/off choices.
- **Per device, not synced:** lock settings, reminders and their push subscriptions (each device decides whether it wants a 9 pm nudge; writing on either device still counts for "skip if already written", because the entry syncs to the phone and the phone tells the push server), the Whisper model download, map tiles cache.

### How changes move

- **Server (Worker routes under `/sync/`, a new D1 database `day-two-sync`, an R2 bucket `day-two-media`):** every accepted change gets the next number in a running sequence. `GET /sync/changes?since=N` returns everything after N; `POST /sync/push` sends a batch of encrypted records; `PUT` / `GET /sync/media/:id` upload and download one encrypted file. CORS only for fancyclancy.github.io, as with push.
- **Device:** a new `outbox` store (IndexedDB version bump) records what changed and isn't uploaded yet; `meta` keeps the last sequence number seen. Sync runs when the app opens, when it comes back on screen, a few seconds after typing stops, and from a "Sync now" button. iPhone web apps can't sync in the background, so the phone catches up when it's opened.
- **Deletes:** deleting an entry, journal or media file leaves a small "deleted" record (a tombstone) so the other device deletes it too. Today `deleteEntry` erases outright, so it changes to write the tombstone as well.
- **Media:** a photo or memo never changes once saved, so it's uploaded once and downloaded once. The laptop fetches media in the background after the entries arrive, showing a quiet placeholder until then.
- **Conflicts:** if the same entry was edited on both devices since they last synced, the newer edit wins, and the other version is kept as a copy of the entry marked "Edited on two devices" so nothing is lost. Journals and settings: newer wins.

### Settings › Sync

- **Turn on sync** (first device): choose and confirm the passphrase, then a progress bar while everything uploads. Shows a **sync code** (the vault's id, also as a QR code) for the second device.
- **Join** (second device): enter the sync code and passphrase. If this device already has entries, they're merged in, not replaced.
- Shows last synced time, a **Sync now** button, and **space used of 10 GB**. Warns at 8 GB, which is the time to move media to Google Drive (above).
- **Turn off sync on this device:** keeps the local journal and stops syncing. **Delete the online copy:** asks first, explains it can't be undone, leaves the devices' copies alone.

### Keeping the way out open

All network code sits in `app/js/sync.js` behind a small storage layer (list changes, push records, put/get media), so the R2 part can be swapped for Google Drive later without touching the rest of the app.

### Built 2026-12-19 (see `CLAUDE.md` › Sync)

Changed from the plan above: instead of a sync code, **each person makes an account** (a name + their sync passphrase) and signs in with both on their other devices, so the owner's brother can use Day Two with his own account and journal. Making an account needs an **invite code** (Worker secret `SYNC_INVITE`) so strangers can't fill the storage; up to 10 people. No QR code (the name is easier). Tested against the local Worker with two browser origins as two devices: first upload, sign-in with journal joining, edits, deletes, a clash on both devices, photo deletion freeing space, prompt packs. **Live 2026-12-20:** owner switched on R2; bucket `day-two-media` created, schema applied to D1 `day-two-sync` (`cfa9f195-…`), `SYNC_INVITE` set as a Worker secret (same value as `.dev.vars`), Worker redeployed, `sync-e2e.mjs` passed against the live Worker (`SYNC_URL=https://day-two-push.fancyclancy.workers.dev`; it deletes its own test accounts), app published (shell v12).

### Build order

1. **Owner:** switch on R2 in the Cloudflare dashboard (may ask for a card; free up to 10 GB). Claude creates the D1 database and R2 bucket with wrangler.
2. **Sync server:** routes added to the existing Worker (`push/` folder, rename to `worker/` optional), D1 schema, R2 binding. Tested with `wrangler dev` and a script playing two devices, including deletes and conflicts.
3. **Sync in the app:** `sync.js`, encryption, outbox and tombstones, IndexedDB upgrade, media upload/download. Tested in the preview with two browser profiles (`day-two` on 8791 and `day-two-alt` on 8792) against the local Worker.
4. **Settings › Sync**, pairing with code + QR, first-upload progress, space used. Bump `SHELL`.
5. **Publish** (ask first), deploy the Worker, turn sync on on the iPhone, join on the laptop, and test both ways, including offline edits and the same entry edited on both.
