import { db } from './pool.js';

const migrations = `
-- Users table (simplified - no credits, no stripe, no tiers)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  bio TEXT,
  avatar_url TEXT,
  banner_url TEXT,
  is_admin INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Songs table
CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  lyrics TEXT,
  style TEXT,
  caption TEXT,
  cover_url TEXT,
  audio_url TEXT,
  duration INTEGER,
  bpm INTEGER,
  key_scale TEXT,
  time_signature TEXT,
  tags TEXT DEFAULT '[]',
  is_public INTEGER DEFAULT 0,
  is_featured INTEGER DEFAULT 0,
  like_count INTEGER DEFAULT 0,
  view_count INTEGER DEFAULT 0,
  has_video INTEGER DEFAULT 0,
  video_url TEXT,
  generation_params TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Generation jobs table (simplified - no credit_reserved)
CREATE TABLE IF NOT EXISTS generation_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  acestep_task_id TEXT,
  status TEXT DEFAULT 'pending',
  params TEXT,
  result TEXT,
  error TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Playlists table
CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  cover_url TEXT,
  is_public INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Playlist songs junction table
CREATE TABLE IF NOT EXISTS playlist_songs (
  playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  added_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (playlist_id, song_id)
);

-- Liked songs table
CREATE TABLE IF NOT EXISTS liked_songs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  liked_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, song_id)
);

-- Reference tracks (uploaded audio for use as references)
CREATE TABLE IF NOT EXISTS reference_tracks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  duration INTEGER,
  file_size_bytes INTEGER,
  tags TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_songs_user_id ON songs(user_id);
CREATE INDEX IF NOT EXISTS idx_songs_created_at ON songs(created_at);
CREATE INDEX IF NOT EXISTS idx_songs_is_public ON songs(is_public);
CREATE INDEX IF NOT EXISTS idx_songs_is_featured ON songs(is_featured);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_user_id ON generation_jobs(user_id);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_status ON generation_jobs(status);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_created_at ON generation_jobs(created_at);
CREATE INDEX IF NOT EXISTS idx_playlists_user_id ON playlists(user_id);
CREATE INDEX IF NOT EXISTS idx_reference_tracks_user_id ON reference_tracks(user_id);
CREATE INDEX IF NOT EXISTS idx_reference_tracks_created_at ON reference_tracks(created_at);
`;

function migrate(): void {
  console.log('Running SQLite database migrations...');

  try {
    // Execute the entire migration script at once
    db.exec(migrations);
    // Add dit_model column if not exists
    try { db.exec('ALTER TABLE reference_tracks ADD COLUMN analysis TEXT'); } catch {}
    // Cover of an import (the picture embedded in the file, or one set from the cover window); '' = looked, none found.
    try { db.exec('ALTER TABLE reference_tracks ADD COLUMN cover_key TEXT'); } catch {}
    // Imported audio in playlists and workspaces. playlist_songs points at songs, and an import is a reference track (shown as
    // "upload_<id>"), so it has its own junction table; both share the positions of a playlist.
    db.exec(`CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      track_id TEXT NOT NULL REFERENCES reference_tracks(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      added_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (playlist_id, track_id)
    )`);
    // "My styles": styles saved from the Style box or a song's details (routes/saved-styles.ts). The same text once per user.
    db.exec(`CREATE TABLE IF NOT EXISTS saved_styles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      style TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (user_id, style)
    )`);
    // The favorite style (one per user, at most), used when the Style box is left empty.
    try { db.exec('ALTER TABLE saved_styles ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0'); } catch {}
    try { db.exec('ALTER TABLE songs ADD COLUMN dit_model TEXT'); } catch {}
    try { db.exec('ALTER TABLE songs ADD COLUMN lm_model TEXT'); } catch {}
    try { db.exec('ALTER TABLE songs ADD COLUMN lm_backend TEXT'); } catch {}
    try { db.exec('ALTER TABLE users ADD COLUMN settings TEXT'); } catch {}
    try { db.exec('ALTER TABLE songs ADD COLUMN generation_time INTEGER'); } catch {}
    try { db.exec('ALTER TABLE songs ADD COLUMN lrc_content TEXT'); } catch {}
    try { db.exec('ALTER TABLE songs ADD COLUMN openrouter_model TEXT'); } catch {}
    // Playlist or workspace.
    try { db.exec("ALTER TABLE playlists ADD COLUMN kind TEXT DEFAULT 'playlist'"); } catch {}
    // The bin (services/song-trash.ts): a deleted song, or imported audio, keeps its row for 30 days. What shows them reads these views,
    // which leave them out (library-views.test.ts); made again at each start, so that they have the columns added above.
    try { db.exec('ALTER TABLE songs ADD COLUMN deleted_at TEXT'); } catch {}
    try { db.exec('ALTER TABLE reference_tracks ADD COLUMN deleted_at TEXT'); } catch {}
    db.exec(`
      DROP VIEW IF EXISTS library_songs;
      DROP VIEW IF EXISTS library_playlist_songs;
      DROP VIEW IF EXISTS library_reference_tracks;
      DROP VIEW IF EXISTS library_playlist_tracks;
      CREATE VIEW library_songs AS SELECT * FROM songs WHERE deleted_at IS NULL;
      CREATE VIEW library_playlist_songs AS SELECT * FROM playlist_songs WHERE song_id IN (SELECT id FROM songs WHERE deleted_at IS NULL);
      CREATE VIEW library_reference_tracks AS SELECT * FROM reference_tracks WHERE deleted_at IS NULL;
      CREATE VIEW library_playlist_tracks AS SELECT * FROM playlist_tracks WHERE track_id IN (SELECT id FROM reference_tracks WHERE deleted_at IS NULL);
    `);
    console.log('Migrations completed successfully!');
  } catch (error) {
    // Check if it's just "already exists" errors
    const errorMsg = String(error);
    if (errorMsg.includes('already exists')) {
      console.log('Tables already exist, migrations completed!');
    } else {
      console.error('Migration failed:', error);
      throw error;
    }
  }
}

// Run migrations
migrate();
