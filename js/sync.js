// Sync between one person's devices (their phone and laptop), through the Day Two Worker (push/src/sync.js).
//
// Each person has their own account: a name and a sync passphrase. The passphrase makes the encryption key
// (it never leaves the device) and an access key; see synccrypto.js. Everything sent is encrypted first.
//
// What moves: journals, entries, media (photos, thumbnails, voice memos: the bytes as an encrypted file, the
// small description as a record) and the prompt-pack choices ('prefs'). The lock, reminders, the Whisper
// model and the transcription queue stay per device.
//
// How: db.js reports each change made here (onLocalChange) into the outbox (meta 'syncOut'). A sync pulls
// everything new since the last change number seen (meta 'sync'.since), then pushes the outbox. A change
// that arrives for something also changed here and not yet sent is a clash: for an entry both versions are
// kept (the older one as a copy marked "Edited on two devices"); for anything else the newer one wins.
// Our own pushes come back in the next pull too. When the entry has been typed in since, the version coming
// back is no longer the one here, so the stamps of what was sent are kept (meta 'syncSent') to tell our echo
// from another device's change: an echo is never a clash.
// The server refuses a push of something another device changed after our last pull; we pull and try again.
// Media files arriving are fetched after the records (meta 'syncNeed'), a few at a time.
//
// Runs: 1.5 s after start-up, whenever the app comes back to the screen, 4 s after a change, when the
// connection comes back, and from Settings › Sync now. iOS gives a web app no background time, so the phone
// catches up when it's opened.

import * as db from './db.js';
import * as C from './synccrypto.js';
import { SERVER } from './reminders.js';

let st = null;            // {id, name, auth, key, since, merge, last}
let key = null;           // the AES-GCM CryptoKey
const out = new Map();    // 'kind:id' → generation (a change during a push isn't lost)
let gen = 0;
let sentMods = {};            // entry id → the stamps (mod) of the last versions sent from here
let need = {};            // media id → its description, waiting for its file
let busyId = () => null;  // the entry open in the editor
let takeOpen = () => false; // hand the open, unedited entry a newer version; false if it has unsaved writing
let onChanges = () => {};
const listeners = new Set();
export const status = { state: 'off', last: 0, error: '', progress: null };
export const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };
const emit = (patch) => { Object.assign(status, patch); listeners.forEach(f => { try { f(status); } catch {} }); };
export const on = () => !!st;
export const account = () => st && { name: st.name };
export const pending = () => out.size;

// ---------------------------------------------------------------- start-up

export async function init(opts = {}) {
  busyId = opts.busyId || busyId;
  takeOpen = opts.takeOpen || takeOpen;
  onChanges = opts.onChanges || onChanges;
  st = await db.getMeta('sync', null);
  for (const k of await db.getMeta('syncOut', [])) out.set(k, 0);
  need = await db.getMeta('syncNeed', {});
  db.onLocalChange(mark);
  if (!st) return;
  key = await C.importKey(st.key);
  emit({ state: 'idle', last: st.last || 0 });
  setTimeout(() => syncNow(), 1500);
  document.addEventListener('visibilitychange', () => {
    if (!st) return;
    if (document.visibilityState === 'visible') syncNow();
    else if (out.size) syncNow();   // send what was just written, if iOS gives us the moment
  });
  addEventListener('online', () => st && syncNow());
}

function mark(kind, id) {
  if (!st) return;
  out.set(`${kind}:${id}`, ++gen);
  saveOut();
  schedule(4000);
}
let outTimer = 0;
function saveOut() { clearTimeout(outTimer); outTimer = setTimeout(() => db.setMeta('syncOut', [...out.keys()]), 250); }
const saveNeed = () => db.setMeta('syncNeed', need);
const SENT_ENTRIES = 200, SENT_MODS = 8;
function noteSent(id, mod) {
  const mods = [...(sentMods[id] || []).filter(m => m !== mod), mod].slice(-SENT_MODS);
  delete sentMods[id]; sentMods[id] = mods;   // newest last, so the oldest entries drop off first
  const ids = Object.keys(sentMods);
  for (const x of ids.slice(0, Math.max(0, ids.length - SENT_ENTRIES))) delete sentMods[x];
}
const saveState = () => db.setMeta('sync', st);
let timer = 0;
function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => syncNow(), ms); }

// ---------------------------------------------------------------- accounts

class SyncError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(method, path, body, { raw, auth = true } = {}) {
  let r;
  try {
    r = await fetch(`${SERVER}/sync/${path}`, { method, body: raw ?? (body ? JSON.stringify(body) : undefined),
      headers: { ...(auth && st ? { Authorization: `Bearer ${st.id}.${st.auth}` } : {}),
        'Content-Type': raw ? 'application/octet-stream' : 'application/json' } });
  } catch { throw new SyncError(0, 'offline'); }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new SyncError(r.status, j.error || `error ${r.status}`);
  }
  return method === 'GET' && path.startsWith('blob/') ? new Uint8Array(await r.arrayBuffer()) : r.json();
}

// Messages for the account sheets
export function explain(err) {
  const s = err?.status, m = err?.message || '';
  if (s === 0) return 'No connection. Try again when you’re online.';
  if (m === 'wrong invite code') return 'That invite code isn’t right.';
  if (m === 'name taken') return 'That name is taken. Choose another.';
  if (m === 'bad name') return 'Use letters and numbers (up to 30), starting with one of them.';
  if (m === 'no such name') return 'There’s no sync account with that name.';
  if (m === 'wrong passphrase') return 'That passphrase isn’t right.';
  if (s === 429 && m === 'too many tries') return 'Too many tries. Wait ten minutes, then try again.';
  if (s === 429) return 'There’s no room for more people on this server.';
  if (s === 507) return 'The online storage is full.';
  return 'Something went wrong (' + m + '). Try again.';
}

export async function signUp(name, passphrase, invite) {
  const salt = C.newSalt();
  const k = await C.derive(passphrase, salt);
  const r = await api('POST', 'signup', { name, salt, auth: k.auth, invite }, { auth: false });
  return start(r, k);
}
export async function signIn(name, passphrase) {
  const { salt } = await api('POST', 'salt', { name }, { auth: false });
  const k = await C.derive(passphrase, salt);
  const r = await api('POST', 'login', { name, auth: k.auth }, { auth: false });
  return start(r, k);
}
// Everything already on this device goes up, and journals with the same name as one in the account are
// joined into it (both devices start with Personal, Travel, Dreams and Gratitude).
async function start(r, k) {
  st = { id: r.id, name: r.name, auth: k.auth, key: k.key, since: 0, merge: true, last: 0 };
  key = await C.importKey(k.key);
  await saveState();
  out.clear(); need = {}; sentMods = {};
  await db.setMeta('syncSent', sentMods);
  for (const j of await db.journals()) out.set(`journal:${j.id}`, 0);
  for (const e of await db.allEntries()) out.set(`entry:${e.id}`, 0);
  for (const id of await db.mediaKeys()) out.set(`media:${id}`, 0);
  out.set('prefs:prefs', 0);
  await db.setMeta('syncOut', [...out.keys()]);
  await saveNeed();
  emit({ state: 'idle', error: '' });
  return syncNow();
}
// Stop on this device: the journal here stays as it is.
export async function signOut() {
  st = null; key = null; out.clear(); need = {}; sentMods = {};
  clearTimeout(timer);
  await Promise.all([db.setMeta('sync', null), db.setMeta('syncOut', []), db.setMeta('syncNeed', {}), db.setMeta('syncSent', {})]);
  emit({ state: 'off', last: 0, error: '', progress: null });
}
// Remove the online copy (every device signed in to this account stops syncing; their copies stay).
export async function deleteOnline() {
  await api('DELETE', 'account');
  await signOut();
}
export const usage = () => api('GET', 'usage');

// ---------------------------------------------------------------- one sync

let running = null, again = false;
export function syncNow() {
  if (!st) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      try { await cycle(); }
      catch (err) {
        console.warn('sync', err);
        if (err.status === 401) { await signOut(); emit({ state: 'off', error: 'signed-out' }); return; }
        emit({ state: err.status === 0 ? 'offline' : 'error', error: err.status === 0 ? '' : explain(err), progress: null });
        return;
      }
    } while (again && st);
  })().finally(() => { running = null; });
  return running;
}

async function cycle() {
  emit({ state: 'syncing', error: '' });
  const changed = { entries: [], journals: false, prefs: false, media: false };
  for (let round = 0; round < 4 && st; round++) {
    await pull(changed);
    if (!(await pushOut())) break;   // nothing refused
  }
  if (!st) return;
  if (st.merge) { st.merge = false; }
  st.last = Date.now();
  await saveState();
  emit({ state: 'idle', last: st.last, progress: null });
  if (changed.entries.length || changed.journals || changed.prefs) onChanges(changed);
  if (Object.keys(need).length) await fetchMedia();
}

// ---- pull

async function pull(changed) {
  sentMods = await db.getMeta('syncSent', {});   // another tab may have sent something
  for (;;) {
    const page = await api('GET', `changes?since=${st.since}`);
    for (const rec of page.records) {
      await apply(rec, changed);
      st.since = rec.seq;
    }
    await saveState();
    if (!page.more || !page.records.length) break;
  }
  await saveNeed();
}

const contentOf = (e) => { const { mod, updated, conflict, ...rest } = e || {}; return JSON.stringify(rest); };

async function apply(rec, changed) {
  const k = `${rec.kind}:${rec.id}`;
  const dirty = out.has(k);
  const val = rec.deleted ? null : await C.openJSON(key, k, rec.data);
  if (rec.kind === 'entry') {
    const local = await db.entry(rec.id);
    if (local && local.mod === rec.mod) return;          // our own change coming back, or nothing new
    if (!rec.deleted && sentMods[rec.id]?.includes(rec.mod)) return;   // ours too, from before the latest typing
    if (!local && rec.deleted) return;
    const busy = busyId() === rec.id;
    if (dirty || busy) {
      if (rec.deleted) { if (!dirty) mark('entry', rec.id); return; }   // open or edited here: ours goes up again
      if (!local) {                                        // deleted here, changed there: keep theirs
        await db.saveEntry(val, { quiet: true }); out.delete(k); saveOut();
        changed.entries.push(val);
        return;
      }
      if (contentOf(local) === contentOf(val)) return;
      // open here but not edited: the editor takes the newer version in place
      if (!dirty && takeOpen(val)) { await db.saveEntry(val, { quiet: true }); changed.entries.push(val); return; }
      // both changed: keep both. The newer keeps its place; the other becomes a marked copy (the copy is new
      // here, so it goes up with the next push). The entry open in the editor always keeps its place.
      const theirsNewer = !busy && val.updated > local.updated;
      const keep = theirsNewer ? val : local, copy = theirsNewer ? local : val;
      if (theirsNewer) { await db.saveEntry(val, { quiet: true }); out.delete(k); saveOut(); }
      const dup = { ...copy, id: db.uid(), conflict: true };
      await db.saveEntry(dup, { touch: false });
      changed.entries.push(keep, dup);
      return;
    }
    if (rec.deleted) await db.deleteEntry(rec.id, { quiet: true });
    else await db.saveEntry(val, { quiet: true });
    changed.entries.push(val || { id: rec.id, deleted: true });
    return;
  }
  if (rec.kind === 'journal') {
    const all = await db.journals();
    const local = all.find(j => j.id === rec.id);
    if (rec.deleted) {
      if (!local || dirty) return;
      const other = all.find(j => j.id !== rec.id);
      if (other) { await db.deleteJournal(rec.id, other.id, { quiet: true }); changed.journals = true; }
      return;
    }
    if (local && local.mod === rec.mod) return;
    if (dirty && local && (local.mod || 0) > rec.mod) return;
    if (st.merge && !local) {
      // the first sync on a device: a journal here with the same name becomes this one
      const twin = all.find(j => j.id !== rec.id && j.name.trim().toLowerCase() === val.name.trim().toLowerCase());
      if (twin) { await db.saveJournal(val, { quiet: true }); await db.deleteJournal(twin.id, val.id, { quiet: true }); out.delete(`journal:${twin.id}`); saveOut(); }
    }
    await db.saveJournal(val, { quiet: true });
    if (dirty) { out.delete(k); saveOut(); }
    changed.journals = true;
    return;
  }
  if (rec.kind === 'media') {
    if (rec.deleted) { delete need[rec.id]; if (!dirty) await db.deleteMedia(rec.id, { quiet: true }); return; }
    if (!(await db.getMedia(rec.id))) need[rec.id] = val;
    return;
  }
  if (rec.kind === 'prefs') {
    const mine = await db.getMeta('prefsMod', 0);
    if (mine === rec.mod || (dirty && mine > rec.mod)) return;
    const s = await db.getMeta('settings', {});
    await db.setMeta('settings', { ...s, packs: val.packs || {}, packJournal: val.packJournal || {} }, { quiet: true });
    await db.setMeta('prefsMod', rec.mod);
    if (dirty) { out.delete(k); saveOut(); }
    changed.prefs = true;
  }
}

// ---- push

const BATCH = 100, BATCH_BYTES = 24e6;
async function pushOut() {
  let refused = false;
  const total = out.size; let sent = 0;
  while (st) {
    const keys = [...out.keys()].filter(k => !skip.has(k));
    if (!keys.length) break;
    const batch = [], gens = new Map();
    let bytes = 0;
    for (const k of keys) {
      if (batch.length >= BATCH || bytes >= BATCH_BYTES) break;
      gens.set(k, out.get(k));
      const rec = await recordFor(k);
      bytes += rec.size || 0; delete rec.size;
      batch.push(rec);
      if (rec.kind === 'entry' && !rec.deleted) noteSent(rec.id, rec.mod);
      if (total > 20) emit({ progress: { phase: 'up', done: sent + batch.length, total } });
    }
    await db.setMeta('syncSent', sentMods);   // before sending: the answer can get lost (iOS suspends the app)
    const r = await api('POST', 'push', { since: st.since, records: batch });
    for (const a of r.accepted) {
      const k = `${a.kind}:${a.id}`;
      if (out.get(k) === gens.get(k)) out.delete(k);
    }
    for (const x of r.rejected) skip.add(`${x.kind}:${x.id}`);
    if (r.rejected.length) refused = true;
    sent += batch.length;
    await db.setMeta('syncOut', [...out.keys()]);
  }
  skip.clear();
  return refused;
}
const skip = new Set();   // refused this round: wait for the next pull

async function recordFor(k) {
  const i = k.indexOf(':'), kind = k.slice(0, i), id = k.slice(i + 1);
  const gone = { kind, id, mod: Date.now(), deleted: true };
  if (kind === 'entry') {
    const e = await db.entry(id);
    if (!e) return gone;
    if (!e.mod) { e.mod = e.updated || Date.now(); await db.saveEntry(e, { quiet: true }); }
    return { kind, id, mod: e.mod, data: await C.sealJSON(key, k, e) };
  }
  if (kind === 'journal') {
    const j = (await db.journals()).find(x => x.id === id);
    if (!j) return gone;
    if (!j.mod) { j.mod = j.created || Date.now(); await db.saveJournal(j, { quiet: true }); }
    return { kind, id, mod: j.mod, data: await C.sealJSON(key, k, j) };
  }
  if (kind === 'media') {
    const m = await db.getMedia(id);
    if (!m) return gone;
    // the file first, so a device that sees the record can always fetch it
    const sealed = await C.seal(key, k, m.data);
    await api('PUT', `blob/${encodeURIComponent(id)}`, null, { raw: sealed });
    const { data, ...desc } = m;
    return { kind, id, mod: m.created || 1, data: await C.sealJSON(key, k, desc), size: sealed.length };
  }
  // prefs
  const s = await db.getMeta('settings', {});
  let mod = await db.getMeta('prefsMod', 0);
  if (!mod || out.get(k)) { mod = Date.now(); await db.setMeta('prefsMod', mod); }
  return { kind, id, mod, data: await C.sealJSON(key, k, { packs: s.packs || {}, packJournal: s.packJournal || {} }) };
}

// ---- media files arriving

async function fetchMedia() {
  const ids = Object.keys(need), total = ids.length;
  let done = 0, got = [];
  const one = async (id) => {
    try {
      const bytes = await api('GET', `blob/${encodeURIComponent(id)}`);
      const plain = await C.open(key, `media:${id}`, bytes);
      await db.putMedia({ ...need[id], data: plain.buffer }, { quiet: true });
      got.push(id);
    } catch (err) {
      if (err.status !== 404) throw err;   // gone from the server: nothing to fetch
    }
    delete need[id];
    done++;
    if (total > 3) emit({ progress: { phase: 'down', done, total } });
    if (done % 10 === 0) await saveNeed();
  };
  try {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(3, total) }, async () => { while (i < ids.length && st) await one(ids[i++]); }));
  } finally {
    await saveNeed();
    emit({ progress: null });
    if (got.length) onChanges({ entries: [], media: got });
  }
}
