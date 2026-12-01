// db/song-columns.ts
//
// The song columns every route returns, in one place. Each SELECT used to carry its own list and they drifted (the liked list
// had no BPM, key or synced lyrics, a playlist almost nothing). A new song column goes here, once, after its migration.
// Use as `SELECT ${SONG_COLUMNS}, <extras> FROM songs s ...` (the table must be aliased `s`).
export const SONG_COLUMN_NAMES = [
  'id', 'user_id', 'title', 'lyrics', 'style', 'caption', 'cover_url', 'audio_url',
  'duration', 'bpm', 'key_scale', 'time_signature', 'tags', 'is_public',
  'like_count', 'view_count', 'created_at', 'generation_params',
  'dit_model', 'lm_model', 'lm_backend', 'generation_time', 'lrc_content', 'openrouter_model',
] as const;

export const SONG_COLUMNS = SONG_COLUMN_NAMES.map((c) => `s.${c}`).join(', ');
