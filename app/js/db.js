// Day Two's storage: one IndexedDB database on this phone. Nothing here ever leaves the device.
//   journals  {id, name, color, order, created}
//   entries   {id, journalId, at (ms), day ('YYYY-MM-DD', local), title, text, tags[], media[],
//              loc {lat, lon, place, area, country} | null, weather {temp, code, day} | null, created, updated,
//              prompt {id, pack, text, by?, work?, where?, tr?, five?} | absent (the prompt it was written from, see prompts.js)}
//              media[] holds the light part of each attachment, so lists never touch the heavy bytes:
//                audio: {id, kind: 'audio', at, duration (s), peaks [0..1 ×96], transcript, tstate ('queued' | 'done' | 'error'), added}
//                photo: {id, kind: 'photo', at, w, h, taken (ms from EXIF) | null, gps {lat, lon} | null}
//   media     {id, entryId, kind ('audio' | 'photo' | 'thumb'), mime, data (ArrayBuffer), created}
//              (a photo's thumbnail is its own record, '<photo id>.t', so lists never load the big picture)
//              (bytes as an ArrayBuffer, not a Blob: WebKit has lost Blobs kept in IndexedDB before)
//   meta      {key, value}
//
// Sync (sync.js): every change made on this device is reported through onLocalChange(kind, id) so it can be
// sent on; changes arriving from another device are written with {quiet: true}, which reports nothing.
// entry.mod / journal.mod stamp each version (any save, edits or not), which is how a device tells its own
// change coming back from a newer one.

const NAME = 'day-two', VERSION = 1;
let dbp = null;
let hook = null;
export function onLocalChange(f) { hook = f; }
const mark = (kind, id) => { try { hook?.(kind, id); } catch (e) { console.warn(e); } };

function open() {
  return dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('journals')) d.createObjectStore('journals', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('entries')) {
        const s = d.createObjectStore('entries', { keyPath: 'id' });
        s.createIndex('at', 'at');
        s.createIndex('day', 'day');
        s.createIndex('journalId', 'journalId');
      }
      if (!d.objectStoreNames.contains('media')) d.createObjectStore('media', { keyPath: 'id' }).createIndex('entryId', 'entryId');
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close Day Two in your other tabs, then reopen it.'));
  });
}
const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
async function store(name, mode = 'readonly') { return (await open()).transaction(name, mode).objectStore(name); }

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// ---- journals (a handful, so they live in memory once read)
let journalCache = null;
export const JOURNAL_COLORS = ['teal', 'terracotta', 'lavender', 'ochre', 'oxblood', 'sage', 'pink', 'jade', 'slate', 'ink'];
const SEED = [['Personal', 'teal'], ['Travel', 'terracotta'], ['Dreams', 'lavender'], ['Gratitude', 'ochre']];

export async function journals() {
  if (journalCache) return journalCache;
  let all = await done((await store('journals')).getAll());
  if (!all.length) {
    const s = await store('journals', 'readwrite');
    all = SEED.map(([name, color], order) => ({ id: uid(), name, color, order, created: Date.now() }));
    await Promise.all(all.map(j => done(s.put(j))));
    await setMeta('seeded', 2);
  } else if ((await getMeta('seeded', 1)) < 2) {
    // phase 8 brought a Gratitude journal: added once to journals made before it (deleting it later sticks)
    if (!all.some(j => j.name.trim().toLowerCase() === 'gratitude')) {
      const j = { id: uid(), name: 'Gratitude', color: 'ochre', order: Math.max(-1, ...all.map(x => x.order)) + 1, created: Date.now() };
      await done((await store('journals', 'readwrite')).put(j));
      all.push(j);
    }
    await setMeta('seeded', 2);
  }
  return journalCache = all.sort((a, b) => a.order - b.order);
}
export async function journal(id) { const all = await journals(); return all.find(j => j.id === id) || all[0]; }
export const journalNow = (id) => journalCache?.find(j => j.id === id) || null;   // without waiting: once they've been read
export async function saveJournal(j, { quiet = false } = {}) {
  if (!quiet) j.mod = Date.now();
  await done((await store('journals', 'readwrite')).put(j));
  journalCache = null;
  if (!quiet) mark('journal', j.id);
  return j;
}
// a journal can go only when another is left; its entries move to that one
export async function deleteJournal(id, moveTo, { quiet = false } = {}) {
  const d = await open();
  const t = d.transaction(['journals', 'entries'], 'readwrite');
  const es = await done(t.objectStore('entries').index('journalId').getAll(id));
  for (const e of es) { e.journalId = moveTo; e.mod = Date.now(); t.objectStore('entries').put(e); }
  t.objectStore('journals').delete(id);
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
  journalCache = null;
  es.forEach(e => mark('entry', e.id));   // the entries moved, wherever the deletion came from
  if (!quiet) mark('journal', id);
  return es.length;
}
export async function addJournal(name, color) {
  const all = await journals();
  return saveJournal({ id: uid(), name, color, order: all.length, created: Date.now() });
}

// ---- entries
export function newEntry(journalId, at = Date.now()) {
  return { id: uid(), journalId, at, day: dayKey(at), title: '', text: '', tags: [], media: [], loc: null, weather: null, created: Date.now(), updated: Date.now() };
}
export const isEmpty = (e) => !e.title.trim() && !e.text.trim() && !e.media.length;
export async function entry(id) { return done((await store('entries')).get(id)); }
// touch: false keeps the edit time (a transcript arriving isn't an edit)
// quiet: a copy from another device, kept exactly as it came (its own edit time and stamp)
export async function saveEntry(e, { touch = true, quiet = false } = {}) {
  e.day = dayKey(e.at);
  if (!quiet) {
    if (touch || !e.updated) e.updated = Date.now();
    e.mod = Math.max(Date.now(), (e.mod || 0) + 1);
  }
  await done((await store('entries', 'readwrite')).put(e));
  if (!quiet) mark('entry', e.id);
  return e;
}
export async function deleteEntry(id, { quiet = false } = {}) {
  const d = await open();
  const t = d.transaction(['entries', 'media'], 'readwrite');
  t.objectStore('entries').delete(id);
  const media = t.objectStore('media');
  const keys = await done(media.index('entryId').getAllKeys(id));
  keys.forEach(k => media.delete(k));
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
  if (!quiet) { mark('entry', id); keys.forEach(k => mark('media', k)); }
}
// entries between two times, newest first
export async function entriesBetween(from, to) {
  const all = await done((await store('entries')).index('at').getAll(IDBKeyRange.bound(from, to)));
  return all.reverse();
}
export async function allEntries() { return (await done((await store('entries')).index('at').getAll())).reverse(); }
export async function countEntries() { return done((await store('entries')).count()); }
export async function entriesOnDay(day) { return (await done((await store('entries')).index('day').getAll(day))).sort((a, b) => b.at - a.at); }
// the times of the oldest and newest entries (On This Day and the Timeline only go that far)
async function edge(dir) {
  const s = await store('entries');
  return new Promise((res, rej) => { const r = s.index('at').openCursor(null, dir); r.onsuccess = () => res(r.result ? r.result.value.at : null); r.onerror = () => rej(r.error); });
}
export const firstAt = () => edge('next');
// every day that has an entry ('YYYY-MM-DD', oldest first), read from the index without loading entries
export async function entryDays() {
  const s = await store('entries'), out = [];
  return new Promise((res, rej) => {
    const r = s.index('day').openKeyCursor(null, 'nextunique');
    r.onsuccess = () => { const c = r.result; if (!c) return res(out); out.push(c.key); c.continue(); };
    r.onerror = () => rej(r.error);
  });
}
export const lastAt = () => edge('prev');

// ---- media bytes (voice memos, photos and their thumbnails)
export async function putMedia(m, { quiet = false } = {}) { await done((await store('media', 'readwrite')).put(m)); if (!quiet) mark('media', m.id); return m; }
export async function getMedia(id) { return done((await store('media')).get(id)); }
export async function deleteMedia(id, { quiet = false } = {}) { await done((await store('media', 'readwrite')).delete(id)); if (!quiet) mark('media', id); }
export async function mediaKeys() { return done((await store('media')).getAllKeys()); }

// ---- small settings, kept in IndexedDB beside the entries so an export carries them
export async function getMeta(key, fallback = null) { const r = await done((await store('meta')).get(key)); return r ? r.value : fallback; }
// 'settings' carries the prompt-pack choices, which sync between devices
export async function setMeta(key, value, { quiet = false } = {}) {
  await done((await store('meta', 'readwrite')).put({ key, value }));
  if (key === 'settings' && !quiet) mark('prefs', 'prefs');
}

// Ask the browser to keep our data even under storage pressure (Home Screen apps are already exempt
// from Safari's 7-day rule; this is the belt to that braces). Asked once, after the first entry.
export async function persist() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch {}
}
