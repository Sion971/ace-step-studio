# Sing a melody (phase 1) - design

## Intent
The user wants to change a song's melody and have ACE-Step sing the new melody with his own lyrics and style, the way ACE Music Flash follows an edited score. ACE-Step has no score input, but his test on 12 Dec 2026 showed a workaround that works:
1. Edit the melody as MIDI (in MuseScore).
2. Render it to audio.
3. Use that audio as a Cover source at low settings.

He recognised his edited melody, and the lyrics were sung in full, with either:
- XL Merge SFT+Turbo at cover strength 5 %, fidelity 0;
- XL Turbo BF16 at cover strength 15 %, fidelity 0.

Higher settings dropped lyrics: no lyrics at all at strength 15–30 % with fidelity 12, and a missing final chorus at 10 %.

Today this takes five steps outside the Studio. Phase 1 turns it into one gesture inside the Studio.

## Goals
- From the piano roll (opened on a separated stem), a **"Sing this melody"** button renders the notes to audio. The audio becomes the Cover source in Create, with the user's caption and lyrics untouched.
- A **.mid file** (e.g. edited in MuseScore) can be imported the same way.
- The cover starts at settings that keep the lyrics: fidelity 0, and a cover strength of 5 % for XL Merge models or 15 % for the others. The user can still move both sliders.

## Non-goals
- Editing notes inside the Studio. That is phase 2.
- A sung or hummed guide (vocal synthesis).
- Lyrics aligned note by note.

## Anti-goals
- The guide must not overwrite the user's lyrics, language, caption or style. His test showed the import analysis inventing lyrics ("Pomp and Circumstance…") and setting the language to English for an instrumental guide.

## Constraints
- Imports are limited to 50 MB (server, reference-tracks route).
- Imports must be audio; the server accepts WAV.
- Tone.js 15 and @tonejs/midi are already dependencies.

## Approaches considered
1. **Render in the browser, then upload as an import (picked).** Tone.js offline rendering, encoded to WAV and sent through the existing upload, then set as the Cover source. It uses only parts that already exist. The guide becomes a normal import that can be replayed and reused.
2. **Render on the server** (fluidsynth or similar). Better instrument sounds, but a new system dependency on Linux and Windows. Rejected for phase 1.
3. **Ask the user to export audio from MuseScore** (today's way). No work, but it is the five-step loop the user wants gone.

## Decided with the user
- Phase 1 = "Sing this melody" from the piano roll plus .mid import, with low cover defaults that depend on the model. Phase 2 = an editable piano roll.

## Builder's calls (proposed, open to correction)
- **New audio mode "Melody"** in the AUDIO menu, next to Cover / Reverse / Speed. It takes a .mid, or audio already rendered from one, as the source. Its defaults: noise 0, and strength 0.05 if the loaded DiT model name contains `merge`, else 0.15.
- **Rendering:** every non-percussion track (skip MIDI channel 10), with a soft piano-like PolySynth. Output is mono, 44.1 kHz, 16-bit WAV, about 5 MB per minute, so 8 minutes stay under 50 MB. The import is titled "<name> (melody)".
- **No analysis window** is offered for a melody import, whatever the "analyse automatically" setting. The engine still reads the guide's tempo and key on its own.

## Left to the builder
- The exact synth envelope.
- Progress and error messages.
- Where the .mid import button sits in the menu.
