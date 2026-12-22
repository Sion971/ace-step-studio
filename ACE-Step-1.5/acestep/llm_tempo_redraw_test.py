"""The plan's tempo is drawn again when the language model fell back on an answer that is no tempo (30, 40, 300...)."""

import os
import unittest
from unittest.mock import patch

import torch

from acestep.constrained_logits_processor import FSMState, MetadataConstrainedLogitsProcessor
from acestep.llm_inference import LLMHandler


class _Tokenizer:
    """One token per character, as Qwen does for digits."""

    eos_token_id = 0
    pad_token_id = 0
    vocab = {chr(i): i for i in range(1, 256)}

    def __len__(self):
        return 256

    def get_vocab(self):
        return self.vocab

    def encode(self, text, add_special_tokens=False, **_):
        return [ord(c) for c in text if ord(c) < 256]

    def decode(self, ids, **_):
        return "".join(chr(int(i)) for i in (ids if hasattr(ids, "__iter__") else [ids]))

    def convert_tokens_to_ids(self, token):
        return self.vocab.get(token, 0)


def plan(bpm):
    return f"<think>\nbpm: {bpm}\nduration: 30\nkeyscale: C major\nlanguage: en\ntimesignature: 4\n</think>"


class RedrawTests(unittest.TestCase):
    def run_plan(self, *bpms, user=None, env=None):
        """The tempo kept and, for each draw, whether it was held to plausible tempos."""
        handler, held, drawn = LLMHandler(), [], list(bpms)
        handler.llm_initialized, handler.llm_backend = True, "pt"
        handler.constrained_processor = MetadataConstrainedLogitsProcessor(_Tokenizer(), enabled=True)

        def generate(formatted_prompt, cfg, **_):
            held.append((handler.constrained_processor.plausible_tempo_only, torch.initial_seed()))
            return plan(drawn.pop(0)), "ok"

        with patch.dict(os.environ, env or {}), \
                patch.object(handler, "generate_from_formatted_prompt", side_effect=generate), \
                patch.object(handler, "build_formatted_prompt", return_value="prompt"):
            out = handler.generate_with_stop_condition(caption="pop", lyrics="la", infer_type="dit", seeds=[42], user_metadata=user)
        self.assertFalse(handler.constrained_processor.plausible_tempo_only)
        return int(out["metadata"]["bpm"]), held

    def test_a_tempo_that_is_none_is_drawn_again_from_the_same_seed(self):
        for absurd in (30, 40, 54, 300):
            self.assertEqual(self.run_plan(absurd, 96), (96, [(False, 42), (True, 42)]))

    def test_a_real_tempo_is_left_alone(self):
        for bpm in (55, 80, 185, 246, 299):
            self.assertEqual(self.run_plan(bpm), (bpm, [(False, 42)]))

    def test_the_user_s_tempo_is_never_touched(self):
        self.assertEqual(self.run_plan(40, user={"bpm": 40})[0], 40)

    def test_it_can_be_switched_off(self):
        self.assertEqual(self.run_plan(40, env={"ACESTEP_LM_TEMPO_REDRAW": "0"})[0], 40)


class PlausibleTempoTests(unittest.TestCase):
    def values(self, only):
        """Every tempo the constraint lets the model write."""
        processor = MetadataConstrainedLogitsProcessor(_Tokenizer(), enabled=True)
        processor.plausible_tempo_only = only
        found, open_ = set(), [()]
        while open_:
            prefix = open_.pop()
            processor.state, processor.accumulated_token_ids = FSMState.BPM_VALUE, list(prefix)
            scores = processor._process_single_sequence(torch.zeros(1, 4, dtype=torch.long), torch.zeros(1, 256))
            for token in torch.nonzero(torch.isfinite(scores[0])).flatten().tolist():
                if chr(token) == "\n":
                    found.add(int("".join(map(chr, prefix))))
                elif chr(token).isdigit() or chr(token) == " ":
                    open_.append(prefix + (token,))
        return found

    def test_the_range_of_a_first_draw_and_of_a_second(self):
        self.assertEqual(self.values(False), set(range(30, 301)))
        self.assertEqual(self.values(True), set(range(55, 201)))


if __name__ == "__main__":
    unittest.main()
