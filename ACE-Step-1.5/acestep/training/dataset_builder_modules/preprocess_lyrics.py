import re

import torch

from acestep.constants import LYRIC_PROMPT, VALID_LANGUAGES

# As when a song is made (conditioning_text.py). It was 512: the end of long lyrics was sung in the audio and missing from the words.
MAX_LYRIC_TOKENS = 2048
# Short lyrics keep this room.
MIN_LYRIC_TOKENS = 512


def language_code(language) -> str:
    """The language as the model knows it ("fr"), or "unknown"."""
    code = str(language or "").strip().lower().split("-")[0]
    return code if code in VALID_LANGUAGES else "unknown"


def has_words(lyrics) -> bool:
    """Is there something to sing? Section tags alone ("[Instrumental]", "[Solo]") are not words."""
    return bool(re.search(r"\w", re.sub(r"\[[^\]]*\]", "", lyrics or "")))


# A voice without words: "mmm", "ooh", "ahaha", "la la la", "doo doo", "hey".
_SOUND = re.compile(r"h*(?:a[ah]*|o[ouh]*|e[eh]*|u[uh]*)|h*[ue]*m+h*m*|(?:[ln][aà]+|d(?:a+|oo+|u+))+|h?e+y+|w+h?o+a*h*|yeah+", re.I)


def only_sounds(lyrics) -> bool:
    """Is it a humming? It has no language to choose."""
    words = re.findall(r"\w+", re.sub(r"\[[^\]]*\]", "", lyrics or ""))
    return bool(words) and all(_SOUND.fullmatch(word) for word in words)


def lyrics_text(lyrics, language) -> str:
    """The lyrics as the model reads them when a song is made, their language first. They were learned without it."""
    words = lyrics if (lyrics or "").strip() else "[Instrumental]"
    return LYRIC_PROMPT.format(language_code(language), words)


def encode_lyrics(text_encoder, text_tokenizer, lyrics: str, device, dtype):
    """Encode lyrics into hidden states."""
    length = len(text_tokenizer(lyrics, max_length=MAX_LYRIC_TOKENS, truncation=True).input_ids)
    lyric_inputs = text_tokenizer(
        lyrics,
        padding="max_length",
        max_length=max(MIN_LYRIC_TOKENS, length),
        truncation=True,
        return_tensors="pt",
    )
    lyric_input_ids = lyric_inputs.input_ids.to(device)
    lyric_attention_mask = lyric_inputs.attention_mask.to(device).to(dtype)

    # Align tensor residency to the actual text encoder device to avoid
    # CPU/CUDA mismatch in embedding/index_select calls.
    text_dev = next(text_encoder.parameters()).device
    if lyric_input_ids.device != text_dev:
        lyric_input_ids = lyric_input_ids.to(text_dev)
        lyric_attention_mask = lyric_attention_mask.to(text_dev)

    with torch.no_grad():
        lyric_hidden_states = text_encoder.embed_tokens(lyric_input_ids).to(dtype)

    return lyric_hidden_states, lyric_attention_mask
