-- Day Two sync (D1 `day-two-sync`). Apply with: npx wrangler d1 execute day-two-sync --file sync-schema.sql [--local|--remote]
-- Everything in `data` is AES-GCM ciphertext made on the device; the server can't read it.
CREATE TABLE IF NOT EXISTS users (
  id           TEXT PRIMARY KEY,     -- random
  name         TEXT NOT NULL UNIQUE, -- lower case, what the person signs in with
  salt         TEXT NOT NULL,        -- for the device's PBKDF2 (not secret)
  auth_hash    TEXT NOT NULL,        -- SHA-256 of the access key the device derives from the passphrase
  created      INTEGER,
  seq          INTEGER NOT NULL DEFAULT 0,   -- last change number handed out
  fails        INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS records (
  user_id TEXT NOT NULL,
  kind    TEXT NOT NULL,           -- entry | journal | media | prefs
  id      TEXT NOT NULL,
  seq     INTEGER NOT NULL,        -- when it last changed, in this person's change order
  mod     INTEGER NOT NULL,        -- the device's stamp for this version (tells a device its own echo)
  deleted INTEGER NOT NULL DEFAULT 0,
  data    TEXT,                    -- encrypted, base64url
  PRIMARY KEY (user_id, kind, id)
);
CREATE INDEX IF NOT EXISTS records_seq ON records (user_id, seq);
CREATE TABLE IF NOT EXISTS blobs (
  user_id TEXT NOT NULL,
  id      TEXT NOT NULL,           -- R2 key u/<user_id>/<id>
  size    INTEGER NOT NULL,
  created INTEGER,
  PRIMARY KEY (user_id, id)
);
