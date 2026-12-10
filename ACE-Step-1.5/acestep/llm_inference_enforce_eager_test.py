"""Unit tests for enforce_eager logic when flash_attn is unavailable.

Regression test for the bug where CUDA graph capture would fail when
``flash_attn`` is not installed because the SDPA paged-cache decode path
calls ``.item()`` inside the capture region (a forbidden CPU-GPU sync).

When flash_attn is absent, nano-vllm must run in ``enforce_eager=True``
(eager mode, no CUDA graph capture) to avoid corrupting the CUDA context.
"""

import unittest
from unittest.mock import MagicMock, patch

try:
    from acestep.llm_inference import LLMHandler
    _IMPORT_ERROR = None
except ImportError as exc:  # pragma: no cover - dependency guard
    LLMHandler = None
    _IMPORT_ERROR = exc


def _make_handler() -> "LLMHandler":
    """Return a bare LLMHandler with no models loaded."""
    return LLMHandler()


def _mock_gpu_config():
    """Return a minimal GPU config mock."""
    cfg = MagicMock()
    cfg.tier = "high"
    cfg.max_duration_with_lm = 60.0
    return cfg


@unittest.skipIf(LLMHandler is None, f"llm_inference import unavailable: {_IMPORT_ERROR}")
class TestEnforceEagerWhenFlashAttnMissing(unittest.TestCase):
    """Verify that enforce_eager=True is set when flash_attn is not installed."""

    def _run_initialize_with_mocks(self, flash_attn_available: bool, device_name: str = "NVIDIA GeForce RTX 4090"):
        """Call handler.initialize() with all heavy operations mocked.

        Args:
            flash_attn_available: Whether flash_attn should appear detectable
                via ``importlib.util.find_spec``.
            device_name: Simulated CUDA device name.

        Returns:
            The ``enforce_eager`` value that was passed to ``_initialize_5hz_lm_vllm``.
        """
        handler = _make_handler()

        # find_spec returns None when the module is not found, non-None when found.
        find_spec_return = MagicMock() if flash_attn_available else None

        captured = {}

        def fake_init_vllm(model_path: str, enforce_eager: bool = False, has_triton: bool = True) -> str:
            captured["enforce_eager"] = enforce_eager
            return "✅ ok"

        # Without these, initialize() never reaches nano-vllm on a machine with no GPU: the preflight check, or the free-VRAM
        # check (mem_get_info fails), sends it to the PyTorch backend, and every test read None. Triton is made importable
        # so that only flash_attn and the device name decide.

        with patch("importlib.util.find_spec", return_value=find_spec_return), \
             patch("os.path.exists", return_value=True), \
             patch("acestep.llm_inference.AutoTokenizer") as mock_tok, \
             patch("acestep.llm_inference.get_global_gpu_config", return_value=_mock_gpu_config()), \
             patch("acestep.llm_inference.MetadataConstrainedLogitsProcessor"), \
             patch("torch.cuda.is_available", return_value=True), \
             patch("torch.cuda.empty_cache"), \
             patch("torch.cuda.synchronize"), \
             patch("torch.cuda.get_device_name", return_value=device_name), \
             patch("torch.cuda.mem_get_info", return_value=(16 * 1024**3, 16 * 1024**3)), \
             patch("acestep.llm_inference.get_gpu_memory_gb", return_value=16.0), \
             patch("acestep.llm_inference.get_vllm_preflight_warning", return_value=None), \
             patch.dict("sys.modules", {"triton": MagicMock()}), \
             patch.object(handler, "_initialize_5hz_lm_vllm", side_effect=fake_init_vllm):

            mock_tok.from_pretrained.return_value = MagicMock()
            handler.initialize(
                checkpoint_dir="/tmp/fake_ckpt",
                lm_model_path="model",
                backend="vllm",
                device="cuda",
            )

        self.assertIn("enforce_eager", captured, "initialize() did not reach the nano-vllm backend")
        return captured["enforce_eager"]

    def test_enforce_eager_true_when_flash_attn_missing(self):
        """enforce_eager must be True when flash_attn cannot be found."""
        enforce_eager = self._run_initialize_with_mocks(flash_attn_available=False)
        self.assertTrue(
            enforce_eager,
            "enforce_eager must be True when flash_attn is not installed to prevent "
            "CUDA graph capture from corrupting the CUDA context via SDPA .item() calls",
        )

    def test_enforce_eager_false_when_flash_attn_present(self):
        """enforce_eager must be False when flash_attn is detectable (standard GPU, non-ROCm)."""
        enforce_eager = self._run_initialize_with_mocks(flash_attn_available=True)
        self.assertFalse(
            enforce_eager,
            "enforce_eager should be False on standard CUDA hardware with flash_attn present",
        )

    def test_enforce_eager_still_true_for_jetson_even_with_flash_attn(self):
        """Jetson GPUs must still use enforce_eager=True even if flash_attn is detectable."""
        # Jetson is identified by keywords in the device name
        enforce_eager = self._run_initialize_with_mocks(
            flash_attn_available=True,
            device_name="Jetson Orin NX 16GB",
        )
        self.assertTrue(
            enforce_eager,
            "enforce_eager must be True on Jetson regardless of flash_attn availability",
        )


try:
    from acestep.llm_inference import _vllm_graph_notes
except ImportError:  # before the helper exists, or without the engine's dependencies
    _vllm_graph_notes = None


@unittest.skipIf(LLMHandler is None, f"llm_inference import unavailable: {_IMPORT_ERROR}")
class TestVllmGraphNotes(unittest.TestCase):
    """The lines saying why nano-vllm runs without CUDA graphs are about nano-vllm only.

    They used to be logged for every backend: with the PyTorch backend (the Studio's default), "flash_attn not installed:
    disabling CUDA graph capture" read as a fault, a few lines before "[lm_graph] CUDA graph active".
    """

    def test_the_pytorch_backend_says_nothing_about_nano_vllm(self):
        self.assertIsNotNone(_vllm_graph_notes, "acestep.llm_inference._vllm_graph_notes is missing")
        self.assertEqual(_vllm_graph_notes("pt", has_flash_attn=False, has_triton=False), [])

    def test_nano_vllm_says_why_it_runs_without_cuda_graphs(self):
        self.assertIsNotNone(_vllm_graph_notes, "acestep.llm_inference._vllm_graph_notes is missing")
        notes = _vllm_graph_notes("vllm", has_flash_attn=False, has_triton=False)
        self.assertEqual(len(notes), 2)
        self.assertIn("flash_attn", notes[0])
        self.assertIn("nano-vllm", notes[0])
        self.assertIn("Triton", notes[1])
        self.assertEqual(_vllm_graph_notes("vllm", has_flash_attn=True, has_triton=True), [])


if __name__ == "__main__":
    unittest.main()
