"""
whisper_cli.py — la commande `whisper`, qui lit aussi l'audio sans ffmpeg.

Whisper lit les fichiers avec ffmpeg. Sous Windows, le Controle intelligent des applications peut refuser
ffmpeg.exe : Whisper affiche alors "Skipping..." et se termine sans code d'erreur ni resultat. Ici, si ffmpeg
echoue, le fichier est lu par sphn (le lecteur de Demucs, deja installe dans l'environnement du moteur).

Usage : les memes options que `whisper`, avec le Python ou openai-whisper est installe.
"""
import sys


def main():
    # `from . import transcribe` donne la fonction du meme nom : le module est pris par son chemin.
    import importlib
    audio = importlib.import_module("whisper.audio")
    transcribe = importlib.import_module("whisper.transcribe")
    with_ffmpeg = audio.load_audio

    def load_audio(file, sr=16000):
        try:
            return with_ffmpeg(file, sr)
        except Exception as e:  # noqa: BLE001 — refuse par Windows (OSError), absent, ou fichier qu'il ne lit pas
            print(f"[Whisper] ffmpeg n'a pas pu lire l'audio ({type(e).__name__}: {str(e)[:200]}) : lu sans lui", file=sys.stderr, flush=True)
            import sphn
            pcm, _rate = sphn.read(file, sample_rate=sr)
            return pcm.mean(axis=0).astype("float32")

    audio.load_audio = load_audio
    transcribe.cli()


if __name__ == "__main__":
    main()
