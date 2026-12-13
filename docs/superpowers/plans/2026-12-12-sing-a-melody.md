# Sing a Melody (phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** turn MIDI notes into a Cover source at settings that keep the lyrics. The notes come either from the piano roll ("Sing this melody") or from an imported .mid.

**Architecture:**
- The browser renders the notes with Tone.js offline, encodes a mono WAV and uploads it through the existing imports route (`POST /api/reference-tracks`).
- A new audio mode, `melody`, carries the low defaults.
- The piano roll reaches the Create panel through a window event, the same way `openInStudio` reaches the editor.

**Tech Stack:** React 19 + TypeScript, Vitest + happy-dom, Tone.js 15, @tonejs/midi.

**Spec:** `docs/superpowers/specs/2026-12-12-sing-a-melody-design.md`

## Global Constraints
- **Defaults:**
  - fidelity (coverNoiseStrength) is 0;
  - cover strength (audioCoverStrength) is 0.05 when the DiT model name contains `merge`, otherwise 0.15;
  - the user can move both sliders afterwards.
- **WAV format:** mono, 44,100 Hz, 16-bit PCM. Imports are limited to 50 MB, so a melody longer than 540 s is refused before rendering.
- **The user's fields stay as they are:** a melody import never changes the title, lyrics, style or caption, or the vocal language, BPM, key or time signature. No analysis window, and no Whisper transcription.
- **Import title:** `<name> (<melodySuffix>)`, with melodySuffix = en "melody" / fr "mélodie".
- **Text:** every new string is a translation key, present in en, fr, ja, ko, ru and zh (`i18n/missingKeys.test.ts` enforces this). French uses "vous".
- **Commits:** `git -c user.email=291319994+Sion971@users.noreply.github.com -c user.name=Sion971 commit`, with no Co-Authored-By line. CHANGELOG entry under "### Project", newest first.

## Review Focus
1. A .mid with only drums, or no notes at all, shows "no melody notes" and uploads nothing. Test in Task 1.
2. A melody longer than 540 s is refused with a message before any rendering. Test in Task 1.
3. A file that is not valid MIDI shows the render error in the audio field instead of crashing the panel. Test in Task 1 (`melodyFile` rejects).
4. Loading a melody keeps the title, lyrics, style and language the user had typed. Test in Task 3.
5. A dense chord MIDI does not clip: the rendered audio is normalized to a peak of 0.89 (−1 dBFS). Test in Task 1.

---

### Task 1: Melody rendering core

**Files:**
- Create: `app/services/melodyRender.ts`
- Test: `app/services/melodyRender.test.ts`

**Interfaces:**
- Produces:
  - `interface MelodyNote { midi: number; time: number; duration: number; velocity: number }`
  - `melodyNotes(midi: Midi): MelodyNote[]`: every note of every track except percussion (`track.instrument.percussion` or `track.channel === 9`), sorted by time.
  - `normalizePeak(samples: Float32Array, peak: number): Float32Array`: scales down only when the max |sample| is above `peak`. It returns a new array and never scales up.
  - `encodeWavMono16(samples: Float32Array, sampleRate: number): Blob`: RIFF/WAVE, PCM 1 channel, 16-bit, samples clamped to [−1, 1]. Blob type `audio/wav`.
  - `isMidiFile(file: File): boolean`: true for a `.mid` / `.midi` name (any case) or a type of `audio/midi` / `audio/x-midi`.
  - `MELODY_SAMPLE_RATE = 44100`, `MELODY_MAX_SECONDS = 540`
  - `class MelodyError extends Error { code: 'NO_NOTES' | 'TOO_LONG' | 'BAD_MIDI' }`
  - `renderMelody(notes: MelodyNote[], seconds: number): Promise<Float32Array>`: `Tone.Offline`, one channel at MELODY_SAMPLE_RATE, a `Tone.PolySynth(Tone.Synth)` with a soft piano-like envelope (triangle wave, attack 0.005, decay 0.3, sustain 0.4, release 0.8), then `normalizePeak(…, 0.89)`. Not unit-tested (no audio graph in happy-dom); checked by ear in Task 4.
  - `melodyFile(source: Midi | ArrayBuffer, name: string, suffix: string, render?: typeof renderMelody): Promise<File>`:
    - parses an ArrayBuffer with `new Midi(buffer)`; a parse failure throws `MelodyError('BAD_MIDI')`;
    - throws `NO_NOTES` when `melodyNotes` is empty;
    - throws `TOO_LONG` when the last note ends after MELODY_MAX_SECONDS;
    - otherwise renders up to the last note's end + 1 s, and returns `new File([wav], '<name> (<suffix>).wav', { type: 'audio/wav' })`.

- [ ] **Step 1: Write the failing tests** in `app/services/melodyRender.test.ts`. Build the MIDI with `new Midi()` / `addTrack()` / `addNote()`, and pass a fake `render` returning `new Float32Array(10)`.
  - `melodyNotes keeps the melody and skips drums`: track A has 2 notes (60 at 0 s, 64 at 0.5 s); track B has `channel = 9` and 1 note. Expect 2 notes, sorted, midi `[60, 64]`.
  - `normalizePeak lowers a loud render to the peak and leaves a quiet one`: `[0, 1.6, -0.8]` becomes max |x| = 0.89 (toBeCloseTo, 5 digits), and `[0.1, -0.2]` stays unchanged.
  - `encodeWavMono16 writes a 44.1 kHz mono 16-bit file`: read the Blob's ArrayBuffer with a DataView:
    - `'RIFF'` at 0 and `'WAVE'` at 8;
    - channels at offset 22 = 1;
    - sample rate at 24 = 44100;
    - bits at 34 = 16;
    - data size at 40 = 2 × n;
    - a sample of 2.0 is clamped to 32767.
  - `isMidiFile`: true for `a.MID`, `b.midi`, and a `x` with type `audio/midi`; false for `c.wav`.
  - `melodyFile names the file and refuses what it cannot sing`:
    - a 1-note MIDI with name "Chant" and suffix "mélodie" gives `file.name === 'Chant (mélodie).wav'` and `file.type === 'audio/wav'`;
    - a drums-only MIDI rejects with `code: 'NO_NOTES'`;
    - a note at 600 s rejects with `code: 'TOO_LONG'`, and the fake render is never called;
    - `new ArrayBuffer(4)` rejects with `code: 'BAD_MIDI'`.
- [ ] **Step 2: Run** `cd app && npx vitest run services/melodyRender.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `app/services/melodyRender.ts` with the interfaces above.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then run `npx tsc --noEmit -p .` and `npx eslint services/melodyRender.ts services/melodyRender.test.ts`, both clean.
- [ ] **Step 5: Commit** `app/services/melodyRender.ts app/services/melodyRender.test.ts` with the message "Melody rendering: MIDI notes to a mono WAV for a cover".

### Task 2: The Melody audio mode and its texts

**Files:**
- Modify:
  - `app/components/audioModes.ts`: add the `melody` mode and move the per-mode defaults here;
  - `app/components/useAudioSource.ts`: use `audioModeDefaults` in place of its local `AUDIO_MODE_DEFAULTS`;
  - the 6 files `app/i18n/{en,fr,ja,ko,ru,zh}.ts`.
- Test: `app/components/audioModes.test.ts`

**Interfaces:**
- Produces:
  - `AudioModeId` gains `'melody'`;
  - `AUDIO_MODES` gets the entry `{ id: 'melody', group: 'remix', field: 'source', taskType: 'cover', labelKey: 'audioModeMelody', shortKey: 'audioModeMelody', descKey: 'audioModeMelodyDesc', icon: Music, available: true }`, placed after `inspiration`;
  - `audioModeDefaults(mode: AudioModeId, ditModel: string): { strength: number; noise: number } | null`:
    - the old table's values for cover, reverse, speed and crop (0.15 / 0.12) and for inspiration (0.40 / 0);
    - melody gives 0.05 / 0 when `ditModel` contains `merge` (case-insensitive), otherwise 0.15 / 0;
    - null for every other mode;
  - `keepsCreateFields(mode: AudioModeId): boolean`: true only for `melody`.
  - New translation keys:

    | Key | en | fr |
    |---|---|---|
    | `audioModeMelody` | "Melody" | "Mélodie" |
    | `audioModeMelodyDesc` | "Sings a MIDI melody (.mid file or piano roll) with your lyrics and style" | "Fait chanter une mélodie MIDI (fichier .mid ou piano roll) avec vos paroles et votre style" |
    | `melodySuffix` | "melody" | "mélodie" |
    | `singThisMelody` | "Sing this melody" | "Chanter cette mélodie" |
    | `melodyRendering` | "Preparing the melody…" | "Préparation de la mélodie…" |
    | `melodyNoNotes` | "This MIDI file has no melody notes." | "Ce fichier MIDI ne contient aucune note de mélodie." |
    | `melodyTooLong` | "This melody is longer than 9 minutes." | "Cette mélodie dure plus de 9 minutes." |
    | `melodyBadMidi` | "This file could not be read as MIDI." | "Ce fichier n'a pas pu être lu comme un fichier MIDI." |

    ja, ko, ru and zh get faithful translations.

- [ ] **Step 1: Write the failing tests** in `app/components/audioModes.test.ts`:
  - `melody is a cover of a source`: `AUDIO_MODE_MAP.melody` has `taskType 'cover'`, `field 'source'` and `available true`.
  - `melody defaults keep the lyrics`:
    - `audioModeDefaults('melody', 'acestep-v15-xl-merge-sft-turbo')` gives `{ strength: 0.05, noise: 0 }`;
    - `('melody', 'acestep-v15-xl-turbo-bf16')` gives `{ strength: 0.15, noise: 0 }`;
    - `('cover', 'x')` gives `{ strength: 0.15, noise: 0.12 }`;
    - `('repaint', 'x')` gives `null`.
  - `only melody keeps the fields typed`: `keepsCreateFields('melody')` is true, and `keepsCreateFields('cover')` is false.
- [ ] **Step 2: Run** `cd app && npx vitest run components/audioModes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the entry, the two functions and the keys. Replace `AUDIO_MODE_DEFAULTS[id]` in `changeAudioMode` with `audioModeDefaults(id, ditModel)`. `ditModel` is the new hook option from Task 3; until then pass `''`.
- [ ] **Step 4: Run** `npx vitest run components/audioModes.test.ts i18n`. Expected: PASS, including missingKeys, frenchVous and frenchAccents. Then run tsc and eslint, both clean.
- [ ] **Step 5: Commit** "Audio mode Melody: low cover defaults that keep the lyrics".

### Task 3: Loading a melody in the Create panel

**Files:**
- Modify:
  - `app/components/useAudioSource.ts`;
  - `app/components/CreatePanel.tsx`: pass `ditModel: selectedModel`, and set the file input `accept` to `"audio/*,.mid,.midi"` on both inputs.
- Test: `app/components/useAudioSource.melody.test.tsx`

**Interfaces:**
- Consumes (Task 1): `isMidiFile`, `melodyFile`, `MelodyError`.
- Consumes (Task 2): `audioModeDefaults`, `keepsCreateFields`.
- Produces:
  - a new `UseAudioSourceOptions` field, `ditModel: string`;
  - a new returned state, `melodyError: string | null`: the translated message, cleared on the next load.

**Behaviour:**
- **In `uploadReferenceTrack(file, target)`:** when `isMidiFile(file)`, first set the mode to `melody`. Then replace `file` with `await melodyFile(await file.arrayBuffer(), nameWithoutExtension, melodySuffix)`. A `MelodyError` sets `melodyError` to its translated key and stops; nothing is uploaded.
- **After a successful upload**, when the effective mode is `melody`:
  - apply `audioModeDefaults('melody', ditModel)`;
  - do not call `offerAnalysis` or `transcribeReferenceTrack`;
  - close the audio window.
- **In `applyAudioTargetUrl(…, mode === 'melody')`:**
  - apply the melody defaults;
  - skip `applyCoverMeta` (`keepsCreateFields`), so the user's title, lyrics, style, language, BPM, key and time signature stay;
  - set taskType `cover`.
- `melodySuffix` arrives as a hook option, like `reversedSuffix` (`t('melodySuffix')`).

- [ ] **Step 1: Write the failing tests.** Render `useAudioSource` through a tiny test component, with the minimal options the hook needs. Copy them from an existing hook test if one exists, otherwise build them with `vi.fn()` setters. Stub `fetch` for `POST /api/reference-tracks` to return `{ track: { id: 't1', audio_url: '/audio/m.wav', filename: 'Chant (mélodie).wav' } }`, and mock `../services/melodyRender`'s `melodyFile` to resolve a small WAV `File`.
  - `a .mid becomes a melody cover with low settings`: call `uploadReferenceTrack(new File([…], 'chant.mid'), 'source')` with `ditModel 'acestep-v15-xl-merge-sft-turbo'`. Expect:
    - `setAudioCoverStrength` last called with 0.05 and `setCoverNoiseStrength` with 0;
    - the FormData sent holds a file whose name ends with `.wav`;
    - `offerAnalysis` not called.
  - `a melody keeps the lyrics and title typed`: with title 'Mon titre' and lyrics 'la la', call `applyAudioTargetUrl('source', '/audio/m.wav', 'Chant (mélodie)', 'melody')`. Expect the title and lyrics setters not called, and taskType 'cover'.
  - `a MIDI without notes uploads nothing`: `melodyFile` rejects with `new MelodyError('NO_NOTES')`. Expect fetch not called, and `melodyError` equal to `en.melodyNoNotes`.
- [ ] **Step 2: Run** `cd app && npx vitest run components/useAudioSource.melody.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the behaviour above. Show `melodyError` under the audio field, where `uploadError` is shown today, and `t('melodyRendering')` while the WAV is being made (reuse the upload spinner).
- [ ] **Step 4: Run** the test, then the full suite `npx vitest run`, tsc and eslint. Expected: all green.
- [ ] **Step 5: Commit** "Create: a .mid in the audio field is sung as a melody cover".

### Task 4: "Sing this melody" from the piano roll

**Files:**
- Create: `app/components/singMelody.ts`
- Modify:
  - `app/components/MidiPianoRoll.tsx`: add the button;
  - `app/App.tsx`: add the listener.
- Test: `app/components/singMelody.test.ts`, `app/components/MidiPianoRoll.sing.test.tsx`

**Interfaces:**
- Consumes (Task 1): `melodyFile`, `MelodyError`.
- Produces:
  - `SING_MELODY_EVENT = 'ace-sing-melody'`;
  - `interface MelodyTrack { id: string; audio_url: string; filename: string }`;
  - `sendMelodyToCreate(track: MelodyTrack): void`: dispatches the event with `{ detail: track }`;
  - `melodySelection(track: MelodyTrack): { target: 'source'; url: string; title: string; mode: 'melody' }`: the title is the filename without its extension;
  - `uploadMelody(file: File, token: string): Promise<MelodyTrack>`: `POST /api/reference-tracks` as FormData `audio`, throwing the server's `error` on failure.
- **App:** a `useEffect` listener on `SING_MELODY_EVENT` that:
  - calls `loadReferenceTracks()` and `handleImportCreated(track.id)`;
  - calls `setPendingAudioSelection(melodySelection(track))`;
  - calls `setCurrentView('create')` and `setMobileShowList(false)`.
- **Piano roll:** a "Sing this melody" button beside Download, enabled once the MIDI is parsed. It runs `melodyFile(midi, stemName, t('melodySuffix'))`, then `uploadMelody`, then `sendMelodyToCreate`, then `onClose()`. While working it shows `t('melodyRendering')`. A MelodyError or an upload error shows its message in the window, and the window stays open.

- [ ] **Step 1: Write the failing tests.**
  - In `singMelody.test.ts`:
    - `melodySelection loads the import as a melody source`: `{ id: 't1', audio_url: '/audio/m.wav', filename: 'Voix (mélodie).wav' }` gives `{ target: 'source', url: '/audio/m.wav', title: 'Voix (mélodie)', mode: 'melody' }`.
    - `sendMelodyToCreate reaches a listener`: a window listener receives `detail.id === 't1'`.
  - In `MidiPianoRoll.sing.test.tsx`:
    - mock the audio→MIDI conversion fetch so the roll parses a 1-note MIDI (built with `new Midi().toArray()`);
    - mock `melodyFile` and `uploadMelody`;
    - click `en.singThisMelody`;
    - expect `uploadMelody` called with the File, a window `SING_MELODY_EVENT` received, and `onClose` called;
    - with `melodyFile` rejecting `MelodyError('NO_NOTES')`, expect the text `en.melodyNoNotes`, `onClose` not called, and `uploadMelody` not called.
- [ ] **Step 2: Run** `cd app && npx vitest run components/singMelody.test.ts components/MidiPianoRoll.sing.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** `singMelody.ts`, the button and the App listener.
- [ ] **Step 4: Run** the full suite, tsc and eslint. Expected: all green.
- [ ] **Step 5: Add a CHANGELOG entry** under "### Project": "Sing a melody", covering the piano roll button, the .mid import and the low defaults per model.
- [ ] **Step 6: Commit** "Piano roll: Sing this melody sends the notes to a melody cover".
- [ ] **Step 7: Check by ear (user).**
  1. Separate a song's vocals, open the piano roll, then press "Sing this melody".
  2. Create opens in Melody mode at 5 % / 0 (Merge) or 15 % / 0 (Turbo), with the lyrics untouched.
  3. Generate, and confirm the melody is recognizable and the lyrics are all sung.
  4. Repeat with a .mid edited in MuseScore, dropped in the audio field.
