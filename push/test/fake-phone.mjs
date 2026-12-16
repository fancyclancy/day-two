// A fake push service for testing the app against `npm run dev`: prints a subscription the page can use
// (endpoint on localhost:8799 + keys), then decrypts every push sent to it and appends it to fake-phone.log.
import http from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { appendFileSync, writeFileSync } from 'node:fs';
import { b64u } from '../src/webpush.js';
const ece = createRequire(import.meta.url)('http_ece');

const LOG = new URL('../.wrangler/fake-phone.log', import.meta.url);
const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
const authSecret = randomBytes(16);
const sub = { endpoint: 'http://localhost:8799/push/' + b64u(randomBytes(9)), keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(authSecret) } };
writeFileSync(LOG, '');
http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    let line;
    try { line = ece.decrypt(Buffer.concat(chunks), { version: 'aes128gcm', privateKey: ecdh, authSecret }).toString(); }
    catch (e) { line = 'UNDECRYPTABLE ' + req.url; }
    appendFileSync(LOG, line + '\n');
    res.writeHead(201); res.end();
  });
}).listen(8799, () => console.log('SUB ' + JSON.stringify(sub)));
