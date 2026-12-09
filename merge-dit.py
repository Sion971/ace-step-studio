"""Merge two ACE-Step DiT checkpoints of the same architecture into a new checkpoint folder.

Each floating-point tensor becomes (1 - w) * A + w * B, computed in float32 and saved in bf16; integer
buffers are kept from A. The new folder gets A's support files (config.json, model code, silence latent),
and its config records the merge under "_merge". The output is written in shards of about 2.5 GB with an
index, one shard at a time, so memory holds a shard and two tensors, never two whole models.

Nothing is written when the two models differ in tensor names or shapes, when they are the same folder,
when the output folder exists, or when the disk is too small. The work goes to "<out>.partial", renamed
at the end: a run stopped half way leaves no folder the Studio would take for a model.

Example (XL SFT + XL Turbo, half and half, as jeankassio's "merge sft turbo xl ta 0.5"):
  .venv/bin/python merge-dit.py --a ACE-Step-1.5/checkpoints/acestep-v15-xl-sft \
      --b ACE-Step-1.5/checkpoints/acestep-v15-xl-turbo-bf16 --weight-b 0.5 \
      --out ACE-Step-1.5/checkpoints/acestep-v15-xl-merge-sft-turbo
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

INDEX = "model.safetensors.index.json"
DEFAULT_SHARD_BYTES = int(2.5 * 1024**3)
DISK_MARGIN_BYTES = 1024**3
# A's index names A's shards; its Hugging Face card and git file describe A, not the merge.
NOT_COPIED = {INDEX, "README.md", ".gitattributes"}


class MergeError(Exception):
    """A reason not to merge, said in a way the user can act on."""


def _weight_files(folder: Path) -> dict:
    """Name of every tensor of a checkpoint folder -> the file that holds it."""
    if not folder.is_dir():
        raise MergeError(f"Model folder not found: {folder}")
    index = folder / INDEX
    if index.is_file():
        weight_map = json.loads(index.read_text(encoding="utf-8"))["weight_map"]
        return {name: folder / fname for name, fname in weight_map.items()}
    files = sorted(folder.glob("*.safetensors"))
    if not files:
        raise MergeError(f"No .safetensors file in {folder}")
    from safetensors import safe_open

    found = {}
    for path in files:
        with safe_open(str(path), framework="pt") as f:
            for name in f.keys():
                found[name] = path
    return found


def _shapes(files: dict) -> dict:
    """Name -> (shape, dtype string), read from the headers only."""
    from safetensors import safe_open

    result = {}
    for path in sorted(set(files.values())):
        with safe_open(str(path), framework="pt") as f:
            for name in f.keys():
                if files.get(name) == path:
                    sl = f.get_slice(name)
                    result[name] = (tuple(sl.get_shape()), sl.get_dtype())
    return result


def _out_bytes(shape: tuple, dtype: str, out_itemsize: int) -> int:
    numel = 1
    for d in shape:
        numel *= d
    is_float = dtype.startswith("F") or dtype.startswith("BF")
    in_itemsize = {"F64": 8, "I64": 8, "U64": 8, "F32": 4, "I32": 4, "U32": 4, "F16": 2, "BF16": 2, "I16": 2, "U16": 2}.get(dtype, 1)
    return numel * (out_itemsize if is_float else in_itemsize)


def _plan_shards(names: list, sizes: dict, shard_bytes: int) -> list:
    """Groups of tensor names, in order, each group under shard_bytes unless one tensor alone is larger."""
    shards, current, used = [], [], 0
    for name in names:
        if current and used + sizes[name] > shard_bytes:
            shards.append(current)
            current, used = [], 0
        current.append(name)
        used += sizes[name]
    if current:
        shards.append(current)
    return shards


def merge(a, b, out, weight_b: float, shard_bytes: int = DEFAULT_SHARD_BYTES, log=print) -> dict:
    import torch
    from safetensors import safe_open
    from safetensors.torch import save_file

    a, b, out = Path(a), Path(b), Path(out)
    if not 0.0 <= weight_b <= 1.0:
        raise MergeError(f"The weight of B must be between 0 and 1 (got {weight_b}).")
    if a.resolve() == b.resolve():
        raise MergeError(f"A and B are the same folder ({a.resolve()}): there is nothing to merge.")
    if out.exists():
        raise MergeError(f"The output folder already exists: {out}. Remove or rename it first.")

    files_a, files_b = _weight_files(a), _weight_files(b)
    only_a, only_b = sorted(set(files_a) - set(files_b)), sorted(set(files_b) - set(files_a))
    if only_a or only_b:
        sample = (only_a + only_b)[:5]
        raise MergeError(f"The two models do not have the same tensors ({len(only_a)} only in A, {len(only_b)} only in B, e.g. {', '.join(sample)}).")
    shapes_a, shapes_b = _shapes(files_a), _shapes(files_b)
    differ = [n for n in sorted(shapes_a) if shapes_a[n][0] != shapes_b[n][0]]
    if differ:
        raise MergeError(f"The two models are not the same architecture: {len(differ)} tensors differ in shape, e.g. {differ[0]} {shapes_a[differ[0]][0]} against {shapes_b[differ[0]][0]}.")

    names = sorted(shapes_a)
    sizes = {n: _out_bytes(shapes_a[n][0], shapes_a[n][1], 2) for n in names}
    total = sum(sizes.values())
    free = shutil.disk_usage(out.parent if out.parent.exists() else Path.cwd())[2]
    if free < total + DISK_MARGIN_BYTES:
        raise MergeError(f"Not enough disk space: the merge needs {total / 1024**3:.1f} GB plus 1 GB of margin, {free / 1024**3:.1f} GB are free.")

    partial = out.with_name(out.name + ".partial")
    if partial.exists():
        log(f"Removing {partial.name}, left by a run that did not finish.")
        shutil.rmtree(partial)
    partial.mkdir(parents=True)

    shards = _plan_shards(names, sizes, shard_bytes)
    weight_map, done, largest = {}, 0, 0.0
    log(f"{len(names)} tensors, same names and shapes. Output: {total / 1024**3:.1f} GB in {len(shards)} shards (bf16).")
    for i, group in enumerate(shards, 1):
        fname = f"model-{i:05d}-of-{len(shards):05d}.safetensors"
        tensors = {}
        for name in group:
            with safe_open(str(files_a[name]), framework="pt") as fa:
                ta = fa.get_tensor(name)
            if ta.is_floating_point():
                with safe_open(str(files_b[name]), framework="pt") as fb:
                    tb = fb.get_tensor(name).float()
                ta = ta.float()
                if ta.numel():
                    largest = max(largest, (ta - tb).abs().max().item())
                tensors[name] = ((1.0 - weight_b) * ta + weight_b * tb).to(torch.bfloat16).contiguous()
                del tb
            else:
                tensors[name] = ta.contiguous()
            del ta
            weight_map[name] = fname
            done += 1
        save_file(tensors, str(partial / fname), metadata={"format": "pt"})
        del tensors
        log(f"[{done * 100 // len(names):3d} %] {fname} written ({done}/{len(names)} tensors)")

    (partial / INDEX).write_text(json.dumps({"metadata": {"total_size": total}, "weight_map": weight_map}, indent=2), encoding="utf-8")
    for item in a.iterdir():
        if item.is_file() and item.suffix != ".safetensors" and item.name not in NOT_COPIED:
            shutil.copy2(item, partial / item.name)
    config_path = partial / "config.json"
    config = json.loads(config_path.read_text(encoding="utf-8")) if config_path.is_file() else {}
    config["_merge"] = {"a": a.name, "b": b.name, "weight_b": weight_b, "method": "(1 - weight_b) * A + weight_b * B, float32, saved bf16"}
    config_path.write_text(json.dumps(config, indent=2), encoding="utf-8")
    partial.rename(out)
    log(f"Done: {out} (largest difference between A and B: {largest:.3g}).")
    return {"tensors": len(names), "shards": len(shards), "bytes": total, "largest_difference": largest}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Merge two ACE-Step DiT checkpoints: (1 - w) * A + w * B.")
    parser.add_argument("--a", required=True, help="Model A: its config and code are copied (e.g. checkpoints/acestep-v15-xl-sft)")
    parser.add_argument("--b", required=True, help="Model B (e.g. checkpoints/acestep-v15-xl-turbo-bf16)")
    parser.add_argument("--out", required=True, help="New folder, which must not exist (e.g. checkpoints/acestep-v15-xl-merge-sft-turbo)")
    parser.add_argument("--weight-b", type=float, default=0.5, help="Share of B, between 0 and 1 (default 0.5)")
    args = parser.parse_args(argv)
    try:
        merge(args.a, args.b, args.out, args.weight_b)
    except MergeError as exc:
        print(f"Merge refused: {exc}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
