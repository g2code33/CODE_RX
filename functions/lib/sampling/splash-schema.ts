/**
 * CODE Rx SOCIETY — SAMPLING Splash Studio schema (M14).
 *
 * Kept with the Sampling module it belongs to, so the game's own DDL is in one
 * place. Additive only: `CREATE TABLE IF NOT EXISTS` on new names, plus indexes.
 * Nothing here touches an existing Sampling table or row.
 */

// ---------------------------------------------------------------------------
// Splash Studio (M14) — the presentation layer of a game, never its engine
// ---------------------------------------------------------------------------
// One row per game holds the DRAFT and the pointer to what is published. The
// published snapshots live in immutable revisions, so editing a draft can never
// change what a participant is currently looking at.
export const SAMPLING_SPLASH_SCHEMA = `
CREATE TABLE IF NOT EXISTS sampling_splash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL UNIQUE,
  mode TEXT NOT NULL DEFAULT 'intro_only'
    CHECK (mode IN ('intro_only','announcements_only','both_separate','merged')),
  draft_json TEXT NOT NULL DEFAULT '{}',
  draft_updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  draft_updated_by_user_id INTEGER,
  draft_updated_by_label TEXT NOT NULL DEFAULT '',
  published_revision_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

-- Immutable. A revision is a complete snapshot of the content AND the mode, so
-- a published experience can always be reproduced exactly.
CREATE TABLE IF NOT EXISTS sampling_splash_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  revision_no INTEGER NOT NULL,
  mode TEXT NOT NULL
    CHECK (mode IN ('intro_only','announcements_only','both_separate','merged')),
  content_json TEXT NOT NULL DEFAULT '{}',
  published_by_user_id INTEGER,
  published_by_label TEXT NOT NULL DEFAULT '',
  published_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  note TEXT,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

-- Announcements have their own lifecycle and their own revisions: they are
-- content in their own right, independent of the introduction.
CREATE TABLE IF NOT EXISTS sampling_splash_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  pinned INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','scheduled','published','archived')),
  publish_at DATETIME,
  published_at DATETIME,
  archived_at DATETIME,
  created_by_user_id INTEGER,
  created_by_label TEXT NOT NULL DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  revision_no INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

CREATE TABLE IF NOT EXISTS sampling_splash_announcement_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  announcement_id INTEGER NOT NULL,
  game_id INTEGER NOT NULL,
  revision_no INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  status TEXT NOT NULL,
  publish_at DATETIME,
  saved_by_user_id INTEGER,
  saved_by_label TEXT NOT NULL DEFAULT '',
  saved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(announcement_id) REFERENCES sampling_splash_announcements(id)
);
`;

export const SAMPLING_SPLASH_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_splash_revision_game ON sampling_splash_revisions(game_id, revision_no DESC);
CREATE INDEX IF NOT EXISTS idx_splash_announcement_game ON sampling_splash_announcements(game_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_splash_announcement_due ON sampling_splash_announcements(status, publish_at);
CREATE INDEX IF NOT EXISTS idx_splash_announcement_revision ON sampling_splash_announcement_revisions(announcement_id, revision_no DESC);
`;
