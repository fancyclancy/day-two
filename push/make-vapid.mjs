// Makes the VAPID key pair once. Writes the private key (a JWK) to .dev.vars for `wrangler dev`, which is
// gitignored, and prints the public key the app needs. Refuses to overwrite an existing key, because a new
// one invalidates every subscription the phone has made.
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { publicKeyFromJwk } from './src/webpush.js';

const path = new URL('.dev.vars', import.meta.url);
if (existsSync(path) && readFileSync(path, 'utf8').includes('VAPID_PRIVATE_JWK')) {
  const jwk = /VAPID_PRIVATE_JWK='([^']+)'/.exec(readFileSync(path, 'utf8'))[1];
  console.log('Key already made. Public key:\n' + publicKeyFromJwk(jwk));
  process.exit(0);
}
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', kp.privateKey);
const jwk = JSON.stringify({ kty, crv, x, y, d });
writeFileSync(path, `VAPID_PRIVATE_JWK='${jwk}'\nALLOWED_ORIGINS='https://fancyclancy.github.io,http://localhost:8791,http://localhost:8792'\n`, { mode: 0o600 });
console.log('Wrote .dev.vars. Public key (goes in the app):\n' + publicKeyFromJwk(jwk));
