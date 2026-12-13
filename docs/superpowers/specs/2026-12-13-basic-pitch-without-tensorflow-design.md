# basic-pitch without TensorFlow - design

## Intent
The user wants a lighter install. Today the Studio has three Python environments: the engine, basic-pitch (MIDI conversion) and Demucs (stem separation). The basic-pitch one needs TensorFlow, so it needs Python 3.11, which means the deadsnakes PPA under apt. He approved this approach on 13 Dec 2026.

## What exists
- `basic-pitch[onnx]==0.4.0` declares `tensorflow<2.15.1` for Python 3.11 and later, even with the `[onnx]` extra. TensorFlow has no Python 3.12 wheel in that range, hence Python 3.11.
- The code imports TensorFlow, CoreML, TFLite and ONNX Runtime each inside `try`. When TensorFlow is installed, basic-pitch picks it before ONNX, so the Studio runs the TensorFlow model today. The ONNX file (`saved_models/icassp_2022/nmp.onnx`) is the same model.
- Demucs has its own venv, also on Python 3.11 (`setup-demucs-venv.sh`, `install.bat` step 14).
- A browser version (TensorFlow.js) was tried and dropped: WebGL failed on this machine and the CPU fallback took more than 50 minutes for 19 seconds (note in `routes/midi.ts`).

## Checked on 13 Dec 2026
- basic-pitch 0.4.0 installed with `--no-deps` on Python 3.12, with onnxruntime, librosa, pretty_midi, resampy<0.4.3, mir_eval, scipy and setuptools<81 (resampy imports `pkg_resources`). It found the exact 8 notes of a C major scale in 1.2 s.
- Same result next to Demucs's pins (numpy 2.4.6).
- `uv pip compile` resolves torch 2.14.1, demucs 4.1.0, numpy 2.4.6 and the basic-pitch dependencies together for Python 3.12 on Windows and Linux.

## Goals
- basic-pitch moves into the Demucs environment, with no TensorFlow.
- That environment uses Python 3.12, created by uv, on Linux and Windows.
- No more Python 3.11 and no more deadsnakes in the Studio's own installers.
- The installers go from 14 steps to 13.
- Nothing changes in the app: same route, same script, same settings.

## Non-goals
- No change to the conversion settings or to the piano roll.
- Demucs stays on the CPU. Moving it to the GPU is the next, separate step.

## Anti-goals
- Breaking MIDI conversion for someone who updates with `git pull` and does not rerun the installer.

## Approaches
1. **basic-pitch without TensorFlow, inside the Demucs environment, on Python 3.12.** Two environments, no TensorFlow, no Python 3.11. *Chosen.*
2. basic-pitch without TensorFlow, still in its own environment. Python 3.11 stays because of Demucs, so the gain is small.
3. Browser again, with ONNX Runtime Web. The post-processing would have to be rewritten in TypeScript, and the first browser attempt failed on this machine.

## Design
- **One list of packages.** `app/server/audio-tools-requirements.txt` holds the shared pins: demucs, numpy, and basic-pitch's real dependencies. basic-pitch itself goes in with `--no-deps`. Both installers read this list. torch is pinned in each installer, because the Linux one takes the CPU build from the PyTorch index.
- **Linux.**
  - `setup-demucs-venv.sh` creates `demucs-venv` with `uv venv --python 3.12`.
  - It installs torch and torchaudio from the CPU index, then the list, then basic-pitch with `--no-deps`.
  - It checks both imports.
- **Windows.** `install.bat` step 13 does the same for `.venv-demucs`.
- **Reuse test.** An existing environment is kept only if `demucs.api` and `basic_pitch.inference` both import. An old Python 3.11 Demucs environment has no basic-pitch, so it is rebuilt.
- **Old environment.** Once the new one works, the installers delete `app/server/basic-pitch-venv` (Linux) or `.venv-basicpitch` (Windows).
- **After a plain `git pull`.**
  - The server still uses the old basic-pitch environment if it is there; otherwise it uses the Demucs one.
  - `config/index.ts` does this on Linux, `run.bat` on Windows.
  - `BASIC_PITCH_PYTHON_PATH` still wins.
- **Windows Smart App Control check.** The `demucs` group of `check-imports.py` also loads onnxruntime, numba, resampy and `basic_pitch.inference`.
- **Removed:** `app/server/setup-basic-pitch-venv.sh`, and the Python 3.11 / deadsnakes block of `install.sh`.
- **Docs:** README install steps, a troubleshooting entry, CHANGELOG.

## Left to the builder
Wording of the installer messages, and exact pins of the indirect packages (only direct ones are pinned, as today).
