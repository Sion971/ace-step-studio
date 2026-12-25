// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { en } from './en';
import { APP_DIR, displayedStrings, sourceFiles } from './displayedStrings.testutil';

// Fails when a component shows a text that does not go through t() or tf(), whatever its language: such a text stays the same in
// the six languages. hardcodedFrench.test.ts did this for French only, so the English ones went through ("No songs yet.",
// "Search results", "Stored in your browser's localStorage").
//
// A text passes when every one of its words is a name or a unit of the list below, or a path, or a file name.
//
// Blind spots, by construction: a text returned by a function, or kept in a variable whose name does not say it is
// one (progressText, confirmLabel... are read); the message of a
// thrown error (most are for the console); the fallback of a key, t('key') || 'text', which is never shown.

/** Written alike in every language: names, units, abbreviations. A common word does not belong here: give it a key. */
const NAMES = new Set(`
  LUFS BPM MB KB kbps kHz MP3 FLAC JSON MIDI LRC GPU CPU RAM VRAM ETA ctx seed
  LoRA LoKr LM ADG OR IMG SDXL Turbo FFN AIMusic ACEStep ON OFF bf16
  ACE-Step Studio GitHub OpenRouter SDXL Spotify Apple Music YouTube Tidal Amazon Deezer Facebook WhatsApp Telegram Reddit LinkedIn
  Flash
  Euler Heun Midpoint A²S PingPong Bogacki RK4 DOPRI5 DEIS iPNDM 1st 2nd 3rd 4th 5th multi
  Linear Karras Cosine Beta Sway F5-TTS Logit-Normal SD3 Laplace SOTA
  Haar db2 db4 sym4 sym8 coif2
  offload pinned
  major 青龙圣者
`.trim().split(/\s+/));

/** Not shown: the states of a key test, the reason of an API error, the page's description for
 *  search engines. */
const INTERNAL = new Set(['testing', 'ok', 'fail', 'idle', 'Request failed',
  'Create original music with AI locally. Generate songs in any style with custom lyrics and professional quality using ACE-Step.']);

/** The words of a text that no language file translates. */
export function untranslatedWords(text: string): string[] {
  if (INTERNAL.has(text) || text in en) return []; // a key kept in a table, given to t() further on
  return text.replace(/\$\{…\}|&\w+;/g, ' ').split(/\s+/)
    .filter((token) => !/[/_@]|^\.|^sk-|^text-\w+-\d+$|^my-[a-z-]+$/.test(token)) // paths, file names, example names, the shape of an API key, CSS classes
    .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((word) => /\p{L}{2}/u.test(word) && !NAMES.has(word));
}

describe('text written directly in the interface', () => {
  it('sees an ordinary word, alone or next to a name', () => {
    expect(untranslatedWords('No songs yet.')).toEqual(['No', 'songs', 'yet']);
    expect(untranslatedWords('OpenRouter ON, but key not set')).toEqual(['but', 'key', 'not', 'set']);
    expect(untranslatedWords('${…} MB (${…} files)')).toEqual(['files']);
  });

  it('sees a text kept in a variable whose name says so', () => {
    expect(displayedStrings("const progressText = done ? 'All saved' : t('x');").map((f) => f.text)).toEqual(['All saved']);
  });

  it('sees the values of a table of labels', () => {
    expect(displayedStrings("const STEM_LABELS = { drums: 'Batterie', bass: 'Basse' };").map((f) => f.text)).toEqual(['Batterie', 'Basse']);
  });

  it('lets names, units and paths through', () => {
    for (const text of ['Euler (1st)', 'Karras', '${…} LUFS · ', '128 kbps', './path/to/audio/folder', '.wav, .mp3', 'sk-or-...', 'G major', '×', '→ checkpoints/']) {
      expect(untranslatedWords(text), text).toEqual([]);
    }
  });

  it('is in the language files, everywhere', () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(60); // guards the scan itself against silently reading nothing
    const offenders = files.flatMap((file) =>
      displayedStrings(fs.readFileSync(file, 'utf-8'), file)
        .filter(({ text, thrown }) => !thrown && untranslatedWords(text).length > 0)
        .map(({ line, text }) => `${path.relative(APP_DIR, file)}:${line}  « ${text.slice(0, 80)} »`));
    expect(offenders, 'shown as it is in every language: give it a key in the six language files and use t(), or add the name to NAMES').toEqual([]);
  });
});
