"""Saves a model file under its name only once it is whole: a cut one (Stop, Studio closed, disk full) leaves nothing behind."""
import os
from pathlib import Path


def save_whole(save_file, tensors, path, metadata):
    path = Path(path)
    part = path.with_name(path.name + ".part")
    try:
        save_file(tensors, str(part), metadata=metadata)
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)
