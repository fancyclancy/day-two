// Web Push with nothing but Web Crypto: a VAPID-signed request (RFC 8292) carrying a payload encrypted for
// one phone (RFC 8291, "aes128gcm" content coding, RFC 8188). Runs in a Cloudflare Worker and in Node 20+.

const enc = new TextEncoder();

export function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

// The VAPID private key is kept as a JWK (a Worker secret); its public half, as the 65-byte uncompressed
// point in base64url, is what the app passes to pushManager.subscribe() and what goes in the "k=" parameter.
let signKey = null, signJwk = '';
async function vapidKey(jwkText) {
  if (signKey && signJwk === jwkText) return signKey;
  signKey = await crypto.subtle.importKey('jwk', JSON.parse(jwkText), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  signJwk = jwkText;
  return signKey;
}
export function publicKeyFromJwk(jwkText) {
  const j = JSON.parse(jwkText);
  return b64u(concat(new Uint8Array([4]), unb64u(j.x), unb64u(j.y)));
}

export async function vapidHeader(endpoint, { privateJwk, subject, now = Date.now() }) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  // Web Crypto's ECDSA signature is already r || s (64 bytes), the form JWS wants.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await vapidKey(privateJwk), enc.encode(head + '.' + claims));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${publicKeyFromJwk(privateJwk)}`;
}

// Encrypts `payload` (a string) for a subscription's keys. Returns the request body: the aes128gcm header
// (salt, record size, our ephemeral public key) followed by one encrypted record.
export async function encrypt(payload, { p256dh, auth }, { salt = crypto.getRandomValues(new Uint8Array(16)), ephemeral } = {}) {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const as = ephemeral || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const plain = concat(enc.encode(payload), new Uint8Array([2]));   // 0x02: the last (only) record
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

// Sends one push. Resolves to the push service's status: 201 sent, 404/410 the subscription is gone.
export async function sendPush(sub, payload, { privateJwk, subject, ttl = 4 * 3600, urgency = 'normal', fetcher = fetch }) {
  const body = await encrypt(payload, sub);
  const res = await fetcher(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, { privateJwk, subject }),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: urgency,
    },
    body,
  });
  return { status: res.status, text: res.ok ? '' : (await res.text()).slice(0, 300) };
}
