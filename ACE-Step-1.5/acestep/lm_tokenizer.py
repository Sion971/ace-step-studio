"""The tokenizer of the 5Hz language model, read in 1 to 2 seconds instead of 17 to 23.

Its configuration names its 65,535 audio codes as special tokens, although tokenizer.json holds them already, marked as special.
transformers (4.57 and 5.24) then looks for each of them in a list of all of them. Without that second list the tokenizer is the same:
vocabulary, encoding, decoding with or without the special tokens, chat template (compared on acestep-5Hz-lm-1.7B, 2026-12-30). Only
`all_special_tokens` is shorter, which the engine does not read.
"""

import json
from pathlib import Path

from transformers import AutoTokenizer


def _codes_are_in_the_file(path: str) -> bool:
    try:
        folder = Path(path)
        named = json.loads((folder / "tokenizer_config.json").read_text(encoding="utf-8")).get("additional_special_tokens") or []
        added = json.loads((folder / "tokenizer.json").read_text(encoding="utf-8")).get("added_tokens") or []
        special = {token["content"] for token in added if token.get("special")}
        return all((name if isinstance(name, str) else name["content"]) in special for name in named)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False


def load_lm_tokenizer(path: str):
    """Load the tokenizer in ``path``; the usual, slow way when its file does not hold every token its configuration names."""
    if _codes_are_in_the_file(path):
        return AutoTokenizer.from_pretrained(path, use_fast=True, additional_special_tokens=[])
    return AutoTokenizer.from_pretrained(path, use_fast=True)
