"""
whisper_cli.py — la commande `whisper`, qui lit aussi l'audio sans ffmpeg.

Whisper lit les fichiers avec ffmpeg. Sous Windows, le Controle intelligent des applications peut refuser
ffmpeg.exe : Whisper affiche alors "Skipping..." et se termine sans code d'erreur ni resultat. Ici, si ffmpeg
echoue, le fichier est lu par sphn (le lecteur de Demucs, deja installe dans l'environnement du moteur).

Le modele (484 Mo pour small) est aussi telecharge ici. Whisper ecrit directement sous le nom final, et repart de zero
quand le fichier est coupe : fermer la fenetre d'analyse pendant le telechargement le faisait recommencer a chaque fois.

La langue, quand elle n'est pas donnee, est cherchee dans toute la chanson : Whisper ne regarde que les 30 premieres
secondes, souvent une intro sans voix, et ecrit ensuite tout le chant dans la langue qu'il a cru y entendre.

Le debut est d'abord ecoute a l'essai : quand un fredonnement empeche Whisper d'y entendre des mots, il invente des paroles et
perd la premiere phrase chantee, prise dans les memes 30 secondes. L'ecoute part alors d'un peu plus loin.

Usage : les memes options que `whisper`, avec le Python ou openai-whisper est installe.
"""
import hashlib
import os
import re
import sys
import urllib.error
import urllib.request


def say(text):
    print(f"[Whisper] {text}", file=sys.stderr, flush=True)


def is_whole(file, digest):
    if not os.path.isfile(file):
        return False
    with open(file, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def fetch_rest(url, part, what):
    """Telecharge ce qui manque au fichier ``part``."""
    have = os.path.getsize(part) if os.path.isfile(part) else 0
    say(what + (f", from {have / 1e6:.0f} MB on" if have else "") + ". Only once.")
    request = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
    try:
        source = urllib.request.urlopen(request, timeout=60)
    except urllib.error.HTTPError as e:
        if e.code != 416:
            raise
        os.remove(part)  # plus long que le vrai fichier : rien a en garder
        return fetch_rest(url, part, what)
    with source:
        # Un site qui ne sait pas reprendre renvoie tout (200) : le debut est refait.
        with open(part, "ab" if have and source.status == 206 else "wb") as out:
            while chunk := source.read(1 << 20):
                out.write(chunk)


def fetch_model(url, root, in_memory):
    """whisper._download : le fichier prend son nom une fois entier, et un telechargement coupe continue ou il en etait."""
    os.makedirs(root, exist_ok=True)
    digest, name = url.split("/")[-2:]
    file = os.path.join(root, name)
    if not is_whole(file, digest):
        part = file + ".part"
        why = f"is damaged ({os.path.getsize(file) / 1e6:.0f} MB)" if os.path.isfile(file) else "is not here yet"
        if not is_whole(part, digest):  # entier : le Studio a ete ferme juste avant qu'il prenne son nom
            fetch_rest(url, part, f"the model {why}: fetching {name}")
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


STARTS = (0, 5, 10, 15, 20, 25)
CLEAR = -.5  # avg_logprob: sung lines are at -0.17 to -0.40, a window with humming in it at -0.53 and below
# What it writes where nobody sings (the full list is SUBTITLE_CREDITS in whisper.ts), and a voice without words.
NOT_SUNG = re.compile(r"amara\.org|sous-titr|subtitl|субтитр|merci d.avoir regard|thanks? (you )?for watching", re.I)
NO_WORD = re.compile(r"(a+h*|o+h+|e+h+|u+h+|ou+h+|h+[ue]*m+|m+h*|(la)+|(na)+|h?e+y+|yeah+)", re.I)


def is_heard(phrases):
    """Whisper hears words there at its first attempt: within its own bars, more often sure of them than not."""
    if any(p["avg_logprob"] < -1 or p["compression_ratio"] > 2.4 or NOT_SUNG.search(p["text"]) for p in phrases):
        return False
    words = [w for p in phrases for w in p.get("words", [])]
    if all(NO_WORD.fullmatch(w) for w in re.findall(r"\w+", " ".join(p["text"] for p in phrases))):
        return False
    return bool(words) and sum(w["probability"] for w in words) / len(words) >= .5


def good_start(listen, seconds):
    """Where words are heard clearly, or else the least badly, as Whisper's clip_timestamps; None: from the beginning, as usual."""
    best, best_sure = None, -float("inf")
    for start in STARTS:
        if start >= seconds:
            break
        phrases = listen(start, start + LANGUAGE_SECONDS)
        if not is_heard(phrases):
            continue
        if start == 0:
            return None
        sure = min(p["avg_logprob"] for p in phrases)
        if sure > best_sure:
            best, best_sure = start, sure
        if sure > CLEAR:
            break
    if best is None:
        return None
    return [0, best, best] if is_heard(listen(0, best)) else [best]


def listen_from_a_good_start(transcribe, load_audio):
    """Makes the whisper command begin where words are heard, when the opening is hummed or played."""
    of_whisper = transcribe.transcribe

    def from_a_good_start(model, audio, **options):
        if options.get("clip_timestamps", "0") != "0":
            return of_whisper(model, audio, **options)
        try:
            samples = load_audio(audio) if isinstance(audio, str) else audio
            seconds = len(samples) / RATE

            def listen(start, end):
                trial = {**options, "temperature": 0, "clip_timestamps": [start, end], "word_timestamps": True, "verbose": None}
                return of_whisper(model, samples, **trial)["segments"]
            clips = good_start(listen, seconds) if seconds > LANGUAGE_SECONDS else None
            if clips:
                say(f"the opening has no clear words: listening from {clips[-1]} s")
                audio, options = samples, {**options, "clip_timestamps": clips}
        except Exception as e:  # noqa: BLE001 - from the beginning, as before
            say(f"opening not tried ({type(e).__name__}: {str(e)[:200]})")
        return of_whisper(model, audio, **options)

    transcribe.transcribe = from_a_good_start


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
        listen_from_a_good_start(transcribe, load_audio)
        listen_for_the_language(transcribe, load_audio)
    transcribe.cli()


if __name__ == "__main__":
    main()
