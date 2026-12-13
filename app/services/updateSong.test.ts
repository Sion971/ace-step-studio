import { afterEach, describe, expect, it, vi } from 'vitest';
import { songsApi } from './api';

// What PATCH /api/songs/:id sends back after a rename: the whole row, generation_params still as JSON text.
const row = {
  id: 's1', user_id: 'u1', title: 'Nouveau titre', lyrics: 'la', style: 'ballad', duration: 149, bpm: 71,
  key_scale: 'D minor', time_signature: '4', tags: [], is_public: 0, like_count: 0, view_count: 0,
  created_at: '2026-12-12 15:00:00', audio_url: '/audio/s1.flac', dit_model: 'acestep-v15-xl-merge-sft-turbo',
  lm_model: 'acestep-5Hz-lm-1.7B', lm_backend: 'pt', generation_time: 77,
  generation_params: '{"seed":42,"inferenceSteps":24,"guidanceScale":5,"thinking":true}',
  creator: 'Sion_971',
};

describe('songsApi.updateSong', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps every generation setting of a renamed song', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ song: row }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })));
    const { song } = await songsApi.updateSong('s1', { title: 'Nouveau titre' }, 'token');
    expect(song.title).toBe('Nouveau titre');
    expect(song.generationParams).toEqual({ seed: 42, inferenceSteps: 24, guidanceScale: 5, thinking: true });
    expect(song).toMatchObject({ keyScale: 'D minor', timeSignature: '4', bpm: 71, duration: '2:29' });
  });
});
