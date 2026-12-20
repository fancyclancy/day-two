// Sync's encryption, Web Crypto only (also runs under Node for push/test/sync-e2e.mjs).
// The passphrase and salt make 64 bytes with PBKDF2-SHA-256: the first 32 are the AES-GCM key that never
// leaves the device, the last 32 the access key the server checks (it stores only that key's SHA-256).
// Each record and file: 12-byte random IV, then the ciphertext; "<kind>:<id>" is bound in as extra data,
// so the server can't swap one record's contents for another's.

export const ITERATIONS = 310_000;
const te = new TextEncoder(), td = new TextDecoder();

export function b64u(bytes) {
  bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
export const newSalt = () => b64u(crypto.getRandomValues(new Uint8Array(16)));

// → {key: raw AES key (base64url, kept on the device), auth: access key (base64url, sent to the server)}
export async function derive(passphrase, salt) {
  const base = await crypto.subtle.importKey('raw', te.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64u(salt), iterations: ITERATIONS }, base, 512));
  return { key: b64u(bits.subarray(0, 32)), auth: b64u(bits.subarray(32)) };
}
export const importKey = (raw) => crypto.subtle.importKey('raw', unb64u(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(key, aad, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}
export async function open(key, aad, sealed) {
  sealed = sealed instanceof Uint8Array ? sealed : new Uint8Array(sealed);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: te.encode(aad) }, key, sealed.subarray(12)));
}
export const sealJSON = async (key, aad, value) => b64u(await seal(key, aad, te.encode(JSON.stringify(value))));
export const openJSON = async (key, aad, s) => JSON.parse(td.decode(await open(key, aad, unb64u(s))));
