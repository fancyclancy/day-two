// End to end against `npm run dev` (local D1 with schema.sql applied --local; DEV=1 in .dev.vars enables POST /__run).
// A fake push service on localhost:8799 plays the phone: it decrypts each push with the phone's key.
import http from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { b64u } from '../src/webpush.js';
const ece = createRequire(import.meta.url)('http_ece');

const W = 'http://localhost:8787';
const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
const authSecret = randomBytes(16);
const PATH = '/push/' + b64u(randomBytes(9));
const got = [];
let reply = 201;
const svc = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    if (req.url !== PATH) { res.writeHead(410); res.end(); return; }   // a device left over from an earlier run
    const msg = JSON.parse(ece.decrypt(Buffer.concat(chunks), { version: 'aes128gcm', privateKey: ecdh, authSecret }).toString());
    got.push({ path: req.url, auth: req.headers.authorization, ttl: req.headers.ttl, msg });
    res.writeHead(reply); res.end();
  });
}).listen(8799);

const dev = b64u(randomBytes(16)), key = b64u(randomBytes(32));
const call = async (method, path, body, k = key, origin) => {
  const r = await fetch(W + path, { method, body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${dev}.${k}`, 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) } });
  return { status: r.status, cors: r.headers.get('access-control-allow-origin'), body: await r.json().catch(() => null) };
};
const tick = async (iso) => { await fetch(`${W}/__run?time=${Date.parse(iso)}`, { method: 'POST' }); };
const sub = { endpoint: 'http://localhost:8799' + PATH, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(authSecret) } };

let r = await call('POST', '/subscribe', { subscription: sub, tz: 'Asia/Tokyo' }, key, 'https://fancyclancy.github.io');
assert.equal(r.status, 200); assert.equal(r.body.created, true); assert.equal(r.cors, 'https://fancyclancy.github.io');
r = await call('POST', '/subscribe', { subscription: sub, tz: 'Asia/Tokyo' }, b64u(randomBytes(32)));
assert.equal(r.status, 403, 'another key is refused');
r = await call('POST', '/subscribe', { subscription: { ...sub, endpoint: 'https://evil.example/x' }, tz: 'Asia/Tokyo' });
assert.equal(r.status, 400, 'unknown push host refused');
r = await call('POST', '/subscribe', { subscription: sub, tz: 'Asia/Tokyo' }, key, 'https://evil.example');
assert.equal(r.cors, null, 'no CORS for other sites');

r = await call('PUT', '/reminders', { tz: 'Asia/Tokyo', reminders: [
  { id: 'gratitude', name: 'Gratitude', time: '21:00', days: [0,1,2,3,4,5,6], journal: 'j-grat', pack: 'gratitude', skip: true,
    prompts: { '2026-12-16': { id: 'g-012', text: 'What made you smile today?' } } },
  { id: 'wisdom', name: 'Wisdom', time: '07:30', days: [1,2,3,4,5], journal: 'j-pers', pack: 'wisdom', on: false },
] });
assert.equal(r.status, 200); assert.equal(r.body.reminders, 2);

await tick('2026-12-16T11:55:00Z');   // 20:55 Tokyo: nothing
assert.equal(got.length, 0);
await tick('2026-12-16T12:00:00Z');   // 21:00 Tokyo: Gratitude goes
assert.equal(got.length, 1);
assert.deepEqual(got[0].msg, { title: 'Gratitude', body: 'What made you smile today?', tag: 'r-gratitude',
  url: '#/new?j=j-grat&p=g-012&r=gratitude', reminder: 'gratitude', date: '2026-12-16' });
assert.match(got[0].auth, /^vapid t=.+, k=.+$/);
await tick('2026-12-16T12:05:00Z');   // same evening: not again
assert.equal(got.length, 1);

r = await call('POST', '/done', { date: '2026-12-17', reminders: ['gratitude'] });
assert.equal(r.status, 200);
await tick('2026-12-17T12:00:00Z');   // written already on the 17th: skipped
assert.equal(got.length, 1);
await tick('2026-12-18T12:00:00Z');   // the 18th, no prompt sent for that day: the plain line
assert.equal(got.length, 2);
assert.equal(got[1].msg.body, 'A few minutes for today’s page.');
assert.equal(got[1].msg.url, '#/new?j=j-grat&r=gratitude');

r = await call('POST', '/test', {});
assert.equal(r.status, 200); assert.equal(got[2].msg.body, 'Reminders are working.');
r = await call('POST', '/test', {});
assert.equal(r.status, 429, 'test is rate limited');

reply = 410;   // Apple says the subscription is gone: the device is forgotten
await tick('2026-12-19T12:00:00Z');
assert.equal(got.length, 4);
r = await call('PUT', '/reminders', { reminders: [] });
assert.equal(r.status, 404, 'device was removed after 410');

// re-subscribe, then unsubscribe
await call('POST', '/subscribe', { subscription: sub, tz: 'Asia/Tokyo' });
r = await call('DELETE', '/subscribe');
assert.equal(r.status, 200);
assert.equal((await call('POST', '/done', { date: '2026-12-20', reminders: [] })).status, 404);

console.log('e2e: all checks passed;', got.length, 'pushes decrypted');
svc.close();
