# Editable Piano Roll (Sing a melody, phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** make the piano roll an editor: change a note's pitch, time or length, add and delete notes, clean the transcription debris, undo and redo. Playback, "Sing this melody" and Download then use the edited notes.

**Architecture:** two pure modules, then the component.
- `pianoRollModel.ts`: the notes as plain data, the edits and an undo history.
- `pianoRollView.ts`: screen geometry, hit testing and drag resolution.
- `MidiPianoRoll.tsx` keeps one notes history in state, draws only the visible window on its canvas, and turns pointer and keyboard events into model edits.

**Tech Stack:** React 19 + TypeScript, Vitest + happy-dom, Tone.js 15, @tonejs/midi.

**Spec:** `docs/superpowers/specs/2026-12-13-editable-piano-roll-design.md`

## Global Constraints
- **Snapping:** pitch snaps to semitones (integers 0–127). Time and length snap to 0.01 s. The minimum length is 0.05 s.
- **New note:** 0.25 s long, velocity 0.8, placed in the first track that is not drums (track 0 if there is none).
- **Clean:** removes the notes shorter than 0.08 s.
- **Zoom:** 10 to 400 px per second. The default fits 20 s in the view.
- **Drag:**
  - the direction locks after 4 px: vertical means pitch only, horizontal means time only;
  - Shift lifts the lock;
  - a press within 6 px of a note's right edge resizes it.
- **Undo:** every edit is one undo step. A drag is one step, recorded on release, not per mouse move. "Clean" is one step.
- **Background click:** clicking the background moves the playhead, as today.
- **Window size:** the modal is `max-w-6xl`. The roll's height is `max(320px, 60vh)`.
- **Text:** every new string is a key in en, fr, ja, ko, ru and zh. French uses "vous".
- **Commits:** `git -c user.email=291319994+Sion971@users.noreply.github.com -c user.name=Sion971 commit`. CHANGELOG entry under "### Project".

## Review Focus
1. A drag that ends outside the canvas (pointer released elsewhere) still records one undo step and leaves no half-dragged state. Test in Task 3, with pointer capture and the `pointercancel` and `lostpointercapture` events.
2. Dragging a note below MIDI 0 or above 127, or before 0 s, clamps instead of producing an invalid note. Test in Task 2.
3. After Clean removes every note, the roll shows "0 notes" and "Sing this melody" says there is no melody (phase 1's NO_NOTES), without crashing. Test in Task 3.
4. Undo after a new MIDI loads never brings back notes from the previous song. The history is reset on load. Test in Task 3.
5. Delete or Ctrl+Z while typing elsewhere (an input field) does not edit the roll. Keys are handled only while the roll has focus. Test in Task 3.

---

### Task 1: The note model and its history

**Files:**
- Create: `app/components/pianoRollModel.ts`
- Test: `app/components/pianoRollModel.test.ts`

**Interfaces:**
- Produces:
  - `interface RollNote { id: string; track: number; midi: number; time: number; duration: number; velocity: number }`
  - `notesFromMidi(midi: Midi): RollNote[]`: ids are `"n0"`, `"n1"`… in time order.
  - `notesToMidi(notes: RollNote[], template: Midi): Midi`: a new Midi with the template's header and its tracks' instruments and channels. Each note goes into its `track`.
  - `MIN_NOTE_SECONDS = 0.05`, `CLEAN_BELOW_SECONDS = 0.08`, `NEW_NOTE_SECONDS = 0.25`
  - `snapTime(t: number): number`: rounds to 0.01 s and is never negative.
  - `updateNote(notes, id, patch: Partial<Pick<RollNote, 'midi' | 'time' | 'duration'>>): RollNote[]`: clamps midi to 0..127, snaps time, and snaps duration with a floor of MIN_NOTE_SECONDS.
  - `addNote(notes, at: { time: number; midi: number }, track: number): { notes: RollNote[]; id: string }`: the new id is unique.
  - `removeNote(notes, id): RollNote[]`
  - `cleanShortNotes(notes, below = CLEAN_BELOW_SECONDS): RollNote[]`
  - `melodyTrackIndex(midi: Midi): number`: the first track that is not percussion and not channel 9, or 0.
  - `interface History { past: RollNote[][]; present: RollNote[]; future: RollNote[][] }`
  - `historyStart(notes): History`
  - `historyPush(h, next): History`: a push that changes nothing is ignored, and the future is cleared.
  - `historyUndo(h): History`
  - `historyRedo(h): History`

- [ ] **Step 1: Write the failing tests** in `app/components/pianoRollModel.test.ts`. Build a Midi with `new Midi()`: track 0 is drums (`channel = 9`, one note); track 1 is the melody, with notes 60 @ 0 s for 0.5 s, 62 @ 0.5 s for 0.03 s, and 64 @ 1 s for 0.5 s.
  - `reads every note and writes them back to their track`:
    - `notesFromMidi` gives 4 notes, with ids `n0`…`n3` sorted by time;
    - `notesToMidi(notes, midi)` keeps channel 9 on track 0;
    - track 1 of the result holds midi `[60, 62, 64]`.
  - `changes the pitch by semitones and clamps it`: `updateNote(notes, id, { midi: 130 })` sets midi to 127, and `{ midi: -3 }` sets 0.
  - `keeps time and length sensible`:
    - `{ time: -1 }` gives 0;
    - `{ time: 1.234 }` gives 1.23;
    - `{ duration: 0.01 }` gives 0.05.
  - `adds a note and removes one`:
    - `addNote(notes, { time: 2, midi: 67 }, 1)` adds 1 note with duration 0.25, velocity 0.8 and track 1, under an id not used before;
    - `removeNote` then takes it out.
  - `cleans the transcription debris`: `cleanShortNotes(notes)` removes the 0.03 s note and keeps 3.
  - `the melody track is the first that is not drums`: `melodyTrackIndex(midi)` is 1.
  - `undo and redo step through the edits`:
    - starting from `historyStart(a)`, push b then c, undo, and `present` equals b;
    - redo gives c;
    - undo, then push d: the future is empty, and redo keeps d;
    - pushing the same array as `present` adds no step.
- [ ] **Step 2: Run** `cd app && npx vitest run components/pianoRollModel.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `app/components/pianoRollModel.ts`. Edits return new arrays and never mutate.
- [ ] **Step 4: Run** the test, then tsc and eslint on the two files. Expected: PASS and clean.
- [ ] **Step 5: Commit** with the message "Piano roll: note model with edits and undo history".

### Task 2: Screen geometry and drags

**Files:**
- Create: `app/components/pianoRollView.ts`
- Test: `app/components/pianoRollView.test.ts`

**Interfaces:**
- Consumes (Task 1): `RollNote`, `updateNote`.
- Produces:
  - `interface RollView { startTime: number; pxPerSec: number; minPitch: number; maxPitch: number; width: number; height: number }`. The height covers maxPitch − minPitch + 1 rows.
  - `MIN_PX_PER_SEC = 10`, `MAX_PX_PER_SEC = 400`, `DEFAULT_VIEW_SECONDS = 20`
  - `rowHeight(v: RollView): number`
  - `timeToX(v, t): number` and `xToTime(v, x): number`
  - `pitchToY(v, midi): number`: the top of the row. `yToPitch(v, y): number`: rounded and clamped to minPitch..maxPitch.
  - `zoomAround(v, factor: number, anchorX: number): RollView`: clamps pxPerSec, keeps the time under anchorX in place, and keeps startTime ≥ 0.
  - `visibleNotes(notes, v): RollNote[]`
  - `type Hit = { id: string; part: 'body' | 'edge' } | null`
  - `hitTest(notes, v, x, y): Hit`: `'edge'` within 6 px of the right end; the topmost (last) note wins.
  - `type DragMode = 'pitch' | 'time' | 'free' | 'resize'`
  - `dragMode(part: 'body' | 'edge', dx: number, dy: number, shift: boolean): DragMode | null`: null until the move passes 4 px; 'resize' for an edge; 'free' with Shift; otherwise the main axis.
  - `dragResult(notes, id, mode, origin: RollNote, dx: number, dy: number, v): RollNote[]`: applies the move through `updateNote`:
    - 'pitch' changes midi by −round(dy / rowHeight);
    - 'time' changes time by dx / pxPerSec;
    - 'free' does both;
    - 'resize' changes the duration by dx / pxPerSec.

- [ ] **Step 1: Write the failing tests** in `app/components/pianoRollView.test.ts`. Use `v = { startTime: 10, pxPerSec: 50, minPitch: 48, maxPitch: 72, width: 1000, height: 500 }`, which gives 25 rows of 20 px.
  - `maps time and pitch both ways`:
    - `timeToX(v, 12)` is 100 and `xToTime(v, 100)` is 12;
    - `pitchToY(v, 72)` is 0 and `pitchToY(v, 48)` is 480;
    - `yToPitch(v, 485)` is 48;
    - `yToPitch(v, -50)` is 72 (clamped).
  - `zooms around the pointer and stays in range`:
    - `zoomAround(v, 2, 100)` has pxPerSec 100 and `xToTime(result, 100) ≈ 12`;
    - `zoomAround(v, 100, 0)` has pxPerSec 400;
    - zooming out at x 0 from startTime 0 keeps startTime 0.
  - `finds the note or its right edge under the pointer`: a note of midi 60 at 12 s lasting 1 s spans x 100..150 and has its row top at `pitchToY(v, 60)`.
    - (120, rowTop + 5) gives body;
    - (147, rowTop + 5) gives edge;
    - (300, 5) gives null.
  - `locks the drag direction after 4 px`:
    - `dragMode('body', 2, 1, false)` is null;
    - `('body', 1, 10, false)` is 'pitch';
    - `('body', 10, 1, false)` is 'time';
    - `('body', 5, 5, true)` is 'free';
    - `('edge', 10, 0, false)` is 'resize'.
  - `a vertical drag changes only the pitch`: 'pitch' with dx 30 and dy −40 gives midi 62 and leaves the time at 12.
  - `drags clamp at the edges of the music`:
    - 'pitch' with dy +10000 gives midi 0;
    - 'time' with dx −100000 gives time 0;
    - 'resize' with dx −1000 gives duration 0.05.
- [ ] **Step 2: Run** `cd app && npx vitest run components/pianoRollView.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `app/components/pianoRollView.ts`.
- [ ] **Step 4: Run** the test, then tsc and eslint. Expected: PASS and clean.
- [ ] **Step 5: Commit** with the message "Piano roll: view geometry, hit testing and drags".

### Task 3: The editor in the piano roll window

**Files:**
- Modify:
  - `app/components/MidiPianoRoll.tsx`;
  - the 6 files `app/i18n/{en,fr,ja,ko,ru,zh}.ts`;
  - `CHANGELOG.md`.
- Test: `app/components/MidiPianoRoll.edit.test.tsx`

**Interfaces:**
- Consumes (Task 1): `notesFromMidi`, `notesToMidi`, `addNote`, `removeNote`, `cleanShortNotes`, `melodyTrackIndex`, and the history functions.
- Consumes (Task 2): everything in `pianoRollView.ts`.
- Consumes (phase 1): `melodyFile(midi, name, suffix)`.
- New keys:

  | Key | en | fr |
  |---|---|---|
  | `pianoRollNotes` | "{count} notes" | "{count} notes" |
  | `pianoRollClean` | "Clean" | "Nettoyer" |
  | `pianoRollCleanHint` | "Remove the notes shorter than 80 ms" | "Supprimer les notes de moins de 80 ms" |
  | `pianoRollUndo` | "Undo" | "Annuler" |
  | `pianoRollRedo` | "Redo" | "Rétablir" |
  | `pianoRollZoomIn` | "Zoom in" | "Zoomer" |
  | `pianoRollZoomOut` | "Zoom out" | "Dézoomer" |
  | `pianoRollEditHint` | "Drag a note up or down to change its pitch · double-click to add · Delete to remove · Ctrl+Z to undo" | "Glissez une note vers le haut ou le bas pour changer sa hauteur · double-clic pour ajouter · Suppr pour effacer · Ctrl+Z pour annuler" |

  ja, ko, ru and zh get faithful translations.

**Behaviour:**
- **State.** On parse, `history = historyStart(notesFromMidi(parsed))`, so a new song resets the history. The view gets `pxPerSec = width / DEFAULT_VIEW_SECONDS` and the existing pitch range.
- **Drawing.** Only `visibleNotes`, plus a 48 px keyboard column on the left with octave labels (C4…), the playhead, and the selected note outlined.
- **Pointer (pointer events with `setPointerCapture`).**
  - **Press on a note:** select it, play it (a short `triggerAttackRelease`), and remember the origin note.
  - **Move:** `dragMode` decides the mode once, then the preview notes are `dragResult(present, …)`.
  - **Release:** `historyPush(dragResult(…))`. `pointercancel` and `lostpointercapture` do the same.
  - **Press on the background:** seek, as today.
  - **Double-click on the background:** `addNote` at `xToTime` / `yToPitch` in `melodyTrackIndex(midi)`, then select it.
  - **Wheel:** Ctrl+wheel zooms around the pointer; a plain wheel scrolls in time.
- **Keys** (the canvas wrapper has `tabIndex=0` and handles `onKeyDown`, so typing elsewhere is unaffected):
  - Delete or Backspace removes the selected note;
  - Ctrl+Z / Cmd+Z undoes;
  - Ctrl+Y / Ctrl+Shift+Z redoes.
- **Toolbar:** zoom − / +, Undo, Redo, Clean (with its hint as title), the text `pianoRollNotes`, and the hint line under the roll.
- **Using the edits:**
  - playback plays `history.present`;
  - "Sing this melody" calls `melodyFile(notesToMidi(present, midi), …)`;
  - Download saves `new Blob([notesToMidi(present, midi).toArray()], { type: 'audio/midi' })`.
- **Layout:** the modal is `max-w-6xl`, and the roll's height is `max(320px, 60vh)`.

- [ ] **Step 1: Write the failing tests** in `app/components/MidiPianoRoll.edit.test.tsx`.
  - Reuse `MidiPianoRoll.sing.test.tsx`'s mocks, but with a real `@tonejs/midi` (do not mock it). The fetched MIDI is built with `new Midi()`: one track with notes 60 @ 0 s for 0.5 s, 62 @ 1 s for 0.03 s, and 64 @ 2 s for 0.5 s.
  - Stub `HTMLElement.prototype.getBoundingClientRect` on the roll wrapper to `{ left: 0, top: 0, width: 1000, height: 400 }`.
  - Tests:
    - `Clean removes the debris and Undo brings it back`: the text shows "3 notes"; click `en.pianoRollClean` and it shows "2 notes"; press Ctrl+Z on the wrapper and it shows "3 notes" again.
    - `a vertical drag changes the pitch, and Sing uses the edited notes`:
      - press with pointerdown on the first note's centre (compute it with `pianoRollView`'s functions and the same view the component builds: export `initialView(width, height, pitchRange)` from `pianoRollView.ts` for this);
      - move 3 rows up, then pointerup;
      - click `en.singThisMelody`;
      - the Midi passed to the mocked `melodyFile` has 63 as its first note.
    - `Delete removes the selected note, but not while typing elsewhere`:
      - select a note (pointerdown and pointerup without moving), then Delete on the wrapper, and it shows "2 notes";
      - a Delete keydown dispatched on an `<input>` outside the roll changes nothing.
    - `a drag cut short still counts as one edit`: pointerdown on a note, a vertical move, then `pointercancel` instead of pointerup; one Ctrl+Z restores the original pitch.
    - `with every note gone, Sing says there is no melody`: delete all 3 notes; clicking Sing with the real `melodyFile` (not mocked in this file) shows `en.melodyNoNotes`.
- [ ] **Step 2: Run** `cd app && npx vitest run components/MidiPianoRoll.edit.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the behaviour above and add `initialView` to Task 2's file (with its own unit test in `pianoRollView.test.ts`: `initialView(1000, 400, [48, 72])` has pxPerSec 50 and startTime 0).
- [ ] **Step 4: Run** the full client suite (`npx vitest run`), tsc and eslint. Expected: all green, and the phase 1 tests (`MidiPianoRoll.sing.test.tsx`, `MidiPianoRoll.test.tsx`) still pass.
- [ ] **Step 5: Add a CHANGELOG entry** under "### Project": "Editable piano roll".
- [ ] **Step 6: Commit** with the message "Piano roll: edit the notes (pitch, time, length, add, delete, clean, undo)".
- [ ] **Step 7: Check by ear (user).**
  1. Separate a song's vocals and open its piano roll.
  2. Zoom in and drag two or three notes up or down. Clean if needed.
  3. Listen with Play, then press "Sing this melody".
  4. The changed notes should be heard in the cover.
