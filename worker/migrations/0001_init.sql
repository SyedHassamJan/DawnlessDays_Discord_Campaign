-- D1 migration 1. Apply with: npx wrangler d1 migrations apply tdd --remote   (or --local)
-- D1: accounts and history. The live game state lives in the Campaign Durable Object.
CREATE TABLE IF NOT EXISTS users (
  discord_id TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  faction    TEXT,                       -- null = spectator until the GM assigns a realm
  role       TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'gm')),
  last_login TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Realm passwords for players who prefer not to use Discord. faction '__gm__' is the GM password.
CREATE TABLE IF NOT EXISTS faction_passwords (
  faction    TEXT PRIMARY KEY,
  hash       TEXT NOT NULL,              -- pbkdf2$<iterations>$<salt b64>$<hash b64>
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS login_failures (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL                    -- unix seconds
);
CREATE INDEX IF NOT EXISTS login_failures_ip ON login_failures (ip, at);
-- One snapshot per resolved season (gzip of the state JSON), for restores and the turn timeline.
-- Stored in `data` here, or in the R2 bucket under `r2_key` when a SNAPSHOTS bucket is bound.
CREATE TABLE IF NOT EXISTS snapshots (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  turn       INTEGER NOT NULL,
  label      TEXT NOT NULL,
  data       BLOB,
  r2_key     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS audit (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL DEFAULT (datetime('now')),
  actor  TEXT NOT NULL,
  action TEXT NOT NULL
);
