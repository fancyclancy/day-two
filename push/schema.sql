-- Day Two push server (D1). Apply with: npx wrangler d1 execute day-two-push --file schema.sql [--local|--remote]
CREATE TABLE IF NOT EXISTS devices (
  id        TEXT PRIMARY KEY,      -- random, made on the phone
  key_hash  TEXT NOT NULL,         -- SHA-256 of the phone's random key (the key itself is never stored)
  endpoint  TEXT,                  -- the push address Apple gave the phone
  p256dh    TEXT,
  auth      TEXT,
  tz        TEXT NOT NULL DEFAULT 'UTC',
  created   INTEGER,
  updated   INTEGER,
  last_test INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reminders (
  device_id TEXT NOT NULL,
  id        TEXT NOT NULL,
  name      TEXT,                  -- notification title, e.g. "Gratitude"
  time      INTEGER NOT NULL,      -- minutes after local midnight
  days      INTEGER NOT NULL,      -- bitmask, bit 0 = Sunday
  journal   TEXT,
  pack      TEXT,
  on_       INTEGER NOT NULL DEFAULT 1,
  skip      INTEGER NOT NULL DEFAULT 1,  -- skip a day already written
  prompts   TEXT,                  -- JSON {date: {id, text}} from the public prompt list, picked by the phone
  done_date TEXT,                  -- last local date the phone said "written today"
  last_sent TEXT,                  -- last local date handled (sent or skipped)
  PRIMARY KEY (device_id, id)
);
