# One Python environment - design

## Intent
The user wants the simplest install possible. Demucs went into the engine environment this morning (stem separation on the card). Only basic-pitch keeps the audio tools environment (`demucs-venv`, `.venv-demucs`: CPU PyTorch, Demucs again, basic-pitch). He chose on 13 Dec 2026 to move basic-pitch into the engine too and remove that environment.

## Checked on 13 Dec 2026
- The engine's exact versions (Python 3.12, `python-constraints.txt`, setuptools 84.2.1) plus basic-pitch's real imports resolve with no version change, on Windows and Linux. The additions are 23 packages, the same list on both (onnxruntime 74 MB and scikit-learn 34 MB are the big ones).
- With them, basic-pitch converts the test scale exactly (8 notes, 3.1 s), once resampy is patched.
- resampy 0.4.2 imports `pkg_resources` (gone since setuptools 82) for one call, `pkg_resources.resource_filename(__name__, fname)`. `importlib.resources.files(__package__).joinpath(fname)` does the same. This is the same kind of fix as `patch-pytorch-wavelets.py`. basic-pitch imports resampy at load time, but only uses it to sonify notes, which the Studio never does.

## Goals
- One Python environment: the engine's.
  - Installers add `audio-tools-requirements.txt` to the engine with `--no-deps`. It holds 23 pinned packages plus `basic-pitch==0.4.0`.
  - Step 7 patches resampy.
  - The audio tools step is removed, so there are 12 steps instead of 13.
- Once the engine imports both `demucs.api` and `basic_pitch.inference`, the installers delete the old environments (`demucs-venv`, `basic-pitch-venv`, `.venv-demucs`, `.venv-basicpitch`).
- After a plain `git pull`, the server tries the engine first, then the old environments while they exist.
  - `basic_pitch_convert.py` answers `code: "no-basic-pitch"` when it cannot import basic-pitch.
  - The server moves to the next Python on that code, or when the script gives no answer.
- Windows: the `main` group of `check-imports.py` also loads demucs, basic-pitch and their native modules. The Smart App Control wait of `install.bat` and `run.bat` then covers them.

## Non-goals
- No change to how the conversion or the separation themselves work.

## Approaches
1. **Everything in the engine; the audio tools environment removed.** *Chosen.*
2. basic-pitch in the engine, with the audio tools environment kept as a backup. Nothing gets lighter.
3. Keep two environments.

## Removed
`app/server/setup-demucs-venv.sh` and `app/server/audio-tools-requirements.txt`. The latter moves to the repository root with a new content.

## Risk
20 more packages in the pinned engine environment. All are pinned and installed with `--no-deps`, so nothing can move an engine version.
