// Saves a song's audio under its title. The file keeps the extension of the audio (a FLAC song, an imported WAV);
// an error answer is not saved as if it were the song.
export async function downloadSongAudio(song: { title?: string; audioUrl?: string }): Promise<void> {
  if (!song.audioUrl) return;
  const response = await fetch(song.audioUrl);
  if (!response.ok) throw new Error(`Download failed: ${response.status}`);
  const blob = await response.blob();
  const path = song.audioUrl.split(/[?#]/)[0];
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(path)?.[1] ?? 'mp3').toLowerCase();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${song.title || 'song'}.${ext}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
