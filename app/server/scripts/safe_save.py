"""Gives a model file, and a model folder, its name only once it is whole: a cut one (Stop, Studio closed, disk full) leaves nothing behind."""
import os
import re
import shutil
import signal
import sys
from contextlib import contextmanager
from pathlib import Path

# Stop sends SIGTERM, which ends Python at once: the "finally" below would not run and what is half written, several GB, would stay.
signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))


def save_whole(save_file, tensors, path, metadata):
    path = Path(path)
    part = path.with_name(path.name + ".part")
    try:
        save_file(tensors, str(part), metadata=metadata)
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)


@contextmanager
def whole_folder(out):
    """The folder to write in, "<out>.partial", which becomes `out` at the end. A model already there is not touched before."""
    out = Path(out).resolve()
    part = out.with_name(out.name + ".partial")
    if part.exists():  # the computer was switched off, or Windows ended the tool
        shutil.rmtree(part)
    part.mkdir(parents=True)
    try:
        yield part
        stop = signal.signal(signal.SIGTERM, signal.SIG_IGN)  # only renames are left: no stopping between two of them
        try:
            if out.exists():
                move_into(part, out)
            else:
                part.rename(out)
        finally:
            signal.signal(signal.SIGTERM, stop)
    finally:
        shutil.rmtree(part, ignore_errors=True)


def move_into(part, out):
    """The files of `part` replace those of `out`; what else is in there stays, but for the weights of the former model (model.safetensors,
    its pieces and their index): a "model-fp32.safetensors" put there by hand is not one of them."""
    files = [p.relative_to(part) for p in part.rglob("*") if p.is_file()]
    for file in files:
        (out / file).parent.mkdir(parents=True, exist_ok=True)
        os.replace(part / file, out / file)
    for former in list(out.iterdir()):
        if re.fullmatch(r"model(-\d+-of-\d+)?\.safetensors(\.index\.json)?", former.name) and former.relative_to(out) not in files:
            former.unlink()
