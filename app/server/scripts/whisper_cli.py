"""
whisper_cli.py — la commande `whisper`, qui lit aussi l'audio sans ffmpeg.

Whisper lit les fichiers avec ffmpeg. Sous Windows, le Controle intelligent des applications peut refuser
ffmpeg.exe : Whisper affiche alors "Skipping..." et se termine sans code d'erreur ni resultat. Ici, si ffmpeg
echoue, le fichier est lu par sphn (le lecteur de Demucs, deja installe dans l'environnement du moteur).

Le modele (484 Mo pour small) est aussi telecharge ici. Whisper ecrit directement sous le nom final, et repart de zero
quand le fichier est coupe : fermer la fenetre d'analyse pendant le telechargement le faisait recommencer a chaque fois.

La langue, quand elle n'est pas donnee, est cherchee dans toute la chanson : Whisper ne regarde que les 30 premieres
secondes, souvent une intro sans voix, et ecrit ensuite tout le chant dans la langue qu'il a cru y entendre.

Usage : les memes options que `whisper`, avec le Python ou openai-whisper est installe.
"""
import hashlib
import os
import sys
import urllib.request


def say(text):
    print(f"[Whisper] {text}", file=sys.stderr, flush=True)


def is_whole(file, digest):
    if not os.path.isfile(file):
        return False
    with open(file, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def fetch_model(url, root, in_memory):
    """whisper._download : le fichier prend son nom une fois entier, et un telechargement coupe continue ou il en etait."""
    os.makedirs(root, exist_ok=True)
    digest, name = url.split("/")[-2:]
    file = os.path.join(root, name)
    if not is_whole(file, digest):
        part = file + ".part"
        have = os.path.getsize(part) if os.path.isfile(part) else 0
        why = f"is damaged ({os.path.getsize(file) / 1e6:.0f} MB)" if os.path.isfile(file) else "is not here yet"
        say(f"the model {why}: fetching {name}" + (f", from {have / 1e6:.0f} MB on" if have else "") + ". Only once.")
        request = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
        with urllib.request.urlopen(request, timeout=60) as source:
            # Un site qui ne sait pas reprendre renvoie tout (200) : le debut est refait.
            with open(part, "ab" if have and source.status == 206 else "wb") as out:
                while chunk := source.read(1 << 20):
                    out.write(chunk)
        if not is_whole(part, digest):
            os.remove(part)
            if os.path.isfile(file):
                os.remove(file)
            raise RuntimeError(f"{name} did not arrive whole: try again.")
        os.replace(part, file)
    if in_memory:
        with open(file, "rb") as f:
            return f.read()
    return file


RATE = 16000
LANGUAGE_SECONDS = 30  # what Whisper hears at once
LANGUAGE_WINDOWS = 8


def song_language(audio, recognise):
    """(language, share): the one recognised the most in windows spread over the whole song, each giving its probabilities."""
    size = LANGUAGE_SECONDS * RATE
    last = max(0, len(audio) - size)
    count = min(LANGUAGE_WINDOWS, 1 + -(-last // size))
    shares = {}
    for i in range(count):
        start = last * i // max(1, count - 1)
        for language, probability in recognise(audio[start:start + size]).items():
            shares[language] = shares.get(language, 0) + probability / count
    language = max(shares, key=shares.get)
    return language, shares[language]


def whisper_recogniser(model):
    """What the model says of 30 s of audio: language -> probability."""
    from whisper.audio import N_FRAMES, log_mel_spectrogram, pad_or_trim

    def recognise(samples):
        mel = log_mel_spectrogram(pad_or_trim(samples), model.dims.n_mels)
        return model.detect_language(pad_or_trim(mel, N_FRAMES).to(model.device))[1]
    return recognise


def listen_for_the_language(transcribe, load_audio, recogniser=whisper_recogniser):
    """Makes the whisper command look for the language in the whole song when none is asked for."""
    of_whisper = transcribe.transcribe

    def with_language(model, audio, **options):
        if options.get("language") is None and model.is_multilingual:
            try:
                samples = load_audio(audio)
                language, share = song_language(samples, recogniser(model))
                say(f"the language heard over the whole song: {language} ({share:.0%})")
                audio, options = samples, {**options, "language": language}
            except Exception as e:  # noqa: BLE001 - Whisper then chooses, as before
                say(f"language not looked for ({type(e).__name__}: {str(e)[:200]})")
        return of_whisper(model, audio, **options)

    transcribe.transcribe = with_language


def main():
    # `from . import transcribe` donne la fonction du meme nom : le module est pris par son chemin.
    import importlib
    audio = importlib.import_module("whisper.audio")
    transcribe = importlib.import_module("whisper.transcribe")
    package = importlib.import_module("whisper")
    if hasattr(package, "_download"):
        package._download = fetch_model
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
    if hasattr(transcribe, "transcribe"):
        listen_for_the_language(transcribe, load_audio)
    transcribe.cli()


if __name__ == "__main__":
    main()
