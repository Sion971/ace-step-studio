// "Sing this melody": the piano roll makes its notes into an audio guide (services/melodyRender.ts), imports it, and
// hands it to the Create panel in Melody mode. The piano roll is opened deep in other windows, so it reaches the app
// the way "Edit the audio" reaches the editor (openInStudio.ts): a window event the app listens for.

export const SING_MELODY_EVENT = 'ace-sing-melody';

/** An import, as POST /api/reference-tracks gives it back. */
export interface MelodyTrack { id: string; audio_url: string; filename: string }

export function sendMelodyToCreate(track: MelodyTrack): void {
  window.dispatchEvent(new CustomEvent<MelodyTrack>(SING_MELODY_EVENT, { detail: track }));
}

/** What the Create panel loads: the import as the source of a melody cover. */
export function melodySelection(track: MelodyTrack): { target: 'source'; url: string; title: string; mode: 'melody' } {
  return { target: 'source', url: track.audio_url, title: track.filename.replace(/\.[^/.]+$/, ''), mode: 'melody' };
}

/** The guide imported like any audio upload. */
export async function uploadMelody(file: File, token: string): Promise<MelodyTrack> {
  const formData = new FormData();
  formData.append('audio', file);
  const response = await fetch('/api/reference-tracks', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: formData,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.track) throw new Error(data.error || response.statusText || 'Upload failed');
  return data.track as MelodyTrack;
}
