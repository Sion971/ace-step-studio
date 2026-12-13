# Demucs on the card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stem separation uses the NVIDIA card when it is free, with the processor as fallback, and never makes a generation run out of memory.

**Architecture:** Demucs is installed in the engine's environment. The separation script picks its device. The server tries the engine's Python first and the audio tools Python second, and makes the generation queue wait while a separation holds the card.

**Tech Stack:** Python 3.12, TypeScript (Express, Vitest), bash, Windows batch.

**Spec:** `docs/superpowers/specs/2026-12-13-demucs-on-the-card-design.md`

## Global Constraints
- Engine environment packages, installed with `--no-deps`: `demucs==4.1.0`, `julius==0.2.8`, `lameenc==1.9.0`, `sphn==0.2.1`.
- The card is used only if `torch.version.cuda` is set, at least 1.5 GiB is free, and `DEMUCS_DEVICE` is not `cpu`.
- The script prints the device lines `[demucs] Appareil : cuda` and `[demucs] Appareil : cpu`. When it cannot import torch or Demucs, its JSON has `"code": "no-demucs"`.
- A queued generation waits at most 2 minutes for a separation on the card.

## Review Focus
- An engine environment without Demucs (a `git pull` with no reinstall) must fall back to the audio tools environment.
- If the card runs out of memory partway through, the separation must be redone on the processor, and `CardUse` must be released.
- If a generation is queued when a separation starts, the separation must run on the processor.
- A script that crashes or times out must still release `CardUse`.
- On ROCm and XPU, the separation must run on the processor.

---

### Task 1: The script picks its device
**Files:**
- Modify: `app/server/scripts/demucs_separate.py`
- Create: `app/server/scripts/demucs_separate_test.py`

**Interfaces:**
- Produces:
  - `pick_device(torch, env) -> tuple[str, str]`, returning (device, reason);
  - `is_out_of_memory(exc) -> bool`;
  - `separate(separator_cls, model, input_path, device, torch, log) -> tuple[dict, str]`, returning (stems, device used).

- [ ] Write the tests with fakes:
  - env `cpu` gives `cpu`;
  - no CUDA gives `cpu`;
  - ROCm (`version.cuda` None) gives `cpu`;
  - 1.0 GiB free gives `cpu`;
  - 2.0 GiB free gives `cuda`;
  - an OOM on cuda reruns on cpu, logs the cpu line and empties the cache;
  - a subprocess run with no torch importable answers `code` `no-demucs`.
- [ ] Watch them fail (RED), implement, then watch them pass (GREEN).

### Task 2: The server
**Files:**
- Create: `app/server/src/services/stem-card.ts` and its test
- Modify:
  - `app/server/src/routes/demucs.ts`;
  - `app/server/src/services/acestep.ts`, which exports `generationActive()` and waits in `processQueue`.

**Interfaces:**
- Produces:
  - `class CardUse { begin(): void; end(): void; busy(): boolean; whenIdle(maxMs: number): Promise<boolean> }`, and `stemCard`;
  - `waitForStemsBeforeGeneration(card, maxMs = 120_000)`;
  - `demucsPythons(engine, tools, exists): string[]`;
  - `separateWithFallback(pythons, run): Promise<SeparateResult>`;
  - `deviceLine(text): 'cuda' | 'cpu' | null`.

- [ ] Write the tests:
  - CardUse counting and `whenIdle`, with fake timers;
  - waiting returns immediately when idle;
  - `demucsPythons` order and duplicates;
  - `separateWithFallback` moves on only on `no-demucs`;
  - `deviceLine` parsing.
- [ ] RED, then implement, then GREEN. Then wire it into the route and the queue, and run `tsc`.

### Task 3: Installers
**Files:** `install.sh`, `install.bat`, `audio_tools_install_test.py`
- [ ] Write the test: both installers install the four pinned packages with `--no-deps` into the main environment, after Whisper.
- [ ] RED, then change the installers, then GREEN.

### Task 4: Docs and full suites
- README, troubleshooting §68, CHANGELOG.
- Run the Python suites, Vitest, `tsc` and lint.
