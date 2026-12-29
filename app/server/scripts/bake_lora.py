"""Writes a LoRA (or LoKr) into a copy of a model, for good.

The adapter is read by the engine's own reader (small_gpu_stream_lora.py, the small-card mode), so that a baked model and the same
LoRA loaded beside it follow the same rules: names, alpha and rank, rslora, patterns. What it cannot read, or an adapter made for
another model, is refused before anything is written.

  weight += strength * alpha / rank * (lora_B @ lora_A)

The files of the base are written one by one under the same names: only one is in memory at a time.

Usage:
  python bake_lora.py --base <model_dir> --lora <lora_dir> --output <output_dir> [--strength 1.0]
"""

from __future__ import annotations

import importlib.util
import json
import re
import shutil
import sys
import traceback
from pathlib import Path

import torch
from safetensors import safe_open
from safetensors.torch import load_file, save_file
from safe_save import save_whole, whole_folder

READER = Path(__file__).resolve().parents[3] / "ACE-Step-1.5/acestep/core/generation/handler/small_gpu_stream_lora.py"
BLOCK_WEIGHT = re.compile(r"^decoder\.layers\.(\d+)\.(.+)$")


def emit(event: str, **kwargs):
    print(json.dumps({"event": event, **kwargs}), flush=True)


def engine_reader():
    """The engine's module alone: importing its package would load the whole engine."""
    spec = importlib.util.spec_from_file_location("stream_lora_reader", READER)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def block_weights(files: list[Path]) -> tuple[list[str], list[tuple], int]:
    """Names and shapes of the weights of one DiT block, and how many blocks there are, without loading them."""
    shapes: dict[str, tuple] = {}
    layers = 0
    for file in files:
        with safe_open(str(file), framework="pt", device="cpu") as f:
            for key in f.keys():
                match = BLOCK_WEIGHT.match(key)
                if match:
                    layers = max(layers, int(match.group(1)) + 1)
                    shapes.setdefault(match.group(2), tuple(f.get_slice(key).get_shape()))
    return list(shapes), list(shapes.values()), layers


def read_changes(lora: Path, files: list[Path]) -> dict[str, object]:
    """Weight name in the model -> the change the adapter brings to it."""
    reader = engine_reader()
    names, shapes, layers = block_weights(files)
    lokr = lora / reader.LOKR_FILE
    try:
        if lokr.is_file():
            adapter = reader.load_lokr_adapter(lora.name, str(lokr), names, shapes, layers)
        else:
            adapter = reader.load_adapter(lora.name, str(lora), names, shapes, layers)
    except reader.StreamLoraError as error:
        raise RuntimeError(str(error).replace(" in small-card mode", "")) from error
    if adapter.ignored:
        emit("status", message=f"{adapter.ignored} weights outside the blocks of the DiT are left out")
    return {f"decoder.layers.{layer}.{names[t.param_index]}": t for layer, targets in adapter.layers.items() for t in targets}


def delta(change) -> torch.Tensor:
    if hasattr(change, "w1"):
        return torch.kron(change.w1.float(), change.w2.float()) * change.factor
    return (change.b.float() @ change.a.float()) * change.factor


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True, help="Base model directory")
    parser.add_argument("--lora", required=True, help="LoRA or LoKr folder")
    parser.add_argument("--output", required=True, help="Output directory")
    parser.add_argument("--strength", type=float, default=1.0, help="LoRA strength (default 1.0)")
    args = parser.parse_args()

    try:
        base, lora, out = Path(args.base), Path(args.lora), Path(args.output)
        files = sorted(base.glob("*.safetensors"))
        if not files:
            raise RuntimeError(f"No .safetensors in base model: {base}")
        if out.resolve() == base.resolve():
            raise RuntimeError("The output folder is the base model itself")

        changes = read_changes(lora, files)
        emit("status", message=f"{lora.name}: {len(changes)} weights to change, strength {args.strength}")

        with whole_folder(out) as part:
            for file in base.iterdir():
                if file.is_file() and file.suffix.lower() != ".safetensors":
                    shutil.copy2(file, part / file.name)

            applied = 0
            for index, file in enumerate(files, 1):
                emit("file_start", file=file.name, file_idx=index, total_files=len(files))
                with safe_open(str(file), framework="pt", device="cpu") as f:
                    metadata = f.metadata() or {}
                tensors = load_file(str(file), device="cpu")
                for name in [n for n in tensors if n in changes]:
                    weight = tensors[name]
                    tensors[name] = (weight.float() + args.strength * delta(changes[name])).to(weight.dtype)
                    applied += 1
                    emit("tensor_progress", file=file.name, current=applied, total=len(changes), file_idx=index, total_files=len(files))
                save_whole(save_file, tensors, part / file.name, {**metadata, "format": "pt"})
                emit("file_done", file=file.name, tensors=len(tensors))
                del tensors

        size = sum((out / f.name).stat().st_size for f in files)
        emit("done", output_dir=str(out), applied=applied, output_size_mb=round(size / 1024 / 1024, 1))

    except Exception as e:
        emit("error", message=str(e), traceback=traceback.format_exc())
        sys.exit(1)


if __name__ == "__main__":
    main()
