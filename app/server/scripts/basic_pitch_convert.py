#!/usr/bin/env python3
"""
basic_pitch_convert.py — conversion audio -> MIDI via basic-pitch (Spotify).

Concu pour etre appele UNE FOIS par le serveur Node (spawn ponctuel, pas de
processus persistant), depuis l environnement du moteur (.venv/,
Python 3.12, basic-pitch sans TensorFlow : le modele passe par ONNX Runtime),
jamais depuis le venv ACE-Step.

Usage :
    python3 basic_pitch_convert.py <audio_en_entree> <midi_en_sortie> [--voice]

--voice : la piste de voix d'une separation. La separation y laisse un peu des instruments,
tres faible (mesure sur une chanson : 37 dB sous le chant, et rien entre 20 et 30), mais
basic-pitch l'entend quand meme : ces notes-la sont retirees.

Sortie sur stdout : une seule ligne JSON, pour que le serveur Node puisse
l'analyser sans avoir a parser une sortie texte libre. Toute progression /
info de diagnostic part sur stderr, jamais sur stdout — separation stricte
pour eviter de polluer le JSON attendu par l'appelant.
"""

import sys
import json
import logging
import time
import warnings


def emit_result(success: bool, **fields) -> None:
    """Une seule ligne JSON sur stdout — c'est le seul contrat avec l'appelant."""
    payload = {"success": success, **fields}
    print(json.dumps(payload), flush=True)


FAINT_DB = 30  # sous le chant


def note_levels(path, spans):
    """Le niveau (dB) de chaque passage (debut, fin) d'un WAV 16 bits, tel que Demucs l'ecrit ; None s'il est illisible."""
    import wave
    import numpy as np
    try:
        with wave.open(path, "rb") as wav:
            if wav.getsampwidth() != 2:
                return None
            rate = wav.getframerate()
            sound = np.frombuffer(wav.readframes(wav.getnframes()), "<i2").reshape(-1, wav.getnchannels()).astype("float32")
    except (OSError, EOFError, ValueError, wave.Error):
        return None
    parts = [sound[int(start * rate):int(end * rate)] for start, end in spans]
    return [float(10 * np.log10(np.mean(part ** 2) + 1e-9)) if part.size else -90.0 for part in parts]


def drop_faint_notes(midi, path) -> int:
    """Retire du MIDI les notes bien plus faibles que le chant ; rend leur nombre."""
    notes = [n for part in midi.instruments for n in part.notes]
    levels = note_levels(path, [(n.start, n.end) for n in notes])
    if not levels:
        return 0
    singing = sorted(levels)[len(levels) * 3 // 4]
    faint = {id(n) for n, level in zip(notes, levels) if level < singing - FAINT_DB}
    for part in midi.instruments:
        part.notes = [n for n in part.notes if id(n) not in faint]
    return len(faint)


def main() -> int:
    is_voice = sys.argv[3:] == ["--voice"]
    if len(sys.argv) != 3 and not is_voice:
        emit_result(False, error="Usage: basic_pitch_convert.py <input_audio> <output_midi> [--voice]")
        return 1

    input_path, output_path = sys.argv[1], sys.argv[2]
    start = time.time()

    # basic-pitch signale a chaque import les moteurs absents (CoreML, TFLite, TensorFlow) : ils le
    # sont expres, il tourne avec ONNX Runtime. resampy previent que pkg_resources est deprecie.
    # Rien d'utile : le serveur recopiait ces lignes dans son journal a chaque conversion.
    logging.getLogger().setLevel(logging.ERROR)
    warnings.filterwarnings("ignore", message="pkg_resources is deprecated")

    try:
        # Import differe : meme un import qui echoue (venv mal installe,
        # basic-pitch absent) doit produire le JSON d'erreur attendu par
        # l'appelant, pas une trace Python brute sur stderr uniquement.
        from basic_pitch.inference import predict
        from basic_pitch import ICASSP_2022_MODEL_PATH
    except Exception as e:  # absent, ou refuse par Smart App Control (ImportError, OSError)
        # Le serveur essaie alors le Python suivant (ancien environnement, apres un simple git pull).
        emit_result(False, code="no-basic-pitch", error=f"basic-pitch not found in this venv: {e}")
        return 1

    print(f"[basic-pitch] Conversion : {input_path}", file=sys.stderr, flush=True)

    try:
        # Parametres par defaut de basic-pitch, deja verifies compatibles
        # avec la signature reelle lors de l'investigation navigateur
        # precedente (outputToNotesPoly) — onset_threshold=0.5,
        # frame_threshold=0.3, melodia_trick=True.
        model_output, midi_data, note_events = predict(
            input_path,
            model_or_model_path=ICASSP_2022_MODEL_PATH,
            onset_threshold=0.5,
            frame_threshold=0.3,
            minimum_note_length=127.70,
            melodia_trick=True,
        )
    except Exception as e:
        emit_result(False, error=f"Inference failed: {e}")
        return 1

    if not note_events:
        # Pas une erreur en soi — un stem tres calme (bruit, silence) peut
        # legitimement ne produire aucune note detectee. L'appelant decide
        # comment presenter ce cas a l'utilisateur.
        emit_result(True, noteCount=0, warning="Aucune note detectee dans ce fichier.")
        return 0

    note_count = len(note_events)
    try:
        if is_voice:
            faint = drop_faint_notes(midi_data, input_path)
            note_count -= faint
            print(f"[basic-pitch] {faint} notes bien plus faibles que le chant retirees.", file=sys.stderr, flush=True)
        midi_data.write(output_path)
    except Exception as e:
        emit_result(False, error=f"Failed to write the MIDI file: {e}")
        return 1

    elapsed = round(time.time() - start, 2)
    print(f"[basic-pitch] Termine en {elapsed}s, {note_count} notes.", file=sys.stderr, flush=True)
    emit_result(True, noteCount=note_count, elapsedSeconds=elapsed, outputPath=output_path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
