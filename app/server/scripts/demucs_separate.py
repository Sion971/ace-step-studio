"""
demucs_separate.py — Separation de stems via Demucs.

Contrat STRICT (voir basic_pitch_convert.py, meme principe) : une seule
ligne JSON sur stdout en toute fin d'execution, jamais de texte libre.
Toute progression/diagnostic va sur stderr, relaye tel quel par le
serveur Node sans bloquer sur son contenu.

Usage :
    python3 demucs_separate.py <input_audio> <output_dir> <stem_mode> [mots]

    stem_mode : "4" (htdemucs — drums, bass, other, vocals)
             ou "6" (htdemucs_6s — + guitar, piano)
             ou "voice" (vocals seule, pour la partition : le modele de
             htdemucs_ft affine pour la voix. Mesure sur une RTX 5060 : 4,6 s
             au lieu de 6,3, et moins de restes d'instruments. S'il ne peut
             pas etre telecharge : htdemucs)
             ou "2" (vocals et instrumental, meme modele : l'instrumental est
             la chanson moins la voix, seulement pendant les phrases chantees)
    mots : pour "2", les moments (secondes, en JSON) ou un mot est chante. Une
           phrase qui n'en porte aucun est un instrument pris pour une voix :
           elle est rendue a l'instrumental. Sans mots, tout est chante.

Lance d'abord avec le Python du moteur (PyTorch avec CUDA), puis, s'il ne
peut pas importer Demucs, avec celui des outils audio (processeur) : le JSON
porte alors "code": "no-demucs" et le serveur essaie le suivant.

Appareil : la carte NVIDIA si au moins 1,5 Gio y est libre et que
DEMUCS_DEVICE ne vaut pas "cpu" (le serveur le met a "cpu" quand une
generation attend ou tourne) ; sinon le processeur. Mesure sur une RTX 5060 :
environ 6 s au lieu de 65 sur le processeur, 0,8 Go de carte au plus.

Lire la memoire libre ouvre une session sur la carte, qui y reste jusqu'a la
fin du processus. Un processus qui a touche la carte sans pouvoir s'en servir
(trop peu de memoire libre, erreur de la carte, manque de memoire en cours de
route) ne separe donc pas sur le processeur : il repond "code": "retry-cpu",
et le serveur relance la separation dans un nouveau processus, avec
DEMUCS_DEVICE=cpu. La ligne "[demucs] Appareil : cpu" n'est ecrite que par un
processus qui n'a pas touche la carte : le serveur la libere alors aussitot.
"""

import os
import sys
import json
import time
import traceback

MIN_FREE_BYTES = int(1.5 * 1024 ** 3)


def pick_device(torch, env):
    """(appareil, raison) : "cuda", "cpu" (carte jamais touchee), ou "retry-cpu" (carte touchee, mais inutilisable)."""
    if env.get("DEMUCS_DEVICE", "auto").strip().lower() == "cpu":
        return "cpu", "DEMUCS_DEVICE=cpu"
    if not torch.cuda.is_available():
        return "cpu", "pas de carte vue par PyTorch"
    if not getattr(torch.version, "cuda", None):
        return "cpu", "carte non NVIDIA (ROCm) : non essaye"
    try:
        free, _total = torch.cuda.mem_get_info()
    except Exception as e:  # noqa: BLE001 — pilote, mode exclusif, demarrage de CUDA...
        return "retry-cpu", f"memoire de la carte illisible ({type(e).__name__}: {e})"
    if free < MIN_FREE_BYTES:
        return "retry-cpu", f"{free / 1024 ** 3:.1f} Go libres sur la carte, il en faut 1.5"
    return "cuda", f"{free / 1024 ** 3:.1f} Go libres sur la carte"


VOICE_MODEL = "04573f0d"  # le quatrieme modele de htdemucs_ft ; ses autres pistes ne valent rien


def models_for(stem_mode):
    """(modeles a essayer dans l'ordre, pistes a garder ou None pour toutes)."""
    if stem_mode in ("voice", "2"):
        return [VOICE_MODEL, "htdemucs"], ["vocals"]
    return ["htdemucs_6s" if stem_mode == "6" else "htdemucs"], None


SOUND_DB = 30  # sous le chant, ce n'est plus lui : un silence, ou un reste des instruments
PAUSE_S = 0.4  # un silence aussi long termine une phrase
EARLY_S = 1.5  # Whisper place le premier mot d'une phrase jusqu'a une seconde trop tot
BEFORE_S, AFTER_S, FADE_S = 0.15, 0.4, 0.08  # autour d'une phrase : consonnes, souffle, reverberation
HOP_S = 0.02


def phrases_of(voice, rate):
    """Les passages (debut, fin), en secondes, ou une piste de voix sonne vraiment, separes par des silences."""
    import numpy as np
    hop = int(rate * HOP_S)
    count = voice.shape[-1] // hop
    if count == 0:
        return []
    power = (voice[..., :count * hop].astype("float32") ** 2).mean(0).reshape(count, hop).mean(1)
    level = 10 * np.log10(power + 1e-12)
    if level.max() < -90:
        return []
    singing = np.percentile(level[level > level.max() - 40], 75)
    phrases = []
    for i in np.flatnonzero(level > singing - SOUND_DB):
        start, end = float(i * HOP_S), float((i + 1) * HOP_S)
        if phrases and start - phrases[-1][1] < PAUSE_S:
            phrases[-1] = (phrases[-1][0], end)
        else:
            phrases.append((start, end))
    return phrases


def sung_phrases(phrases, words):
    """(phrases chantees, phrases sans paroles). Sans mot connu, ou si aucun ne tombe juste, tout est chante."""
    sung = set()
    for word in words:
        # La phrase ou il tombe, sinon celle qui commence juste apres.
        inside = [i for i, (start, end) in enumerate(phrases) if start <= word <= end]
        after = [i for i, (start, _end) in enumerate(phrases) if 0 < start - word <= EARLY_S]
        sung.update((inside or after)[:1])
    if not sung:
        return phrases, []
    return [p for i, p in enumerate(phrases) if i in sung], [p for i, p in enumerate(phrases) if i not in sung]


def split_voice(song, voice, rate, words):
    """(voix, instrumental, passages rendus a l'instrumental). Voix + instrumental = la chanson, exactement."""
    import numpy as np
    sung, wordless = sung_phrases(phrases_of(voice, rate), words)
    length = voice.shape[-1]
    keep = np.zeros(length, dtype="float32")
    for start, end in sung:
        first = max(0, int((start - BEFORE_S - FADE_S) * rate))
        last = min(length, int((end + AFTER_S + FADE_S) * rate))
        at = np.arange(first, last) / rate
        shape = np.interp(at, [start - BEFORE_S - FADE_S, start - BEFORE_S, end + AFTER_S, end + AFTER_S + FADE_S], [0, 1, 1, 0])
        keep[first:last] = np.maximum(keep[first:last], shape)
    alone = voice * keep
    return alone, song - alone, [p for p in wordless if p[1] - p[0] >= 0.2]


def load_first(separator_cls, models, device):
    """(separateur, modele) : le premier modele qui se charge."""
    for name in models[:-1]:
        try:
            return separator_cls(model=name, device=device, progress=False), name
        except Exception as e:  # noqa: BLE001 — pas de reseau, serveur en panne...
            log(f"[demucs] Modele {name} indisponible ({type(e).__name__}: {e}) : {models[-1]} a la place")
    return separator_cls(model=models[-1], device=device, progress=False), models[-1]


def separate_on(separator_cls, models, input_path, device):
    """("ok", stems, frequence, modele, chanson), ou ("retry-cpu", raison, None, None, None) si la carte echoue, quelle qu'en soit la raison.
    Sur le processeur, une erreur est une vraie erreur (fichier illisible...) et remonte."""
    try:
        separator, model = load_first(separator_cls, models, device)
        song, stems = separator.separate_audio_file(input_path)
        return "ok", stems, separator.samplerate, model, song
    except Exception as e:  # noqa: BLE001
        if device != "cuda":
            raise
        return "retry-cpu", f"{type(e).__name__}: {e}", None, None, None


def read_words(argv):
    """Les moments ou un mot est chante, lus dans un fichier JSON : la ligne de commande est trop courte pour un long rap."""
    if len(argv) != 5:
        return []
    with open(argv[4], encoding="utf-8") as f:
        return json.load(f)


def log(text):
    print(text, file=sys.stderr, flush=True)


def main():
    if len(sys.argv) not in (4, 5):
        print(json.dumps({
            "success": False,
            "error": f"Usage: demucs_separate.py <input> <output_dir> <4|6|voice|2> [words.json], received {len(sys.argv) - 1} argument(s)."
        }))
        sys.exit(1)

    input_path, output_dir, stem_mode = sys.argv[1], sys.argv[2], sys.argv[3]
    words = read_words(sys.argv)
    models, wanted = models_for(stem_mode)

    start = time.time()

    try:
        import torch
        from demucs.api import Separator, save_audio
    except BaseException as e:  # absent, ou refuse par Smart App Control : le serveur essaie l'autre Python
        print(json.dumps({"success": False, "code": "no-demucs", "error": f"{type(e).__name__}: {e}"}))
        sys.exit(3)

    try:
        log(f"[demucs] Modele : {models[0]}")
        log(f"[demucs] Entree : {input_path}")
        device, reason = pick_device(torch, os.environ)
        if device == "retry-cpu":
            log(f"[demucs] Carte inutilisable ({reason}) : separation relancee sur le processeur")
            print(json.dumps({"success": False, "code": "retry-cpu", "error": reason}))
            sys.exit(4)
        log(f"[demucs] Appareil : {device} ({reason})")

        log("[demucs] Separation en cours...")
        outcome, separated, samplerate, model_name, song = separate_on(Separator, models, input_path, device)
        if outcome == "retry-cpu":
            log(f"[demucs] Echec sur la carte ({separated}) : separation relancee sur le processeur")
            print(json.dumps({"success": False, "code": "retry-cpu", "error": separated}))
            sys.exit(4)
        used = device

        os.makedirs(output_dir, exist_ok=True)

        wordless, whole_voice = [], {}
        if stem_mode == "2":
            # La voix entiere, a cote : la partition la demande ensuite (routes/demucs.ts), sans refaire la separation.
            whole_voice["voice"] = os.path.join(output_dir, "voice.wav")
            save_audio(separated["vocals"].cpu(), whole_voice["voice"], samplerate=samplerate)
            alone, instrumental, wordless = split_voice(song.cpu().numpy(), separated["vocals"].cpu().numpy(), samplerate, words)
            separated, wanted = {"vocals": alone, "instrumental": instrumental}, None
            log(f"[demucs] {len(wordless)} passages sans paroles rendus a l'instrumental")

        stem_paths = {}
        for stem_name, stem_tensor in separated.items():
            if wanted and stem_name not in wanted:
                continue
            stem_path = os.path.join(output_dir, f"{stem_name}.wav")
            stem_tensor = torch.from_numpy(stem_tensor) if stem_mode == "2" else stem_tensor.cpu()
            save_audio(stem_tensor, stem_path, samplerate=samplerate)
            stem_paths[stem_name] = stem_path
            log(f"[demucs] Ecrit : {stem_name}.wav")

        elapsed = round(time.time() - start, 1)
        log(f"[demucs] Termine en {elapsed} s sur {'la carte' if used == 'cuda' else 'le processeur'}.")
        print(json.dumps({
            "success": True,
            "model": model_name,
            "device": used,
            "stems": stem_paths,
            **whole_voice,
            "elapsedSeconds": elapsed,
            "wordless": [[round(a, 2), round(b, 2)] for a, b in wordless],
        }))

    except Exception as e:
        log(f"[demucs] ERREUR : {e}")
        log(traceback.format_exc())
        print(json.dumps({
            "success": False,
            "error": str(e),
        }))
        sys.exit(1)


if __name__ == "__main__":
    main()
