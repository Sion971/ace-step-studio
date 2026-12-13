# One Python environment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Demucs and basic-pitch both run from the engine environment. The audio tools environment is gone.

**Spec:** `docs/superpowers/specs/2026-12-13-one-python-environment-design.md`

## Global Constraints
- `audio-tools-requirements.txt` (repository root) is installed with `--no-deps`.
- The installers have 12 steps.
- Old environments are removed only after the engine imports both tools.
- After `git pull` alone, separation and MIDI conversion keep working.

## Review Focus
- An engine without basic-pitch (`git pull`, no reinstall) must fall back to the old environment.
- `patch-resampy.py` must be idempotent, find resampy without importing it, and leave the file alone when it is already patched or the version differs.
- An install where the engine cannot import the tools must keep the old environments.
- On Windows, the native modules must be in the Smart App Control wait.

### Task 1: Python scripts
- `basic_pitch_convert.py` answers the `no-basic-pitch` code.
- New `patch-resampy.py` with its test `patch_resampy_test.py`.

### Task 2: Server
- `basicPitchPythons(serverDir, engine, env, exists)` returns the order: engine, env, `basic-pitch-venv`, `demucs-venv`.
- `convertWithFallback(pythons, run)` moves on for `no-basic-pitch` or `no-output`.
- `midi.ts` uses them.

### Task 3: Installers and launchers
- `install.sh`, `install.bat`, `run.bat`, `check-imports.py`.
- Tests: `audio_tools_install_test.py`, rewritten.

### Task 4: Docs and full suites
