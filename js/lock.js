// The lock: a 6-digit passcode (kept only as a salted PBKDF2 hash) and, on top of it, Face ID through a
// passkey made for this phone (WebAuthn, platform authenticator, user verification required). A gate
// against casual snooping, not encryption: the entries themselves are stored as they always are.
//   meta 'lock' { salt, hash, iter, cred (passkey id) | null, after (ms in the background before it locks) }
import * as db from './db.js';
import { icon } from './icons.js';

const ITER = 210000;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const AFTER = [[0, 'Immediately'], [60e3, 'After 1 minute'], [5 * 60e3, 'After 5 minutes'], [15 * 60e3, 'After 15 minutes']];

let cfg;
export async function config() { if (cfg === undefined) cfg = await db.getMeta('lock', null); return cfg; }
async function saveConfig(c) { cfg = c; await db.setMeta('lock', c); }

async function derive(code, salt, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
export async function setPasscode(code) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const old = await config();
  await saveConfig({ salt: b64(salt), hash: await derive(code, salt, ITER), iter: ITER, cred: old?.cred || null, after: old?.after ?? 5 * 60e3 });
}
export async function check(code) {
  const c = await config(); if (!c) return true;
  return (await derive(code, unb64(c.salt), c.iter)) === c.hash;
}
export async function turnOff() { await saveConfig(null); }
export async function setAfter(ms) { const c = await config(); if (c) await saveConfig({ ...c, after: ms }); }

// ---- Face ID (a passkey on this phone)
export async function canFaceID() {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}
export async function addFaceID() {
  const c = await config(); if (!c) return false;
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: 'Day Two', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Day Two lock', displayName: 'Day Two lock' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000, attestation: 'none',
  } });
  await saveConfig({ ...c, cred: b64(cred.rawId) });
  return true;
}
export async function removeFaceID() { const c = await config(); if (c) await saveConfig({ ...c, cred: null }); }
// true when the phone confirmed it's you (the browser only answers after Face ID or the phone's passcode)
async function faceID() {
  const c = await config(); if (!c?.cred) return false;
  try {
    await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: unb64(c.cred) }], userVerification: 'required', timeout: 60000,
    } });
    return true;
  } catch (e) { console.warn('Face ID', e.name); return false; }
}

// ---- the lock screen
let locked = false, hiddenAt = 0;
export const isLocked = () => locked;
const DOTS = 6;

export async function lockNow() {
  const c = await config(); if (!c || locked) return;
  locked = true;
  document.documentElement.classList.add('locked');
  document.getElementById('view').inert = true;
  document.getElementById('sheet-root').inert = true;
  document.activeElement?.blur?.();
  const el = document.createElement('div');
  el.id = 'lock'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Day Two is locked');
  el.innerHTML = `<div class="lk-in">
      <img class="lk-logo" src="icons/dt3-192.png" alt="" width="64" height="64">
      <h2>Enter passcode</h2>
      <div class="lk-dots" aria-hidden="true">${'<i></i>'.repeat(DOTS)}</div>
      <p class="lk-msg" role="status" aria-live="polite"></p>
      <div class="lk-pad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="lk-key" data-k="${n}"><span class="num">${n}</span></button>`).join('')}
        ${c.cred ? `<button class="lk-key ghost" data-k="face" aria-label="Unlock with Face ID">${icon('face', 30)}</button>` : '<span></span>'}
        <button class="lk-key" data-k="0"><span class="num">0</span></button>
        <button class="lk-key ghost" data-k="del" aria-label="Delete">${icon('backspace', 28)}</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  let code = '', fails = 0, waitUntil = 0, busy = false;
  const dots = [...el.querySelectorAll('.lk-dots i')], msg = el.querySelector('.lk-msg');
  const paint = () => dots.forEach((d, i) => d.classList.toggle('on', i < code.length));
  const open = () => {
    locked = false;
    document.documentElement.classList.remove('locked', 'cover');
    document.getElementById('view').inert = !!document.querySelector('.sheet-wrap');
    document.getElementById('sheet-root').inert = false;
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
    removeEventListener('keydown', onKey);
  };
  async function press(k) {
    if (busy) return;
    if (k === 'face') { busy = true; const ok = await faceID(); busy = false; if (ok) open(); return; }
    if (k === 'del') { code = code.slice(0, -1); paint(); return; }
    if (Date.now() < waitUntil) return;
    if (code.length >= DOTS) return;
    code += k; paint();
    if (code.length < DOTS) return;
    busy = true;
    const ok = await check(code);
    busy = false;
    if (ok) { open(); return; }
    fails++;
    el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
    setTimeout(() => { code = ''; paint(); }, 380);
    if (fails >= 5) {
      waitUntil = Date.now() + 30e3;
      msg.textContent = 'Too many tries. Wait 30 seconds.';
      setTimeout(() => { msg.textContent = ''; }, 30e3);
    } else msg.textContent = 'Wrong passcode';
  }
  el.addEventListener('click', (ev) => { const b = ev.target.closest('[data-k]'); if (b) press(b.dataset.k); });
  const onKey = (ev) => { if (/^\d$/.test(ev.key)) press(ev.key); else if (ev.key === 'Backspace') press('del'); };
  addEventListener('keydown', onKey);
  // Face ID straight away when the phone allows it without a tap (otherwise the button is there)
  if (c.cred && document.visibilityState === 'visible') setTimeout(() => { if (locked && !busy) press('face'); }, 350);
}

// lock on start, and again after the set time in the background. While the app is away a plain cover
// hides the page, so the app switcher's picture of it shows no writing.
export async function watch() {
  if (await config()) await lockNow();
  document.addEventListener('visibilitychange', async () => {
    const c = await config(); if (!c) return;
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); document.documentElement.classList.add('cover'); return; }
    if (!locked && Date.now() - hiddenAt >= (c.after ?? 5 * 60e3)) await lockNow();
    if (!locked) document.documentElement.classList.remove('cover');
  });
}
