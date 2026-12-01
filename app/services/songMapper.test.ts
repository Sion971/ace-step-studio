// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { toSong, formatSongDuration } from './songMapper';

// A row as the server sends it (db/song-columns.ts): every column of a song, snake_case.
const row = {
  id: 's1', user_id: 'u1', title: 'Dans ses pas', lyrics: '[verse]\nla', style: 'chanson', caption: 'a french song',
  cover_url: '/covers/s1.png', audio_url: '/audio/s1.mp3', duration: 187, bpm: 96, key_scale: 'A minor', time_signature: '4',
  tags: ['pop'], is_public: 1, like_count: 2, view_count: 5, created_at: '2026-10-19 02:15:00',
  generation_params: '{"seed":7}', dit_model: 'acestep-v15-turbo', lm_model: 'acestep-5Hz-lm-1.7B', lm_backend: 'pt',
  generation_time: 42, lrc_content: '[00:01.00]la', openrouter_model: 'x/y', creator: 'sion', creator_avatar: '/a.png',
};

describe('toSong', () => {
  it('maps every column of a song to the app\'s Song', () => {
    expect(toSong(row)).toEqual({
      id: 's1', userId: 'u1', title: 'Dans ses pas', lyrics: '[verse]\nla', style: 'chanson',
      coverUrl: '/covers/s1.png', audioUrl: '/audio/s1.mp3', duration: '3:07', bpm: 96, keyScale: 'A minor', timeSignature: '4',
      tags: ['pop'], isPublic: true, likeCount: 2, viewCount: 5, createdAt: new Date('2026-10-19T02:15:00Z'),
      generationParams: { seed: 7 }, ditModel: 'acestep-v15-turbo', lmModel: 'acestep-5Hz-lm-1.7B', lmBackend: 'pt',
      generationTime: 42, lrcContent: '[00:01.00]la', openrouterModel: 'x/y', creator: 'sion', creator_avatar: '/a.png',
    });
  });

  it('accepts a song already in camelCase (an object the app made, or one api.ts transformed)', () => {
    const app = toSong(row);
    expect(toSong(app)).toEqual(app);
  });

  it('fills a sparse row with the defaults the views rely on', () => {
    const s = toSong({ id: 'x', title: 't', created_at: '2026-01-01T00:00:00.000Z' });
    expect(s).toMatchObject({ lyrics: '', style: '', tags: [], likeCount: 0, viewCount: 0, isPublic: false, bpm: 0, keyScale: '', timeSignature: '', duration: '0:00' });
    expect(s.coverUrl.startsWith('data:image/svg+xml')).toBe(true);
    expect(s.audioUrl).toBeUndefined();
    expect(s.generationParams).toBeUndefined();
  });

  it('keeps generation parameters already parsed, and drops unreadable ones', () => {
    expect(toSong({ ...row, generation_params: { seed: 3 } }).generationParams).toEqual({ seed: 3 });
    expect(toSong({ ...row, generation_params: '{oops' }).generationParams).toBeUndefined();
  });

  it('keeps a length already formatted', () => {
    expect(toSong({ ...row, duration: '2:05' }).duration).toBe('2:05');
  });

  it('does not leak snake_case names', () => {
    const s = toSong(row) as unknown as Record<string, unknown>;
    for (const k of ['cover_url', 'audio_url', 'like_count', 'view_count', 'created_at', 'is_public', 'user_id', 'lrc_content', 'key_scale'])
      expect(s, k).not.toHaveProperty(k);
  });
});

describe('formatSongDuration', () => {
  it('formats seconds as "m:ss"', () => {
    expect(formatSongDuration(187)).toBe('3:07');
    expect(formatSongDuration(0)).toBe('0:00');
  });
});
