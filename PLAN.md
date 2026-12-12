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
