"""Context manager for temporary model loading/offloading."""

import time
from contextlib import contextmanager

from loguru import logger

from . import small_gpu_stream

try:
    from acestep.models.common.memory_utils import (
        pin_module_memory, unpin_module_memory, PINNED_MEMORY_ENABLED,
    )
except ImportError:
    PINNED_MEMORY_ENABLED = False
    def pin_module_memory(module):
        return 0
    def unpin_module_memory(module):
        return 0


class InitServiceOffloadContextMixin:
    """Context-managed model load/offload behavior for CPU offload mode."""

    @contextmanager
    def _load_model_parts_context(self, *part_names: str):
        """Load only these parts of the DiT model (dotted names) for the context, when the model is offloaded.

        Moving the whole model takes about 5 s there and back in normal mode (its int8 weights are moved one by one), for
        work that may need a few layers. In every other mode this is ``_load_model_context("model")``.
        """
        if self.model is None or not self.offload_to_cpu or not self.offload_dit_to_cpu or small_gpu_stream.active():
            with self._load_model_context("model"):
                yield
            return

        parts = [self.model.get_submodule(name) for name in part_names]
        if all(self._is_on_target_device(p, self.device) for part in parts for p in part.parameters()):
            yield  # inside a context that holds the whole model: it is the one to offload it
            return

        start_time = time.time()
        try:
            for part in parts:
                self._move_module_recursive(part, self.device, self.dtype)
            load_time = time.time() - start_time
            self.current_offload_cost += load_time
            logger.info(f"[_load_model_parts_context] Loaded {', '.join(part_names)} to {self.device} in {load_time:.4f}s")
            yield
        finally:
            start_time = time.time()
            for part in parts:
                self._move_module_recursive(part, "cpu")
                if PINNED_MEMORY_ENABLED:
                    pin_module_memory(part)
            self.current_offload_cost += time.time() - start_time

    @contextmanager
    def _load_model_context(self, model_name: str):
        """Load a model to device for the context and offload back to CPU on exit."""
        if not self.offload_to_cpu:
            yield
            return

        if small_gpu_stream.active():
            # Small-card stream mode: the engine runs on the processor, so "loading" and "offloading" move nothing
            # (the logs show a memory change of 0 MB). The card is used by the stream pools, which give it back
            # themselves. The memory trims done around every move (garbage collection and malloc_trim on a heap of
            # about 20 GB) reclaimed nothing here but cost about 0.35 s each, ten times per generation. One trim is
            # kept per generation, when the DiT context ends (the biggest transient memory of a generation).
            # A DiT stopped before its end (cancelled song, error) gives the card back here: it never reaches the decode.
            try:
                yield
            except BaseException:
                if model_name == "model":
                    small_gpu_stream.give_card_back_after_failure()
                raise
            finally:
                if model_name == "model":
                    self._release_system_memory()
            return

        if model_name == "model" and not self.offload_dit_to_cpu:
            model = getattr(self, model_name, None)
            if model is not None:
                try:
                    param = next(model.parameters())
                    if param.device.type == "cpu":
                        logger.info(f"[_load_model_context] Moving {model_name} to {self.device} (persistent)")
                        self._recursive_to_device(model, self.device, self.dtype)
                        self._release_system_memory()
                        if hasattr(self, "silence_latent"):
                            self.silence_latent = self.silence_latent.to(self.device).to(self.dtype)
                except StopIteration:
                    pass
            yield
            return

        model = getattr(self, model_name, None)
        if model is None:
            yield
            return

        rss_before = self._get_rss_mb()
        logger.info(f"[_load_model_context] Loading {model_name} to {self.device} (RSS: {rss_before:.0f} MB)")
        start_time = time.time()
        if model_name == "vae":
            vae_dtype = self._get_vae_dtype()
            self._recursive_to_device(model, self.device, vae_dtype)
        else:
            self._recursive_to_device(model, self.device, self.dtype)

        if model_name == "model" and hasattr(self, "silence_latent"):
            self.silence_latent = self.silence_latent.to(self.device).to(self.dtype)

        load_time = time.time() - start_time
        self.current_offload_cost += load_time

        # Free old CPU tensor storage after moving to GPU (not counted in load_time)
        self._release_system_memory()
        rss_after = self._get_rss_mb()
        logger.info(
            f"[_load_model_context] Loaded {model_name} to {self.device} in {load_time:.4f}s "
            f"(RSS: {rss_before:.0f} -> {rss_after:.0f} MB, delta: {rss_after - rss_before:+.0f} MB)"
        )

        try:
            yield
        finally:
            rss_before = self._get_rss_mb()
            logger.info(
                f"[_load_model_context] Offloading {model_name} to CPU (RSS: {rss_before:.0f} MB)"
            )
            start_time = time.time()
            if model_name == "vae":
                self._recursive_to_device(model, "cpu", self._get_vae_dtype("cpu"))
            else:
                self._recursive_to_device(model, "cpu")

            offload_time = time.time() - start_time
            self.current_offload_cost += offload_time

            # Pin CPU weights for faster DMA transfers on next load
            if PINNED_MEMORY_ENABLED:
                pin_module_memory(model)

            # Aggressively reclaim memory: GPU cache + Python GC + OS heap trim
            # (not counted in offload_time to keep timing accurate)
            self._release_system_memory()
            rss_after = self._get_rss_mb()
            logger.info(
                f"[_load_model_context] Offloaded {model_name} to CPU in {offload_time:.4f}s "
                f"(RSS: {rss_before:.0f} -> {rss_after:.0f} MB, delta: {rss_after - rss_before:+.0f} MB)"
            )
