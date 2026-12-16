// Reminders: Day Two's side of the push server in push/ (see push/README.md). iOS lets a Home Screen web app
// receive Web Push but not schedule a notification, so the server sends each reminder at its time.
//
// The server learns only: this phone's push address, the reminder schedules, the time zone, the public prompt
// text picked for each of the next days (so the 9 pm notification matches Today's card), and "written today"
// for a reminder that skips days already written. Never anything written in the journal.
//
// meta 'reminders': [{id, name, time: 'HH:MM', days: [0-6, 0 = Sunday], journal: id|null, pack: id|null, on, skip}]
// meta 'push':      {id, key, endpoint}  this phone's random device id + key for the server, and its push address
// meta 'pushSync':  the last reminder payload the server accepted (sent again only when it changes)
// meta 'pushDone':  {date, ids}           the "written today" already reported
import * as db from './db.js';

const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
export const SERVER = LOCAL ? 'http://localhost:8787' : 'https://day-two-push.fancyclancy.workers.dev';
const VAPID = 'BMyClcQInzEQcCTyUMfI1rnuxCtWozSGJketB8L2QWjJhOoaHKKubOcxkXAHNO_bY-V7g_BTBP-sQpuH3QEnuRc';
const AHEAD = 14;   // days of prompts sent with each sync

export const DEFAULTS = [{ id: 'gratitude', name: 'Gratitude', time: '21:00', days: [0, 1, 2, 3, 4, 5, 6], journal: null, pack: 'gratitude', on: false, skip: true }];

// app.js fills these in: the prompt a reminder shows on a day, and the journal it writes in
let hooks = { promptFor: () => null, journalFor: (r) => r.journal };
export function configure(h) { hooks = { ...hooks, ...h }; }

export async function list() { return structuredClone((await db.getMeta('reminders', null)) || DEFAULTS); }
export async function save(rs) { await db.setMeta('reminders', rs); return sync(); }

// ---- what this phone can do
const iOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// 'ok', 'install' (iOS Safari tab: push only works from the Home Screen), 'denied', or 'unsupported'
export function capability() {
  if (iOS && !standalone()) return 'install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'ok';
}
export async function subscribed() { return !!(await db.getMeta('push', null))?.endpoint; }

// ---- talking to the server
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

async function device() {
  let d = await db.getMeta('push', null);
  if (!d) {
    d = { id: b64u(crypto.getRandomValues(new Uint8Array(16))), key: b64u(crypto.getRandomValues(new Uint8Array(32))), endpoint: null };
    await db.setMeta('push', d);
  }
  return d;
}
async function call(method, path, body) {
  const d = await device();
  const r = await fetch(SERVER + path, { method, keepalive: true, headers: { Authorization: `Bearer ${d.id}.${d.key}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(out.error || `server said ${r.status}`); e.status = r.status; throw e; }
  return out;
}
async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('Day Two isn’t ready for notifications yet. Open it again in a moment.');
  return reg;
}
async function sendSubscription(sub) {
  const d = await device();
  await call('POST', '/subscribe', { subscription: sub.toJSON(), tz: zone() });
  await db.setMeta('push', { ...d, endpoint: sub.endpoint });
  await db.setMeta('pushSync', null);   // the server may have forgotten us (a new device row): send the reminders again
}

// Ask for notifications and subscribe. Must be called straight from a tap: iOS only shows the permission
// question inside one, so Notification.requestPermission() is the first thing that happens.
export async function enable() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { const e = new Error(perm === 'denied' ? 'denied' : 'dismissed'); e.code = perm; throw e; }
  const reg = await registration();
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(VAPID) });
  await sendSubscription(sub);
}

// ---- keeping the server in step (on start, on return, after a change; quietly retried when offline)
const dayKeyIn = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return db.dayKey(d.getTime()); };
async function payload() {
  const out = [];
  for (const r of await list()) {
    const prompts = {};
    if (r.on && r.pack) for (let i = 0; i < AHEAD; i++) {
      const day = dayKeyIn(i), p = await hooks.promptFor(r, day);
      if (p) prompts[day] = { id: p.id, text: p.text };
    }
    out.push({ id: r.id, name: r.name, time: r.time, days: r.days, journal: (await hooks.journalFor(r)) || '', pack: r.pack || '', on: !!r.on, skip: r.skip !== false, prompts });
  }
  return { tz: zone(), reminders: out };
}
let syncing = null, again = false;
export function sync() {
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    try {
      do { again = false; await syncOnce(); } while (again);
    } catch (e) { console.warn('reminders: sync later', e); }
    finally { syncing = null; }
  })();
  return syncing;
}
async function syncOnce() {
  const d = await db.getMeta('push', null);
  if (!d?.endpoint || !('serviceWorker' in navigator)) return;
  // the push address can change (iOS renews it, or notifications were turned off in Settings)
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) { if (reg) await forget(); return; }
  if (sub.endpoint !== d.endpoint) await sendSubscription(sub);
  const body = await payload(), text = JSON.stringify(body);
  if (text === await db.getMeta('pushSync', null)) return;
  try { await call('PUT', '/reminders', body); }
  catch (e) {
    if (e.status !== 404) throw e;
    await sendSubscription(sub);   // the server dropped this phone (Apple once said it was gone): sign up again
    await call('PUT', '/reminders', body);
  }
  await db.setMeta('pushSync', text);
}
// notifications were turned off for Day Two: keep the reminders, mark them off, forget the push address
async function forget() {
  const d = await db.getMeta('push', null);
  try { await call('DELETE', '/subscribe'); } catch {}
  if (d) await db.setMeta('push', { ...d, endpoint: null });
  await db.setMeta('pushSync', null);
  const rs = await list();
  if (rs.some(r => r.on)) await db.setMeta('reminders', rs.map(r => ({ ...r, on: false })));
}

// ---- "already written today": an entry for today in a reminder's journal
export async function wrote(entry) {
  if (!entry || entry.day !== db.dayKey(Date.now())) return;
  navigator.clearAppBadge?.().catch(() => {});
  if (!(await subscribed())) return;
  const ids = [];
  for (const r of await list()) if (r.on && r.skip !== false && (await hooks.journalFor(r)) === entry.journalId) ids.push(r.id);
  if (!ids.length) return;
  const date = entry.day, done = await db.getMeta('pushDone', null);
  const fresh = ids.filter(id => !(done?.date === date && done.ids.includes(id)));
  if (!fresh.length) return;
  try {
    await call('POST', '/done', { date, reminders: fresh });
    await db.setMeta('pushDone', { date, ids: done?.date === date ? [...done.ids, ...fresh] : fresh });
  } catch (e) { console.warn('reminders: done later', e); }
}

export async function test() { await sync(); return call('POST', '/test', {}); }

// a reminder as words: "9:00 pm · Every day"
const DAY_NAMES = [0, 1, 2, 3, 4, 5, 6].map(i => new Date(2026, 0, 4 + i).toLocaleString(undefined, { weekday: 'short' }));
export function timeLabel(t) { const [hh, mm] = t.split(':').map(Number); return new Date(2026, 0, 1, hh, mm).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit' }); }
export function daysLabel(days) {
  const s = [...new Set(days)].sort().join('');
  if (s === '0123456') return 'Every day';
  if (s === '12345') return 'Weekdays';
  if (s === '06') return 'Weekends';
  return [1, 2, 3, 4, 5, 6, 0].filter(d => days.includes(d)).map(d => DAY_NAMES[d]).join(' ');
}
