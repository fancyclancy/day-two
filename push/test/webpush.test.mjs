// Checks our encryption against http_ece (Martin Thomson's reference implementation of RFC 8188) and the
// VAPID token against Node's own ECDSA verify.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes, createPublicKey, verify } from 'node:crypto';
import { createRequire } from 'node:module';
const ece = createRequire(import.meta.url)('http_ece');
import { encrypt, vapidHeader, b64u, unb64u } from '../src/webpush.js';

function phone() {   // a subscriber key pair, as the phone's browser would make
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  return { ecdh, auth: randomBytes(16), keys: { p256dh: b64u(ecdh.getPublicKey()), auth: '' } };
}

test('payload decrypts with the reference implementation', async () => {
  for (const msg of ['hi', JSON.stringify({ title: 'Gratitude', body: 'What made you smile today? ☀' }), 'x'.repeat(3000)]) {
    const p = phone(); p.keys.auth = b64u(p.auth);
    const body = await encrypt(msg, p.keys);
    const out = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: p.ecdh, authSecret: p.auth });
    assert.equal(out.toString('utf8'), msg);
  }
});

test('VAPID token verifies and carries the right claims', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const h = await vapidHeader('https://web.push.apple.com/QXyz', { privateJwk: JSON.stringify(jwk), subject: 'https://example.org/' });
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h);
  const [head, claims, sig] = t.split('.');
  const c = JSON.parse(Buffer.from(unb64u(claims)));
  assert.equal(c.aud, 'https://web.push.apple.com');
  assert.equal(c.sub, 'https://example.org/');
  assert.ok(c.exp > Date.now() / 1000 && c.exp <= Date.now() / 1000 + 24 * 3600);
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(head + '.' + claims), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(unb64u(sig))));
  assert.equal(unb64u(k).length, 65);
});
