"""ACE-Step model merger with multiple merge methods.

Supports:
- weighted_sum: output = (1 - alpha) * A + alpha * B
- add_difference: output = A + alpha * (B - A)  (same as task arithmetic)
- multiply: output = A * (B / A) ^ alpha  (geometric / SmoothStep)

Usage:
  python merge_models.py --model-a <path> --model-b <path> --output <path> \
    [--alpha 0.5] [--method weighted_sum]
"""

from __future__ import annotations

import json
import shutil
import sys
import traceback
from pathlib import Path
from typing import Dict, List

import torch
from safetensors import safe_open
from safetensors.torch import save_file

from safe_save import save_whole, whole_folder

METHODS = ['weighted_sum', 'add_difference', 'multiply']


def emit(event: str, **kwargs):
    print(json.dumps({"event": event, **kwargs}), flush=True)


def find_safetensors(source: Path) -> List[Path]:
    files = sorted(source.glob("*.safetensors"))
    if not files:
        raise RuntimeError(f"No .safetensors files found in {source}")
    return files


def merge_tensors(
    tensor_a: torch.Tensor,
    tensor_b: torch.Tensor,
    alpha: float,
    method: str,
) -> torch.Tensor:
    """Merge two tensors using the specified method."""
    if not tensor_a.is_floating_point() or not tensor_b.is_floating_point():
        return tensor_a  # Non-float tensors (indices, etc.) — keep from A

    a = tensor_a.to(torch.float32)
    b = tensor_b.to(torch.float32)

    if method == 'weighted_sum':
        result = (1.0 - alpha) * a + alpha * b
    elif method == 'add_difference':
        result = a + alpha * (b - a)
    elif method == 'multiply':
        # Geometric merge: A * (B/A)^alpha
        # Safe division: avoid div by zero, use sign-aware power
        eps = 1e-10
        ratio = b / (a + eps * a.sign().clamp(min=eps))
        ratio = ratio.clamp(-1e6, 1e6)  # Prevent explosion
        result = a * torch.pow(ratio.abs() + eps, alpha) * ratio.sign()
    else:
        result = (1.0 - alpha) * a + alpha * b

    return result.to(tensor_a.dtype)


def tensor_files(files: List[Path]) -> Dict[str, Path]:
    """Name of every tensor -> the file that holds it. Two models are not cut into files the same way."""
    found: Dict[str, Path] = {}
    for path in files:
        with safe_open(str(path), framework="pt", device="cpu") as f:
            found.update({name: path for name in f.keys()})
    return found


def check_same_kind(files_a: List[Path], where_b: Dict[str, Path]) -> None:
    """Refuses, before anything is written, two models that do not have the same tensors."""
    where_a = tensor_files(files_a)
    if set(where_a) != set(where_b):
        sample = ", ".join(sorted(set(where_a) ^ set(where_b))[:3])
        raise RuntimeError(f"These two are not the same kind of model: {len(set(where_a) ^ set(where_b))} tensors are in one only ({sample})")
    for name in where_a:
        shapes = []
        for path in (where_a[name], where_b[name]):
            with safe_open(str(path), framework="pt", device="cpu") as f:
                shapes.append(tuple(f.get_slice(name).get_shape()))
        if shapes[0] != shapes[1]:
            raise RuntimeError(f"These two are not the same kind of model: {name} is {shapes[0]} in A and {shapes[1]} in B")


def merge_file(
    path_a: Path, where_b: Dict[str, Path], output_path: Path,
    alpha: float, method: str,
    file_idx: int, total_files: int,
) -> int:
    """Writes one file of A, each tensor merged with B's. Returns tensor count."""
    merged: Dict[str, torch.Tensor] = {}
    with safe_open(str(path_a), framework="pt", device="cpu") as f_a:
        metadata = f_a.metadata() or {}
        keys = sorted(f_a.keys())
        opened = {path: safe_open(str(path), framework="pt", device="cpu") for path in {where_b[k] for k in keys}}
        for i, key in enumerate(keys, 1):
            merged[key] = merge_tensors(f_a.get_tensor(key), opened[where_b[key]].get_tensor(key), alpha, method).contiguous()
            if i % 50 == 0 or i == len(keys):
                emit("tensor_progress", file=path_a.name, current=i, total=len(keys),
                     file_idx=file_idx, total_files=total_files)
        opened.clear()

    save_whole(save_file, merged, output_path, {**metadata, "format": "pt"})
    return len(merged)


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-a", required=True, help="Folder of model A (its config and code are kept)")
    parser.add_argument("--model-b", required=True, help="Folder of model B")
    parser.add_argument("--output", required=True, help="Output directory")
    parser.add_argument("--alpha", type=float, default=0.5, help="Blend weight (0=A, 1=B)")
    parser.add_argument("--method", choices=METHODS, default="weighted_sum", help="Merge method")
    args = parser.parse_args()

    try:
        path_a = Path(args.model_a)
        path_b = Path(args.model_b)
        output_dir = Path(args.output)
        alpha = max(0.0, min(1.0, args.alpha))
        method = args.method

        files_a, files_b = find_safetensors(path_a), find_safetensors(path_b)
        if output_dir.resolve() in (path_a.resolve(), path_b.resolve()):
            raise RuntimeError("The output folder is one of the two models")

        emit("analyze", model_a=str(path_a), model_b=str(path_b),
             files_a=len(files_a), files_b=len(files_b),
             alpha=alpha, method=method)
        where_b = tensor_files(files_b)
        check_same_kind(files_a, where_b)

        with whole_folder(output_dir) as part:
            for src_file in path_a.iterdir():
                if src_file.is_file() and src_file.suffix.lower() != ".safetensors":
                    shutil.copy2(src_file, part / src_file.name)

            total_tensors = 0
            for idx, file_a in enumerate(files_a, 1):
                emit("file_start", file=file_a.name, file_idx=idx, total_files=len(files_a))
                count = merge_file(file_a, where_b, part / file_a.name, alpha, method, idx, len(files_a))
                total_tensors += count
                emit("file_done", file=file_a.name, tensors=count)

        emit("done", output_dir=str(output_dir), total_tensors=total_tensors,
             alpha=alpha, method=method)

    except Exception as e:
        emit("error", message=str(e), traceback=traceback.format_exc())
        sys.exit(1)


if __name__ == "__main__":
    main()
