# Score from MIDI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** a "Score" button in the piano roll that shows the (edited) notes of a stem as sheet music, with print and a `.abc` download, using the song's own BPM, key and time signature.
**Architecture:** a pure converter turns the piano-roll notes into ABC text (quantised to the song's beat grid, split into notatable values, beamed by beat); a lazy-loaded view renders that ABC with abcjs. No server or engine change.
**Tech Stack:** React 19/TS (Vitest, happy-dom), `@tonejs/midi` (already there), `abcjs` (new, MIT).
**Status (24 Dec 2026):** corrected after trying task 1 on the real vocals and bass of "Au-delà de toute mesure". The user found the score better than hoped; tasks 1 to 4 are done. Added on the way: the launchers install a new npm package after a `git pull` (they only did when `node_modules` was missing).
**Spec:** none yet; this plan is the spec for version 1. Lyrics under the notes is version 2 (see the end).

## Global Constraints
- New dependency `abcjs` only (MIT). No GPL code: do not copy or call abcMIDI's `midi2abc`. Do not copy marmooo's `midi2abc` unless its repository licence is checked first and noted in the commit.
- Output follows ABC 2.1 (`X:`, `T:`, `M:`, `L:1/16`, `Q:1/4=<bpm>`, `K:<key>`).
- abcjs is loaded only when the score opens (`import('abcjs')`), so the main bundle does not grow.
- No abcjs audio: its synth fetches a soundfont from another site, and the Studio's CSP (`connectSrc` in `main-csp.ts`) does not allow it. The piano roll already plays the notes. Inline styles are allowed (`styleSrc 'unsafe-inline'`), so abcjs can draw.
- Version 1 is one voice (melody). The transcription adds octave ghosts, above as below, so "the highest note wins" writes leaps of two octaves: `melodyLine` keeps the path with the most sound and the fewest wide leaps (vocals: 410 notes of 499, bass: 236 of 389).
- Version 1 time signatures: 2/4, 3/4, 4/4 (beat = quarter note). Any other value falls back to 4/4, and the view says so.
- The Studio stores the time signature as `'3'`, not `'3/4'`: both are read.
- Texts in the six languages; the French ones say "vous". CHANGELOG under "### Project". No commit hash in files.

## Review Focus
- Spelling follows the key signature: a note the key already gives is written plain (F♯ in G major is `F`); a note that departs from it carries its sign (F natural in G major is `=F`, B natural in F major is `=B`).
- The same note signed in another octave of the bar is signed again: ABC extends an accidental to every octave, abcjs does not.
- Keys that do not exist on paper are renamed (D#, G#, A#, C# major → Eb, Ab, Bb, Db; Db, Gb minor → C#m, F#m): abcjs draws them wrong without a warning.
- The clef follows the middle of the part: treble, bass, or bass with an 8 (bass guitar, written an octave higher) under MIDI 45.
- An accidental lasts until the bar line: written once per bar, written again in the next bar, and a natural is written to cancel it inside the bar.
- Durations are notatable: every note or rest is split into 1, 2, 3, 4, 6, 8, 12 or 16 sixteenths, tied (`-`) for notes, and split at the beat where a value would hide the beat (no `C5`, no quarter note across beats 2–3 written as one sign when it starts off the beat).
- A note that crosses a bar line is split and tied, and every bar adds up to the time signature (the last bar is filled with rests).
- Notes are beamed by beat: no space inside a beat, one space between beats, `|` between bars, a line break every 4 bars.
- Times are converted with the **song's** BPM, never the MIDI header tempo (basic-pitch writes 120 for every file). That BPM is a whole number and is only a starting point: the song at "85" plays at 84.66, which is almost a beat off at the end. `fitGrid` finds the exact tempo in the notes.
- The first beat is not at 0 s. `fitGrid` finds the sixteenth grid; which sixteenth is the beat it only guesses, and it guessed half a beat off on both stems of the test song (syncopated). The shift field, in half beats, puts it right.
- Leftovers shorter than one grid step after quantisation are dropped.
- An unknown or empty key falls back to C major; an unknown BPM to 120 with a visible "BPM unknown, check it" note.
- The score view never blocks the piano roll: a failure to load abcjs shows a message and the roll still works.

### Task 1: ABC converter (pure)
**Files:** create `app/components/abcScore.ts` (+ `abcScore.test.ts`).
**Interfaces — produces:**
```ts
export interface Grid { bpm: number; offset: number; sure: boolean }
export interface GridOptions { bpm: number; offset?: number; grid?: 8 | 16; shiftBeats?: number }
export interface ScoreOptions extends GridOptions { keyScale?: string; timeSignature?: string; title?: string }
export function abcKey(keyScale?: string): string;
export function abcMeter(timeSignature?: string): { num: 2 | 3 | 4; fallback: boolean };
export function fitGrid(notes: RollNote[], bpm: number): Grid;      // exact tempo within 3 % of bpm, and the grid's offset in seconds
export function melodyLine(notes: RollNote[]): RollNote[];          // one voice, without octave ghosts
export function quantise(notes: RollNote[], o: GridOptions): GridNote[]; // in sixteenths
export function splitDuration(start: number, len: number, beat: number): number[];
export function spell(pitch: number, key: string, bar: Map<string, number>): string;
export function notesToAbc(notes: RollNote[], o: ScoreOptions): string;
```
**Spelling convention:** the key's own sharps or flats first; outside the key, sharps in sharp keys, flats in flat keys; in C major and A minor, sharps except B♭ and E♭.

- [x] Tests first:
  - header: `X:1`, `T:<title>`, `M:4/4`, `L:1/16`, `Q:1/4=120`, `K:C`;
  - eighth notes of 0.25 s at 120 BPM, C major scale from MIDI 60 → `C2D2 E2F2 G2A2 B2c2 |` (beamed by beat);
  - a gap becomes a rest (`z`), split like notes;
  - a half note starting on beat 4 of 4/4 → `C4-|C4`;
  - a note of 5 sixteenths starting on a beat → `C4-C` (never `C5`);
  - a dotted quarter on the beat stays `C6`;
  - the last bar is filled with rests to the full length;
  - octaves: MIDI 48 → `C,`, 60 → `C`, 72 → `c`, 84 → `c'`;
  - spelling: MIDI 66 in G → `F`; MIDI 65 in G → `=F`; MIDI 66 in C → `^F`; MIDI 70 in F → `B`; MIDI 71 in F → `=B`; MIDI 70 in C → `_B`; MIDI 63 in E minor → `^D`;
  - accidental per bar: `^F` twice in one bar is written `^F … F`; in the next bar `^F` again; `^F` then F natural in one bar → `^F … =F`;
  - a line break after every 4 bars;
  - `melodyLine` drops octave ghosts and lone far notes, keeps a real leap, trims overlaps;
  - `fitGrid` finds 84.66 from 85, and keeps the given BPM when the notes follow none;
  - leftovers shorter than one step are dropped;
  - `shiftBeats` moves every note (for a song whose first downbeat is not at 0 s);
  - `abcKey`/`abcMeter` fall back on garbage; `abcMeter('6/8')` gives 4/4 with `fallback: true`.
  Run: RED.
- [x] Implement. Run the client suite: GREEN.

### Task 2: song details reach the piano roll
**Files:** `app/components/StemSeparationModal.tsx`, `app/components/MidiPianoRoll.tsx`, and the places that open `StemSeparationModal` (+ tests).
**Interfaces:** `StemSeparationModal` and `MidiPianoRoll` take an optional `song?: { title?: string; bpm?: number; keyScale?: string; timeSignature?: string }`.
- [x] Tests first: the modal passes `song` on to the piano roll; without `song` nothing changes. Run: RED.
- [x] Implement: pass the song's `bpm`, `keyScale`, `timeSignature`, `title` from every opener that has a song. Run: GREEN.

### Task 3: score view
**Files:** create `app/components/ScoreView.tsx` (+ test); modify `MidiPianoRoll.tsx` (a "Score" button), `i18n/*.ts`.
**Behaviour:**
- Opens over the roll with the notes as they are **now** (edits included), through `melodyLine`, `fitGrid`, then `notesToAbc`.
- The tempo and offset come from `fitGrid`; when it is not `sure`, the BPM field is used as it is.
- The shift is kept per song: vocals and bass share the same grid, so it is set once.
- Fields: BPM (from `song.bpm`; else 120 with the note "BPM unknown, check it"; editable), grid (eighths / sixteenths), shift in beats (−4…+4, step 0.5). Changing one re-renders.
- A note when the time signature fell back to 4/4 ("6/8 is not written yet: shown in 4/4").
- `import('abcjs')` then `renderAbc(container, abc, { responsive: 'resize' })`. Loading text while it loads; on failure, a message (the roll stays usable).
- Buttons: **Print** (print stylesheet that shows only the score; `oneSvgPerLine` so that no staff is cut by a page, and `overflow: visible`, or abcjs crops the last staff), **Download .abc** (`<title>.abc`, `text/vnd.abc`).
- [x] Tests first (abcjs mocked): the button opens the view; `renderAbc` gets the ABC of the current notes; BPM/grid/shift changes call it again; the unknown-BPM and fallback notes show; the download holds the ABC text; a rejected import shows the message; i18n keys in six languages. Run: RED.
- [x] Implement. Run client suite, `tsc`, eslint: GREEN.

### Task 4: docs
**Files:** `CHANGELOG.md`, `README.md` (the MIDI part), `docs/` user guide if it lists the piano-roll tools.
- [x] Say: best on a separated stem (vocals or bass), one voice in this version, 2/4, 3/4 and 4/4 only, check the shift if the first bar looks off.

## Version 2 (separate spec): lyrics under the notes
ABC places syllables with `w:` lines, one syllable per note. That needs the lyrics split into syllables and matched to notes in time. The karaoke timing the Studio already has gives words with times; a word spread over several notes needs `-` / `_` in the `w:` line. Write the spec once version 1 is used on real songs: it decides whether the matching uses the word times or just the order of syllables.

## Known limits of version 1
- The first beat of the bar is not detected: the "shift" field corrects it by hand. The drums give it (the snare on 2 and 4 confirmed it on the test song); reading it from the audio is for later, once tried on several songs.
- Leaks of other instruments, mostly in an intro, are written like the rest: erase them in the piano roll.
- Swing and triplets are written straight (grid 8 or 16 only).
- Compound meters (6/8, 12/8) are shown in 4/4.
- Polyphonic stems (piano, guitar) lose their chords; a later version can write chords as `[CEG]`.
