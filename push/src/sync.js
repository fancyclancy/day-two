// Day Two sync: keeps an encrypted copy of each person's journal so their phone and laptop stay alike.
//
// Everything is encrypted on the device with a key made from the person's sync passphrase; this Worker only
// ever sees ciphertext plus what it needs to pass changes along: record kind and id, a running sequence
// number, the device's modification stamp, a deleted flag and sizes.
//
// Accounts: one per person (the owner, his brother…). A name, a random salt and the SHA-256 of an access key
// the device derives from the passphrase (the passphrase itself and the encryption key never leave the
// device). Making an account needs the invite code (Worker secret SYNC_INVITE), so strangers can't use the
// storage.
//
// API (JSON unless noted; all under /sync/):
//   POST   signup   {name, salt, auth, invite}  → {id}
//   POST   salt     {name}                      → {salt}          (so a second device can derive the keys)
//   POST   login    {name, auth}                → {id}
//   then `Authorization: Bearer <id>.<auth>` on:
//   GET    changes?since=N                      → {records: [{kind, id, seq, mod, deleted, data}], more, seq}
//   POST   push     {since, records: [{kind, id, mod, deleted, data}]}
//                                               → {accepted: [{kind, id, seq}], rejected: [{kind, id}]}
//                                                 (rejected = changed by another device after `since`: pull first)
//   PUT    blob/:id  (raw encrypted bytes)      → {ok, size}
//   GET    blob/:id                             → raw encrypted bytes
//   GET    usage                                → {bytes, total, limit}
//   DELETE account                              → removes the account, its records and its files

const KINDS = new Set(['entry', 'journal', 'media', 'prefs']);
const NAME = /^[a-z0-9][a-z0-9 ._-]{0,29}$/;
const RID = /^[A-Za-z0-9._-]{1,80}$/;
const B64U = /^[A-Za-z0-9_-]+$/;
const MAX_USERS = 10;
const MAX_RECORD = 1_000_000;        // one encrypted entry (base64)
const MAX_PUSH = 200;
const MAX_BLOB = 60 * 1024 * 1024;   // a 20-minute memo is ~10 MB
const PAGE = 300;
export const LIMIT = 10 * 1e9;       // R2's free tier
const SAFE = LIMIT * 0.97;           // stop taking files just short of it
const LOCK_AFTER = 5, LOCK_MS = 10 * 60e3;

export class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const same = (a, b) => {   // constant-time string compare
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
};
const normName = (n) => (typeof n === 'string' ? n.trim().toLowerCase().replace(/\s+/g, ' ') : '');
const body = (req) => req.json().catch(() => { throw new HttpError(400, 'bad json'); });
const blobKey = (user, id) => `u/${user}/${id}`;

export async function handleSync(req, env, path) {
  const m = req.method;
  if (m === 'POST' && path === 'signup') return signup(env, await body(req));
  if (m === 'POST' && path === 'salt') return salt(env, await body(req));
  if (m === 'POST' && path === 'login') return login(env, await body(req));
  const user = await authed(req, env);
  if (m === 'GET' && path === 'changes') return changes(env, user, new URL(req.url).searchParams);
  if (m === 'POST' && path === 'push') return push(env, user, await body(req));
  if (m === 'GET' && path === 'usage') return usage(env, user);
  if (m === 'DELETE' && path === 'account') return removeAccount(env, user);
  const b = /^blob\/([A-Za-z0-9._-]{1,80})$/.exec(path);
  if (b && m === 'PUT') return putBlob(req, env, user, b[1]);
  if (b && m === 'GET') return getBlob(env, user, b[1]);
  throw new HttpError(404, 'not found');
}

// ---- accounts

async function signup(env, b) {
  if (!env.SYNC_INVITE || typeof b.invite !== 'string' || !same(b.invite.trim().toLowerCase(), env.SYNC_INVITE.toLowerCase())) throw new HttpError(403, 'wrong invite code');
  const name = normName(b.name);
  if (!NAME.test(name)) throw new HttpError(400, 'bad name');
  if (!B64U.test(b.salt || '') || b.salt.length < 20 || b.salt.length > 64) throw new HttpError(400, 'bad salt');
  if (!B64U.test(b.auth || '') || b.auth.length < 40 || b.auth.length > 64) throw new HttpError(400, 'bad key');
  const { n } = await env.SYNC.prepare('SELECT COUNT(*) AS n FROM users').first();
  if (n >= MAX_USERS) throw new HttpError(429, 'no room for more people');
  if (await env.SYNC.prepare('SELECT 1 FROM users WHERE name = ?').bind(name).first()) throw new HttpError(409, 'name taken');
  const id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  await env.SYNC.prepare('INSERT INTO users (id, name, salt, auth_hash, created, seq, fails, locked_until) VALUES (?, ?, ?, ?, ?, 0, 0, 0)')
    .bind(id, name, b.salt, await sha256(b.auth), Date.now()).run();
  return json({ id, name });
}

async function salt(env, b) {
  const row = await env.SYNC.prepare('SELECT salt FROM users WHERE name = ?').bind(normName(b.name)).first();
  if (!row) throw new HttpError(404, 'no such name');
  return json({ salt: row.salt });
}

async function login(env, b) {
  const row = await env.SYNC.prepare('SELECT * FROM users WHERE name = ?').bind(normName(b.name)).first();
  if (!row) throw new HttpError(404, 'no such name');
  const now = Date.now();
  if (row.locked_until > now) throw new HttpError(429, 'too many tries');
  if (typeof b.auth !== 'string' || !same(await sha256(b.auth), row.auth_hash)) {
    const fails = row.fails + 1;
    await env.SYNC.prepare('UPDATE users SET fails = ?, locked_until = ? WHERE id = ?')
      .bind(fails >= LOCK_AFTER ? 0 : fails, fails >= LOCK_AFTER ? now + LOCK_MS : 0, row.id).run();
    throw new HttpError(403, 'wrong passphrase');
  }
  if (row.fails) await env.SYNC.prepare('UPDATE users SET fails = 0 WHERE id = ?').bind(row.id).run();
  return json({ id: row.id, name: row.name });
}

async function authed(req, env) {
  const m = /^Bearer ([A-Za-z0-9_-]{16,40})\.([A-Za-z0-9_-]{40,64})$/.exec(req.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'sign in first');
  const row = await env.SYNC.prepare('SELECT id, name, auth_hash, seq FROM users WHERE id = ?').bind(m[1]).first();
  if (!row || !same(await sha256(m[2]), row.auth_hash)) throw new HttpError(401, 'signed out');
  return row;
}

async function removeAccount(env, user) {
  let cursor;
  do {
    const list = await env.MEDIA.list({ prefix: `u/${user.id}/`, cursor });
    if (list.objects.length) await env.MEDIA.delete(list.objects.map(o => o.key));
    cursor = list.truncated ? list.cursor : null;
  } while (cursor);
  await env.SYNC.batch([
    env.SYNC.prepare('DELETE FROM records WHERE user_id = ?').bind(user.id),
    env.SYNC.prepare('DELETE FROM blobs WHERE user_id = ?').bind(user.id),
    env.SYNC.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return json({ ok: true });
}

// ---- records

async function changes(env, user, q) {
  const since = Math.max(0, Math.floor(+q.get('since') || 0));
  const { results } = await env.SYNC.prepare(`SELECT kind, id, seq, mod, deleted, data FROM records
    WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?`).bind(user.id, since, PAGE + 1).all();
  const more = results.length > PAGE;
  const records = results.slice(0, PAGE).map(r => ({ ...r, deleted: !!r.deleted }));
  return json({ records, more, seq: user.seq });
}

async function push(env, user, b) {
  const since = Math.max(0, Math.floor(+b.since || 0));
  if (!Array.isArray(b.records) || b.records.length > MAX_PUSH) throw new HttpError(400, 'bad records');
  const recs = b.records.map((r) => {
    if (!r || !KINDS.has(r.kind) || !RID.test(r.id || '') || !Number.isFinite(r.mod)) throw new HttpError(400, 'bad record');
    const deleted = !!r.deleted;
    if (!deleted && (typeof r.data !== 'string' || !r.data || r.data.length > MAX_RECORD)) throw new HttpError(400, 'bad record data');
    return { kind: r.kind, id: r.id, mod: Math.floor(r.mod), deleted, data: deleted ? null : r.data };
  });
  if (!recs.length) return json({ accepted: [], rejected: [] });
  // A record another device changed after this one last pulled is refused: the device pulls, settles the
  // clash (both copies kept for entries) and pushes again.
  const keys = recs.map(r => `${r.kind}:${r.id}`);
  const { results: have } = await env.SYNC.prepare(`SELECT kind, id, seq FROM records WHERE user_id = ?
    AND kind || ':' || id IN (SELECT value FROM json_each(?))`).bind(user.id, JSON.stringify(keys)).all();
  const seqOf = new Map(have.map(r => [`${r.kind}:${r.id}`, r.seq]));
  const ok = [], rejected = [];
  for (const r of recs) ((seqOf.get(`${r.kind}:${r.id}`) || 0) > since ? rejected : ok).push(r);
  if (!ok.length) return json({ accepted: [], rejected: rejected.map(({ kind, id }) => ({ kind, id })) });
  const { seq: top } = await env.SYNC.prepare('UPDATE users SET seq = seq + ? WHERE id = ? RETURNING seq').bind(ok.length, user.id).first();
  let s = top - ok.length;
  const stmts = [], accepted = [], gone = [];
  for (const r of ok) {
    s++;
    stmts.push(env.SYNC.prepare(`INSERT INTO records (user_id, kind, id, seq, mod, deleted, data) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, kind, id) DO UPDATE SET seq = excluded.seq, mod = excluded.mod, deleted = excluded.deleted, data = excluded.data`)
      .bind(user.id, r.kind, r.id, s, r.mod, r.deleted ? 1 : 0, r.data));
    if (r.kind === 'media' && r.deleted) {
      gone.push(blobKey(user.id, r.id));
      stmts.push(env.SYNC.prepare('DELETE FROM blobs WHERE user_id = ? AND id = ?').bind(user.id, r.id));
    }
    accepted.push({ kind: r.kind, id: r.id, seq: s });
  }
  await env.SYNC.batch(stmts);
  if (gone.length) await env.MEDIA.delete(gone);
  return json({ accepted, rejected: rejected.map(({ kind, id }) => ({ kind, id })) });
}

// ---- media files (photos, thumbnails, voice memos), encrypted on the device

async function totalBytes(env) {
  const { t } = await env.SYNC.prepare('SELECT COALESCE(SUM(size), 0) AS t FROM blobs').first();
  return t;
}

async function putBlob(req, env, user, id) {
  const len = +req.headers.get('Content-Length') || 0;
  if (len > MAX_BLOB) throw new HttpError(413, 'too big');
  const buf = await req.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_BLOB) throw new HttpError(400, 'bad file');
  const old = await env.SYNC.prepare('SELECT size FROM blobs WHERE user_id = ? AND id = ?').bind(user.id, id).first();
  if (await totalBytes(env) - (old?.size || 0) + buf.byteLength > SAFE) throw new HttpError(507, 'storage full');
  await env.MEDIA.put(blobKey(user.id, id), buf);
  await env.SYNC.prepare(`INSERT INTO blobs (user_id, id, size, created) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, id) DO UPDATE SET size = excluded.size`).bind(user.id, id, buf.byteLength, Date.now()).run();
  return json({ ok: true, size: buf.byteLength });
}

async function getBlob(env, user, id) {
  const obj = await env.MEDIA.get(blobKey(user.id, id));
  if (!obj) throw new HttpError(404, 'no such file');
  return new Response(obj.body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
}

async function usage(env, user) {
  const { b } = await env.SYNC.prepare('SELECT COALESCE(SUM(size), 0) AS b FROM blobs WHERE user_id = ?').bind(user.id).first();
  return json({ bytes: b, total: await totalBytes(env), limit: LIMIT, name: user.name });
}

function b64u(bytes) {
  let s = ''; for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
