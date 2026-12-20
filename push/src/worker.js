// Day Two's push server: a Cloudflare Worker that sends the phone its reminders, because a Home Screen web
// app on iOS can receive Web Push but can't schedule a notification of its own.
//
// It knows only what PLAN.md allows: the push address Apple gave the phone, the reminder schedules (time,
// days, time zone, journal id, prompt pack), the public prompt text the phone picked for the next few days,
// and the dates on which "skip if already written" applied. Never anything written in the journal.
//
// API (JSON; every call but OPTIONS carries `Authorization: Bearer <device>.<key>`, both made on the phone):
//   POST   /subscribe  {subscription, tz}       first call creates the device; later calls must match its key
//   PUT    /reminders  {tz, reminders: [...]}   replaces the device's reminders
//   POST   /done       {date, reminders: [ids]} "already written today": those reminders skip that date
//   POST   /test       {}                       sends a test notification now
//   DELETE /subscribe                           forgets the device and its reminders
// Cron (every 5 minutes): sends the reminders due in each phone's own time zone.

import { sendPush } from './webpush.js';
import { dueOccurrence, validZone } from './schedule.js';
import { handleSync, HttpError as SyncError } from './sync.js';

const MAX_DEVICES = 20;        // it's one person's app; caps what a stranger could make it do
const MAX_REMINDERS = 20;
const MAX_PROMPT_DAYS = 31;
const TEST_GAP = 20 * 1000;
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /\.push\.apple\.com$/, /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const FALLBACK_BODY = 'A few minutes for today’s page.';

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    try {
      const res = await route(req, env);
      for (const [k, v] of Object.entries(cors || {})) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError || e instanceof SyncError) return json({ error: e.message }, e.status, cors);
      console.error(e);
      return json({ error: 'server error' }, 500, cors);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDue(env, event.scheduledTime));
  },
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (obj, status = 200, extra) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...(extra || {}) } });

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin');
  if (!origin) return null;
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return null;
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
}

async function route(req, env) {
  const { pathname } = new URL(req.url);
  const key = `${req.method} ${pathname}`;
  if (key === 'GET /') return json({ ok: true, service: 'day-two-push' });
  // Sync (src/sync.js): everyone's encrypted journal copies, phone ↔ laptop.
  if (pathname.startsWith('/sync/')) return handleSync(req, env, pathname.slice(6));
  // Local testing only (DEV=1 lives in .dev.vars, never in the deployed Worker): run the cron at a chosen time.
  if (key === 'POST /__run' && env.DEV === '1') return json(await runDue(env, +new URL(req.url).searchParams.get('time') || Date.now()));
  const handlers = { 'POST /subscribe': subscribe, 'PUT /reminders': putReminders, 'POST /done': done,
    'POST /test': test, 'DELETE /subscribe': unsubscribe };
  const h = handlers[key];
  if (!h) throw new HttpError(404, 'not found');
  const auth = parseAuth(req);
  const body = req.method === 'DELETE' ? {} : await req.json().catch(() => { throw new HttpError(400, 'bad json'); });
  return h(env, auth, body);
}

// ---- auth: the phone makes a random device id and key once; we keep only the key's SHA-256 ----

function parseAuth(req) {
  const m = /^Bearer ([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{32,128})$/.exec(req.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'missing or bad authorization');
  return { id: m[1], key: m[2] };
}
async function keyHash(key) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function device(env, auth, { mustExist = true } = {}) {
  const row = await env.DB.prepare('SELECT * FROM devices WHERE id = ?').bind(auth.id).first();
  if (!row) { if (mustExist) throw new HttpError(404, 'unknown device'); return null; }
  if (row.key_hash !== await keyHash(auth.key)) throw new HttpError(403, 'wrong key');
  return row;
}

// ---- handlers ----

function checkSubscription(sub, env) {
  if (!sub || typeof sub.endpoint !== 'string' || !sub.keys) throw new HttpError(400, 'bad subscription');
  let url;
  try { url = new URL(sub.endpoint); } catch { throw new HttpError(400, 'bad endpoint'); }
  const devHosts = (env.DEV_PUSH_HOSTS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = (url.protocol === 'https:' && PUSH_HOSTS.some(r => r.test(url.hostname))) || devHosts.includes(url.host);
  if (!ok) throw new HttpError(400, 'not a known push service');
  const { p256dh, auth } = sub.keys;
  if (!/^[A-Za-z0-9_-]{86,88}$/.test(p256dh || '') || !/^[A-Za-z0-9_-]{21,24}$/.test(auth || '')) throw new HttpError(400, 'bad keys');
  return { endpoint: sub.endpoint, p256dh, auth };
}
function checkZone(tz) {
  if (!validZone(tz)) throw new HttpError(400, 'bad time zone');
  return tz;
}

async function subscribe(env, auth, body) {
  const sub = checkSubscription(body.subscription, env);
  const tz = checkZone(body.tz);
  const now = Date.now();
  const row = await device(env, auth, { mustExist: false });
  if (row) {
    await env.DB.prepare('UPDATE devices SET endpoint = ?, p256dh = ?, auth = ?, tz = ?, updated = ? WHERE id = ?')
      .bind(sub.endpoint, sub.p256dh, sub.auth, tz, now, auth.id).run();
  } else {
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM devices').first();
    if (n >= MAX_DEVICES) throw new HttpError(429, 'too many devices');
    await env.DB.prepare('INSERT INTO devices (id, key_hash, endpoint, p256dh, auth, tz, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(auth.id, await keyHash(auth.key), sub.endpoint, sub.p256dh, sub.auth, tz, now, now).run();
  }
  return json({ ok: true, created: !row });
}

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clip = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

function checkReminder(r) {
  if (!r || !ID.test(r.id || '')) throw new HttpError(400, 'bad reminder id');
  const tm = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(r.time || '');
  if (!tm) throw new HttpError(400, 'bad time');
  if (!Array.isArray(r.days) || !r.days.length || r.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new HttpError(400, 'bad days');
  const prompts = {};
  for (const [date, p] of Object.entries(r.prompts || {}).sort().slice(0, MAX_PROMPT_DAYS)) {
    if (DATE.test(date) && p && typeof p.text === 'string') prompts[date] = { id: clip(p.id, 40), text: clip(p.text, 300) };
  }
  return {
    id: r.id, name: clip(r.name, 60) || 'Day Two', time: +tm[1] * 60 + +tm[2],
    days: r.days.reduce((m, d) => m | (1 << d), 0),
    journal: clip(r.journal, 40), pack: clip(r.pack, 40),
    on: r.on === false ? 0 : 1, skip: r.skip === false ? 0 : 1, prompts: JSON.stringify(prompts),
  };
}

async function putReminders(env, auth, body) {
  await device(env, auth);
  if (!Array.isArray(body.reminders) || body.reminders.length > MAX_REMINDERS) throw new HttpError(400, 'bad reminders');
  const list = body.reminders.map(checkReminder);
  if (new Set(list.map(r => r.id)).size !== list.length) throw new HttpError(400, 'duplicate reminder id');
  const stmts = [];
  if (body.tz !== undefined) stmts.push(env.DB.prepare('UPDATE devices SET tz = ?, updated = ? WHERE id = ?').bind(checkZone(body.tz), Date.now(), auth.id));
  // An upsert keeps done_date and last_sent, so editing a reminder that has just gone off doesn't send it again.
  for (const r of list) {
    stmts.push(env.DB.prepare(`INSERT INTO reminders (device_id, id, name, time, days, journal, pack, on_, skip, prompts)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (device_id, id) DO UPDATE SET name = excluded.name, time = excluded.time, days = excluded.days,
        journal = excluded.journal, pack = excluded.pack, on_ = excluded.on_, skip = excluded.skip, prompts = excluded.prompts`)
      .bind(auth.id, r.id, r.name, r.time, r.days, r.journal, r.pack, r.on, r.skip, r.prompts));
  }
  const ids = list.map(r => r.id);
  stmts.push(ids.length
    ? env.DB.prepare(`DELETE FROM reminders WHERE device_id = ? AND id NOT IN (${ids.map(() => '?').join(',')})`).bind(auth.id, ...ids)
    : env.DB.prepare('DELETE FROM reminders WHERE device_id = ?').bind(auth.id));
  await env.DB.batch(stmts);
  return json({ ok: true, reminders: ids.length });
}

async function done(env, auth, body) {
  await device(env, auth);
  if (!DATE.test(body.date || '') || !Array.isArray(body.reminders) || body.reminders.some(id => !ID.test(id))) throw new HttpError(400, 'bad done');
  if (!body.reminders.length) return json({ ok: true });
  await env.DB.prepare(`UPDATE reminders SET done_date = ? WHERE device_id = ? AND id IN (${body.reminders.map(() => '?').join(',')})`)
    .bind(body.date, auth.id, ...body.reminders).run();
  return json({ ok: true });
}

async function test(env, auth) {
  const row = await device(env, auth);
  const now = Date.now();
  if (now - (row.last_test || 0) < TEST_GAP) throw new HttpError(429, 'wait a moment');
  await env.DB.prepare('UPDATE devices SET last_test = ? WHERE id = ?').bind(now, row.id).run();
  const r = await push(env, row, { title: 'Day Two', body: 'Reminders are working.', tag: 'test', url: '#/' });
  return json({ ok: r.status < 300, status: r.status, ...(r.text ? { detail: r.text } : {}) }, r.status < 300 ? 200 : 502);
}

async function unsubscribe(env, auth) {
  await device(env, auth);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM reminders WHERE device_id = ?').bind(auth.id),
    env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(auth.id),
  ]);
  return json({ ok: true });
}

// ---- sending ----

async function push(env, dev, message) {
  const r = await sendPush({ endpoint: dev.endpoint, p256dh: dev.p256dh, auth: dev.auth }, JSON.stringify(message),
    { privateJwk: env.VAPID_PRIVATE_JWK, subject: env.VAPID_SUBJECT });
  if (r.status === 404 || r.status === 410) {   // Apple says the subscription is gone: forget the device
    await env.DB.batch([
      env.DB.prepare('DELETE FROM reminders WHERE device_id = ?').bind(dev.id),
      env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(dev.id),
    ]);
  } else if (r.status >= 300) {
    console.warn('push failed', r.status, r.text);
  }
  return r;
}

export function messageFor(rem, date) {
  const p = JSON.parse(rem.prompts || '{}')[date];
  const q = new URLSearchParams();
  if (rem.journal) q.set('j', rem.journal);
  if (p && p.id) q.set('p', p.id);
  q.set('r', rem.id);
  return { title: rem.name, body: p ? p.text : FALLBACK_BODY, tag: `r-${rem.id}`, url: `#/new?${q}`, reminder: rem.id, date };
}

export async function runDue(env, now) {
  const { results } = await env.DB.prepare(`SELECT r.*, d.endpoint, d.p256dh, d.auth, d.tz FROM reminders r
    JOIN devices d ON d.id = r.device_id WHERE r.on_ = 1 AND d.endpoint IS NOT NULL`).all();
  let sent = 0, skipped = 0;
  for (const rem of results) {
    const occ = dueOccurrence(now, rem.tz, rem.time, rem.days);
    if (!occ || rem.last_sent === occ.date) continue;
    // Mark it first: if the push hangs or the run is cut short, a later run doesn't send it twice.
    await env.DB.prepare('UPDATE reminders SET last_sent = ? WHERE device_id = ? AND id = ?').bind(occ.date, rem.device_id, rem.id).run();
    if (rem.skip && rem.done_date === occ.date) { skipped++; continue; }
    const r = await push(env, { id: rem.device_id, endpoint: rem.endpoint, p256dh: rem.p256dh, auth: rem.auth }, messageFor(rem, occ.date));
    if (r.status < 300) sent++;
  }
  if (sent || skipped) console.log(`reminders: ${sent} sent, ${skipped} skipped (already written)`);
  return { sent, skipped };
}
