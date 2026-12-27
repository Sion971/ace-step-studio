"""
demucs_separate.py — Separation de stems via Demucs.

Contrat STRICT (voir basic_pitch_convert.py, meme principe) : une seule
ligne JSON sur stdout en toute fin d'execution, jamais de texte libre.
Toute progression/diagnostic va sur stderr, relaye tel quel par le
serveur Node sans bloquer sur son contenu.

Usage :
    python3 demucs_separate.py <input_audio> <output_dir> <stem_mode>

    stem_mode : "4" (htdemucs — drums, bass, other, vocals)
             ou "6" (htdemucs_6s — + guitar, piano)
             ou "voice" (vocals seule, pour la partition : le modele de
             htdemucs_ft affine pour la voix. Mesure sur une RTX 5060 : 4,6 s
             au lieu de 6,3, et moins de restes d'instruments. S'il ne peut
             pas etre telecharge : htdemucs)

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
    if stem_mode == "voice":
        return [VOICE_MODEL, "htdemucs"], ["vocals"]
    return ["htdemucs_6s" if stem_mode == "6" else "htdemucs"], None


def load_first(separator_cls, models, device):
    """(separateur, modele) : le premier modele qui se charge."""
    for name in models[:-1]:
        try:
            return separator_cls(model=name, device=device, progress=False), name
        except Exception as e:  # noqa: BLE001 — pas de reseau, serveur en panne...
            log(f"[demucs] Modele {name} indisponible ({type(e).__name__}: {e}) : {models[-1]} a la place")
    return separator_cls(model=models[-1], device=device, progress=False), models[-1]


def separate_on(separator_cls, models, input_path, device):
    """("ok", stems, frequence, modele), ou ("retry-cpu", raison, None, None) si la carte echoue, quelle qu'en soit la raison.
    Sur le processeur, une erreur est une vraie erreur (fichier illisible...) et remonte."""
    try:
        separator, model = load_first(separator_cls, models, device)
        _, stems = separator.separate_audio_file(input_path)
        return "ok", stems, separator.samplerate, model
    except Exception as e:  # noqa: BLE001
        if device != "cuda":
            raise
        return "retry-cpu", f"{type(e).__name__}: {e}", None, None


def log(text):
    print(text, file=sys.stderr, flush=True)


def main():
    if len(sys.argv) != 4:
        print(json.dumps({
            "success": False,
            "error": f"Usage: demucs_separate.py <input> <output_dir> <4|6|voice>, received {len(sys.argv) - 1} argument(s)."
        }))
        sys.exit(1)

    input_path, output_dir, stem_mode = sys.argv[1], sys.argv[2], sys.argv[3]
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
        outcome, separated, samplerate, model_name = separate_on(Separator, models, input_path, device)
        if outcome == "retry-cpu":
            log(f"[demucs] Echec sur la carte ({separated}) : separation relancee sur le processeur")
            print(json.dumps({"success": False, "code": "retry-cpu", "error": separated}))
            sys.exit(4)
        used = device

        os.makedirs(output_dir, exist_ok=True)

        stem_paths = {}
        for stem_name, stem_tensor in separated.items():
            if wanted and stem_name not in wanted:
                continue
            stem_path = os.path.join(output_dir, f"{stem_name}.wav")
            save_audio(stem_tensor.cpu(), stem_path, samplerate=samplerate)
            stem_paths[stem_name] = stem_path
            log(f"[demucs] Ecrit : {stem_name}.wav")

        elapsed = round(time.time() - start, 1)
        log(f"[demucs] Termine en {elapsed} s sur {'la carte' if used == 'cuda' else 'le processeur'}.")
        print(json.dumps({
            "success": True,
            "model": model_name,
            "device": used,
            "stems": stem_paths,
            "elapsedSeconds": elapsed,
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
