-- D1 migration 2: GM-uploaded pictures (realm emblems, unit images) and the last login per realm password.
CREATE TABLE IF NOT EXISTS media (
  id         TEXT PRIMARY KEY,             -- 32 random hex characters; served at /media/<id>
  type       TEXT NOT NULL CHECK (type IN ('image/png', 'image/jpeg', 'image/webp')),
  data       BLOB NOT NULL,
  size       INTEGER NOT NULL,
  by         TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE faction_passwords ADD COLUMN last_login TEXT;
