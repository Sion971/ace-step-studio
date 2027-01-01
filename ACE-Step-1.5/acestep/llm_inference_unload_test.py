"""LLMHandler.unload / initialize lifecycle (ports of upstream #1311 and #1349).

- unload() tears a nano-vLLM engine down with exit() and reports whether a new engine can be built;
- initialize() releases the previous LM before loading another (LM switched or reloaded from the Studio), checks the
  model path before releasing anything, and stops when the old nano-vLLM engine could not be torn down.
"""

import os
import tempfile
import unittest
from contextlib import ExitStack
from unittest.mock import MagicMock, patch

try:
    from acestep.llm_inference import LLMHandler
    _IMPORT_ERROR = None
except ImportError as exc:  # pragma: no cover - dependency guard
    LLMHandler = None
    _IMPORT_ERROR = exc


def _no_device():
    """unload() without real CUDA or torch.distributed."""
    return (
        patch("torch.cuda.is_available", return_value=False),
        patch("torch.distributed.is_available", return_value=False),
        patch("torch.distributed.is_initialized", return_value=False),
    )


def _vllm_handler():
    handler = LLMHandler()
    handler.llm_backend = "vllm"
    handler.llm = MagicMock()
    handler.llm_initialized = True
    return handler


@unittest.skipIf(LLMHandler is None, f"llm_inference import unavailable: {_IMPORT_ERROR}")
class UnloadTests(unittest.TestCase):
    def _unload(self, handler):
        with ExitStack() as stack:
            for p in _no_device():
                stack.enter_context(p)
            return handler.unload()

    def test_vllm_engine_is_exited_and_scoring_copy_dropped(self):
        handler = _vllm_handler()
        handler._hf_model_for_scoring = "stale scoring model"
        engine = handler.llm
        self.assertTrue(self._unload(handler))
        engine.exit.assert_called_once()
        self.assertIsNone(handler.llm)
        self.assertIsNone(handler.llm_backend)
        self.assertFalse(handler.llm_initialized)
        self.assertIsNone(handler._hf_model_for_scoring)

    def test_failed_vllm_teardown_is_reported(self):
        handler = _vllm_handler()
        handler.llm.exit.side_effect = RuntimeError("worker gone")
        self.assertFalse(self._unload(handler))  # does not raise
        self.assertIsNone(handler.llm)
        self.assertFalse(handler.llm_initialized)

    def test_pt_model_is_released_without_exit(self):
        handler = LLMHandler()
        handler.llm_backend = "pt"
        handler.llm = MagicMock()
        handler.llm_initialized = True
        model = handler.llm
        self.assertTrue(self._unload(handler))
        model.exit.assert_not_called()
        self.assertIsNone(handler.llm)
        self.assertFalse(handler.llm_initialized)

    def test_nothing_loaded_is_fine(self):
        self.assertTrue(self._unload(LLMHandler()))


@unittest.skipIf(LLMHandler is None, f"llm_inference import unavailable: {_IMPORT_ERROR}")
class InitializeReleaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.makedirs(os.path.join(self.tmp.name, "acestep-5Hz-lm-1.7B"))

    def tearDown(self):
        self.tmp.cleanup()

    def _loaded_handler(self, unload_result=True):
        handler = LLMHandler()
        handler.llm = MagicMock()
        handler.llm_initialized = True
        handler.llm_backend = "pt"
        handler.unload = MagicMock(return_value=unload_result)
        return handler

    def test_previous_lm_is_released_before_loading_another(self):
        handler = self._loaded_handler()
        # Stop right after the release: the load itself needs real weights.
        with patch("acestep.llm_inference.torch.cuda.is_available", side_effect=RuntimeError("stop here")):
            handler.initialize(checkpoint_dir=self.tmp.name, lm_model_path="acestep-5Hz-lm-1.7B", backend="pt", device="auto")
        handler.unload.assert_called_once()

    def test_wrong_model_path_keeps_the_loaded_lm(self):
        handler = self._loaded_handler()
        status, ok = handler.initialize(checkpoint_dir=self.tmp.name, lm_model_path="acestep-5Hz-lm-9B", backend="pt", device="cpu")
        self.assertFalse(ok)
        self.assertIn("not found", status)
        handler.unload.assert_not_called()

    def test_failed_teardown_aborts_the_reinit(self):
        handler = self._loaded_handler(unload_result=False)
        status, ok = handler.initialize(checkpoint_dir=self.tmp.name, lm_model_path="acestep-5Hz-lm-1.7B", backend="vllm", device="cpu")
        self.assertFalse(ok)
        self.assertIn("Failed to release", status)

    def test_the_name_told_is_the_one_of_the_model_loaded(self):
        """The Studio showed the model asked for, which a damaged file had kept from loading."""
        os.makedirs(os.path.join(self.tmp.name, "acestep-5Hz-lm-4B"))
        handler = LLMHandler()
        self.assertIsNone(handler.current_model_name)

        def load(name, outcome):
            def work(path, device):
                handler.llm = MagicMock()
                if outcome:
                    handler.llm_initialized, handler.llm_backend = True, "pt"
                return outcome, "✅ 5Hz LM initialized" if outcome else "❌ Error initializing 5Hz LM: damaged"
            with patch("acestep.llm_inference.load_lm_tokenizer"), patch("acestep.llm_inference.MetadataConstrainedLogitsProcessor"), \
                 patch.object(handler, "_load_pytorch_model", work):
                return handler.initialize(checkpoint_dir=self.tmp.name, lm_model_path=name, backend="pt", device="cpu")[1]

        self.assertTrue(load("acestep-5Hz-lm-1.7B", True))
        self.assertEqual(handler.current_model_name, "acestep-5Hz-lm-1.7B")
        self.assertFalse(load("acestep-5Hz-lm-9B", True))  # not on the disk: the former one goes on
        self.assertEqual(handler.current_model_name, "acestep-5Hz-lm-1.7B")
        self.assertFalse(load("acestep-5Hz-lm-4B", False))  # the former one had left
        self.assertIsNone(handler.current_model_name)
        self.assertIsNone(handler.llm)  # nor does half a model keep the memory

    def test_first_load_releases_nothing(self):
        handler = LLMHandler()
        handler.unload = MagicMock(return_value=True)
        with patch("acestep.llm_inference.torch.cuda.is_available", side_effect=RuntimeError("stop here")):
            handler.initialize(checkpoint_dir=self.tmp.name, lm_model_path="acestep-5Hz-lm-1.7B", backend="pt", device="auto")
        handler.unload.assert_not_called()


if __name__ == "__main__":
    unittest.main()
