# basic-pitch without TensorFlow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** basic-pitch runs from the Demucs environment on Python 3.12, without TensorFlow, Python 3.11 or deadsnakes.

**Architecture:** One shared package list (`app/server/audio-tools-requirements.txt`), read by `setup-demucs-venv.sh` (Linux) and `install.bat` (Windows). The server picks the old basic-pitch environment while it still exists, otherwise the Demucs one.

**Tech Stack:** bash, Windows batch, uv, Python unittest, TypeScript (Vitest).

**Spec:** `docs/superpowers/specs/2026-12-13-basic-pitch-without-tensorflow-design.md`

## Global Constraints
- Python 3.12 for the audio tools environment, created with `uv venv --python 3.12`.
- Direct pins:
  - `torch==2.14.1` (`torchaudio==2.11.0` on Linux, from `https://download.pytorch.org/whl/cpu`);
  - `demucs==4.1.0`, `numpy==2.4.6`;
  - `basic-pitch==0.4.0` with `--no-deps`;
  - `onnxruntime==1.32.0`, `librosa==1.0.1`, `pretty_midi==0.2.11.post0`, `resampy==0.4.2`, `mir_eval==0.8.2`, `scipy==1.18.1`;
  - `setuptools<81`.
- No `python3.11`, `deadsnakes` or `tensorflow` in `install.sh`, `install.bat` or `app/server/setup-demucs-venv.sh`.
- Installers number their steps out of 13.
- `BASIC_PITCH_PYTHON_PATH` keeps priority.

## Review Focus
- An old Python 3.11 `demucs-venv` with no basic-pitch must be rebuilt, not kept.
- A user who only runs `git pull` keeps working MIDI conversion (old environment still used).
- The old environment is deleted only after the new one imports basic-pitch.
- Windows Smart App Control retry covers the basic-pitch native modules in `.venv-demucs`.
- `setup-demucs-venv.sh` run alone (outside install.sh) still works and stays interactive about an existing folder.

---

### Task 1: Server picks the right Python for basic-pitch

**Files:**
- Create: `app/server/src/config/basicPitchPython.ts`, `app/server/src/config/basicPitchPython.test.ts`
- Modify: `app/server/src/config/index.ts`, `app/server/src/routes/midi.ts` (error message names `install.sh` / `setup-demucs-venv.sh`)

**Interfaces:**
- Produces: `basicPitchPython(serverDir: string, env: string | undefined, exists: (p: string) => boolean): string`

- [ ] Test: env set → env; `<serverDir>/basic-pitch-venv/bin/python3` exists → it; otherwise `<serverDir>/demucs-venv/bin/python3`. RED, then implement, GREEN.
- [ ] `config.basicPitch.pythonPath` uses it with `path.join(__dirname, '../..')`.

### Task 2: Linux installer

**Files:**
- Create: `app/server/audio-tools-requirements.txt`, `audio_tools_install_test.py`
- Modify: `app/server/setup-demucs-venv.sh`, `install.sh`, `python_constraints_test.py` (`[13/14]` → `[13/13]`)
- Delete: `app/server/setup-basic-pitch-venv.sh`

- [ ] Test (text checks): no forbidden words; the setup script uses `uv venv --python 3.12`, the requirements file, and `basic-pitch==0.4.0` with `--no-deps`; install.sh reuse check imports both `demucs.api` and `basic_pitch.inference`; `rm -rf app/server/basic-pitch-venv` comes after the setup script call; every step label is `/13]`; `setup-basic-pitch-venv.sh` is gone. RED, then change, GREEN.
- [ ] Real run of `setup-demucs-venv.sh` in a scratch copy, then `basic_pitch_convert.py` on a test scale.

### Task 3: Windows installer and launcher

**Files:**
- Modify: `install.bat`, `run.bat`, `check-imports.py`, `audio_tools_install_test.py`

- [ ] Test: install.bat reads the requirements file, `--no-deps` basic-pitch, reuse check on both imports, `uv venv --python 3.12 .venv-demucs`, removes `.venv-basicpitch` after success, steps `/13]`; run.bat sets `BASIC_PITCH_PYTHON_PATH` to `.venv-basicpitch` only if it exists, else `.venv-demucs`; check-imports `demucs` group includes `basic_pitch.inference` and `onnxruntime`. RED, then change, GREEN.

### Task 4: Docs
- README install steps (both OS lists), `docs/troubleshooting/installation.md` entry, CHANGELOG "### Project" entry, comments in `basic_pitch_convert.py` and `routes/midi.ts`.
- Full suites: `python3 -m unittest`, client and server Vitest, `tsc`.
