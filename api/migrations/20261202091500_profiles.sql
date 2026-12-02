-- Full profiles: text, and the index of privately stored media (the bytes live in the R2 bucket PROFILE_MEDIA).
-- Additive only. The slot ranges and duration ceilings mirror src/profile/shared/limits.js; they are constraints
-- here so two simultaneous uploads can never take a profile past its quota.

CREATE TABLE IF NOT EXISTS profiles (
  -- Opaque account id supplied by whatever authenticates the request; this module never mints one
  user_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 40),
  bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 500),
  -- JSON array of strings
  interests TEXT NOT NULL DEFAULT '[]',
  -- Bumped by every text save; a save must name the version it edited
  version INTEGER NOT NULL DEFAULT 1,
  -- Upload rate limit: uploads started since upload_window_start (epoch ms)
  upload_window_start INTEGER NOT NULL DEFAULT 0,
  upload_window_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS profile_media (
  -- Unguessable id; a replaced file gets a new one, so a served URL never changes content
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES profiles (user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  slot INTEGER NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  -- Decided by the server from the bytes, never taken from the upload's headers
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  -- Measured by the server from the file; NULL for photos
  duration_ms INTEGER,
  -- The question a voice answer responds to (src/profile/shared/prompts.json); NULL for photos and videos
  prompt_id TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, kind, slot),
  CHECK (
    (kind = 'photo' AND slot BETWEEN 0 AND 5 AND duration_ms IS NULL AND prompt_id IS NULL)
    OR (kind = 'video' AND slot BETWEEN 0 AND 1 AND duration_ms BETWEEN 1 AND 30000 AND prompt_id IS NULL)
    OR (kind = 'audio' AND slot BETWEEN 0 AND 1 AND duration_ms BETWEEN 1 AND 30000 AND prompt_id IS NOT NULL)
  )
);

-- R2 objects no profile points at: uploads in flight, and files replaced or deleted but not yet removed.
-- A key is written here before its object exists and leaves once the object is indexed or gone, so a
-- crash between D1 and R2 can never strand a private file unnoticed. sweepOrphans() drains it.
CREATE TABLE IF NOT EXISTS profile_media_orphans (
  r2_key TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS profile_media_orphans_created_at ON profile_media_orphans (created_at);
