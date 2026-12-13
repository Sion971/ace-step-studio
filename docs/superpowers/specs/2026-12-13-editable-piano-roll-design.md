# Editable piano roll (Sing a melody, phase 2) - design

## Intent
The user wants to change a melody's notes inside the Studio, then press "Sing this melody", without going through MuseScore.

In MuseScore the only edit he made was **changing the pitch of some notes**, so pitch editing must be the smoothest gesture. He approved the rest of the set on 13 Dec 2026.

## What exists
- **Display only.** `MidiPianoRoll.tsx` shows the MIDI made by basic-pitch from a separated stem.
  - The whole song is stretched across a 220 px high canvas, which is about 4 px per second for a 3-minute song.
  - All tracks are drawn together.
- **Playback** uses a Tone.js PolySynth.
- **"Sing this melody"** (phase 1) renders the MIDI and opens Create in Melody mode.
- **Download** saves the converted `.mid`.

## Goals
- **The roll opens large** (nearly full screen) with:
  - a horizontal zoom (Ctrl+wheel, and + / − buttons);
  - horizontal scrolling (wheel and a scrollbar);
  - a piano keyboard on the left that names the pitches.
- **Selecting a note:** clicking it selects it and plays it.
  - Dragging it up or down changes its pitch, one semitone per row; this is the main gesture.
  - Dragging it sideways moves it in time.
  - Dragging its right edge changes its length.
- **Adding and removing:** a double-click on an empty place adds a note there. The Delete key removes the selected note.
- **Undo:** Ctrl+Z / Ctrl+Y undo and redo. Every edit counts.
- **"Clean":** one button removes every note shorter than 80 ms, the debris of the automatic transcription. It can be undone.
- **Edits are used everywhere:** playback, "Sing this melody" and "Download MIDI" all use the edited notes.

## Non-goals (this phase)
- A bar and beat grid aligned to the tempo.
- Editing tracks separately.
- Selecting several notes at once.
- Velocity editing.
- Saving the edits to the server. They live while the window is open, and are kept by downloading the MIDI or by "Sing this melody".

## Anti-goals
- A drag must never change pitch and time at the same moment by accident. Moving mostly vertically changes only the pitch.
- Clicking the background must still move the playhead, as it does today.
- An edit must never be lost without undo.

## Constraints
- Phase 1's `melodyFile` takes a `Midi`, and its tests stay green.
- basic-pitch can give a few thousand notes, so the drawing stays on the canvas and repaints only the visible window.

## Approaches considered
1. **Own canvas editor over a small pure note model (picked).**
   - It builds on the current canvas and adds no dependency.
   - The note model and the screen geometry are plain functions, unit-testable.
2. **A piano-roll library** (e.g. the webaudio-pianoroll web component).
   - It would save the drawing code.
   - But it is barely maintained, styled apart from the Studio, and its MIDI model is not @tonejs/midi.
3. **One DOM/SVG element per note.**
   - Hit-testing would be simpler.
   - But it is too slow with thousands of transcribed notes.

## Builder's calls
- **A drag decides its direction** after 4 px of movement: vertical means pitch only, horizontal means time only. Shift lifts the restriction.
- **Snapping:**
  - Pitch snaps to semitones.
  - Time and length snap to 10 ms; with no tempo grid, finer snapping is not useful.
  - The minimum note length is 50 ms.
- **A new note** lasts 250 ms at velocity 0.8, and goes into the first track that is not drums.
- **Zoom** ranges from 10 to 400 px per second. The default fits about 20 s in the view.
- **Window size:** the window is `max-w-6xl`. The roll's height is 60 % of the screen height, at least 320 px.

## Left to the builder
Colours, cursor shapes, the exact look of the keyboard, and the scrollbar.
