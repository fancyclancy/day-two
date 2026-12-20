// Sync end to end against `npm run dev` (local D1 day-two-sync with sync-schema.sql applied --local, local R2,
// SYNC_INVITE in .dev.vars). Plays a phone and a laptop of one person, and a second person.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { derive, newSalt, importKey, sealJSON, openJSON, seal, open } from '../../app/js/synccrypto.js';

const W = (process.env.SYNC_URL || 'http://localhost:8787') + '/sync/';
const invite = /SYNC_INVITE=(.*)/.exec(readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8'))[1].trim();
const run = Date.now().toString(36);

async function call(method, path, body, auth, raw) {
  const r = await fetch(W + path, { method, body: raw ?? (body && JSON.stringify(body)),
    headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
}

// ---- accounts
const name = `liam-${run}`, pass = 'correct horse battery staple';
const salt = newSalt();
const k = await derive(pass, salt);
let r = await call('POST', 'signup', { name, salt, auth: k.auth, invite: 'nope' });
assert.equal(r.status, 403, 'needs the invite code');
r = await call('POST', 'signup', { name: name.toUpperCase(), salt, auth: k.auth, invite });
assert.equal(r.status, 200, JSON.stringify(r.body)); const uid = r.body.id; assert.equal(r.body.name, name);
r = await call('POST', 'signup', { name, salt, auth: k.auth, invite });
assert.equal(r.status, 409, 'a name is taken once');
const phone = `${uid}.${k.auth}`;
const key = await importKey(k.key);

// laptop: salt by name, derive, log in
r = await call('POST', 'salt', { name: ` ${name.toUpperCase()} ` }); assert.equal(r.body.salt, salt);
const k2 = await derive(pass, r.body.salt); assert.equal(k2.key, k.key);
r = await call('POST', 'login', { name, auth: (await derive('wrong', salt)).auth }); assert.equal(r.status, 403);
r = await call('POST', 'login', { name, auth: k2.auth }); assert.equal(r.status, 200); assert.equal(r.body.id, uid);
const laptop = `${uid}.${k2.auth}`;
r = await call('GET', 'changes?since=0', null, `${uid}.${(await derive('wrong', salt)).auth}`); assert.equal(r.status, 401);

// ---- records: phone pushes, laptop pulls
const e1 = { id: 'e1', title: 'Hello', text: 'from the phone', mod: 100 };
r = await call('POST', 'push', { since: 0, records: [
  { kind: 'entry', id: 'e1', mod: 100, data: await sealJSON(key, 'entry:e1', e1) },
  { kind: 'journal', id: 'j1', mod: 50, data: await sealJSON(key, 'journal:j1', { id: 'j1', name: 'Personal' }) },
] }, phone);
assert.equal(r.status, 200); assert.equal(r.body.accepted.length, 2);
r = await call('GET', 'changes?since=0', null, laptop);
assert.equal(r.body.records.length, 2); assert.equal(r.body.more, false);
const got = r.body.records.find(x => x.id === 'e1');
assert.deepEqual(await openJSON(key, 'entry:e1', got.data), e1);
await assert.rejects(openJSON(key, 'entry:e2', got.data), 'bound to its kind and id');
const seqAfterPull = Math.max(...r.body.records.map(x => x.seq));

// laptop edits e1 (pulled up to seqAfterPull): accepted
r = await call('POST', 'push', { since: seqAfterPull, records: [{ kind: 'entry', id: 'e1', mod: 200, data: await sealJSON(key, 'entry:e1', { ...e1, text: 'laptop', mod: 200 }) }] }, laptop);
assert.equal(r.body.accepted.length, 1);
// phone, still at its old view (since = 2 before the laptop's change), edits e1 too: refused, pull first
r = await call('POST', 'push', { since: seqAfterPull, records: [{ kind: 'entry', id: 'e1', mod: 300, data: await sealJSON(key, 'entry:e1', { ...e1, text: 'phone again', mod: 300 }) }] }, phone);
assert.equal(r.body.accepted.length, 0); assert.deepEqual(r.body.rejected, [{ kind: 'entry', id: 'e1' }]);
r = await call('GET', `changes?since=${seqAfterPull}`, null, phone);
assert.equal(r.body.records.length, 1); assert.equal((await openJSON(key, 'entry:e1', r.body.records[0].data)).text, 'laptop');

// ---- files
const bytes = new Uint8Array(300_000).map((_, i) => i % 251);
const sealed = await seal(key, 'media:m1', bytes);
r = await call('PUT', 'blob/m1', null, phone, sealed); assert.equal(r.status, 200); assert.equal(r.body.size, sealed.length);
r = await call('GET', 'blob/m1', null, laptop); assert.equal(r.status, 200);
assert.deepEqual(await open(key, 'media:m1', r.body), bytes);
r = await call('GET', 'usage', null, laptop); assert.equal(r.body.bytes, sealed.length); assert.ok(r.body.limit >= 1e10);
// a deleted media record takes its file with it
const top = (await call('GET', 'changes?since=0', null, phone)).body.seq;
r = await call('POST', 'push', { since: top, records: [{ kind: 'media', id: 'm1', mod: 1, deleted: true }] }, phone);
assert.equal(r.body.accepted.length, 1);
r = await call('GET', 'blob/m1', null, laptop); assert.equal(r.status, 404);
r = await call('GET', 'usage', null, laptop); assert.equal(r.body.bytes, 0);

// ---- a second person sees none of it
const s2 = newSalt(), kb = await derive('another passphrase', s2);
r = await call('POST', 'signup', { name: `brother-${run}`, salt: s2, auth: kb.auth, invite }); assert.equal(r.status, 200);
const bro = `${r.body.id}.${kb.auth}`;
r = await call('GET', 'changes?since=0', null, bro); assert.equal(r.body.records.length, 0);
r = await call('PUT', 'blob/m2', null, phone, sealed); assert.equal(r.status, 200);
r = await call('GET', 'blob/m2', null, bro); assert.equal(r.status, 404, "can't read another person's file");

// ---- paging: more than one page of changes
const many = await Promise.all(Array.from({ length: 320 }, async (_, i) => ({ kind: 'entry', id: `p${i}`, mod: 1, data: await sealJSON(key, `entry:p${i}`, { i }) })));
const nowSeq = (await call('GET', 'changes?since=0', null, phone)).body.seq;
r = await call('POST', 'push', { since: nowSeq, records: many.slice(0, 200) }, phone); assert.equal(r.body.accepted.length, 200);
r = await call('POST', 'push', { since: nowSeq + 200, records: many.slice(200) }, phone); assert.equal(r.body.accepted.length, 120);
let since = 0, seen = 0, pages = 0;
for (;;) { const c = (await call('GET', `changes?since=${since}`, null, laptop)).body; seen += c.records.length; pages++; if (!c.more) break; since = c.records.at(-1).seq; }
assert.ok(pages >= 2 && seen === 323, `paged ${pages}, saw ${seen}`);

// ---- leaving: the account and its files go
r = await call('DELETE', 'account', null, bro); assert.equal(r.status, 200);
r = await call('GET', 'changes?since=0', null, bro); assert.equal(r.status, 401);
r = await call('DELETE', 'account', null, phone); assert.equal(r.status, 200);
r = await call('POST', 'login', { name, auth: k.auth }); assert.equal(r.status, 404);
// five wrong passphrases lock a name for a while
const s3 = newSalt(), k3 = await derive('x', s3), n3 = `lock-${run}`;
const id3 = (await call('POST', 'signup', { name: n3, salt: s3, auth: k3.auth, invite })).body.id;
for (let i = 0; i < 5; i++) await call('POST', 'login', { name: n3, auth: k.auth });
r = await call('POST', 'login', { name: n3, auth: k3.auth }); assert.equal(r.status, 429, 'locked after five misses');
await call('DELETE', 'account', null, `${id3}.${k3.auth}`);
console.log('sync e2e: all passed');
