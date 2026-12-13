# Demucs on the card - design

## Intent
Stem separation takes about a minute on the processor. The user wants it faster. On his RTX 5060 the same separation takes about 6 s on the card (13 Dec 2026, `essai-demucs-gpu.py`):
- 62.5 s → 5.7 s with 6 stems, 65.5 s → 5.7 s with 4 stems;
- at most 0.76 GB of card memory used.

He chose on 13 Dec 2026 to install Demucs in the engine's environment, which already has PyTorch with CUDA.

## What exists
- `routes/demucs.ts` runs `scripts/demucs_separate.py` with `config.demucs.pythonPath`, the audio tools environment (CPU PyTorch). The script always uses `device="cpu"`.
- The engine's environment is `config.pipeline.pythonPath` (`PYTHON_PATH`, set by run.sh and run.bat). It already has torch, numpy, einops, pyyaml, tqdm, safetensors and huggingface_hub. Demucs 4.1.0 also needs julius, lameenc and sphn (the essai borrowed only these from the audio tools environment).
- The job queue (`services/acestep.ts`, `processQueue`) already waits before each generation for an AI cover that uses the card (`waitForCoverBeforeGeneration`, through `busy()` / `whenIdle()`).
- In flux mode the engine keeps about 4.7 to 5 GB on the card once it is loaded. That leaves about 2.6 GB, and only about 0.5 GB during a generation.

## Goals
- A separation runs on the card when it can, and on the processor otherwise, with the same stems.
- The card is used only when:
  - it is an NVIDIA card (`torch.version.cuda`);
  - at least 1.5 GB is free;
  - no generation is queued or running.
- If the card cannot be used after all (too little free memory, a card error, out of memory partway), the separation is redone on the processor, without an error, in a fresh process (reading the free memory opens a session on the card that stays until the process exits; found by the final review).
- A generation that is queued while a separation uses the card waits for it (up to 2 minutes), like it waits for an AI cover.
- After a plain `git pull`, before the engine's environment has Demucs, separation works as today, through the audio tools environment.

## Non-goals
- AMD, Intel and processor-only installs: no change, they stay on the processor.
- basic-pitch stays in the audio tools environment.
- Demucs stays in the audio tools environment too, as the fallback.
- No change to the stems window.

## Anti-goals
- A generation failing with "out of memory" because a separation took the card.

## Approaches
1. **Demucs in the engine's environment, installed with `--no-deps` together with julius, lameenc and sphn.** *Chosen.*
2. CUDA PyTorch in the audio tools environment: about 2.5 GB more to download on each OS.
3. Run Demucs with the engine's Python, borrowing the packages of the other environment (as in the essai): fragile across updates.

## Design
- **Installers.** After Whisper, `install.sh` and `install.bat` run `uv pip install --no-deps "demucs==4.1.0" "julius==0.2.8" "lameenc==1.9.0" "sphn==0.2.1"` into `.venv`. This step does not block the install: a failure only means separation stays on the processor.
- **The separation script** (`demucs_separate.py`):
  - **Import failure.** If torch or Demucs cannot be imported (missing, or refused by Smart App Control), it answers the JSON `{"success": false, "code": "no-demucs"}`.
  - **Choosing the device.** `DEMUCS_DEVICE=cpu` forces the processor. Otherwise it uses `cuda` when the card is NVIDIA and at least 1.5 GB is free.
  - **Device line.** Before separating, it prints `[demucs] Appareil : cuda (...)` or `[demucs] Appareil : cpu (...)`.
  - **Card touched but unusable.** Too little free memory, an error reading it, or any failure while separating on the card: it answers `{"success": false, "code": "retry-cpu"}`, and the server reruns it with `DEMUCS_DEVICE=cpu` in a new process. The `cpu` device line is only printed by a process that never touched the card.
  - **Result.** The JSON also gives `device`.
- **Server.**
  - `demucsPythons(engine, tools, exists)` lists the engine's Python first, then the audio tools one (each only if it exists, with no duplicates). `separateWithFallback` reruns the same Python on the processor on `retry-cpu`, and moves on to the next Python on `no-demucs` or `no-output` (the script ended without its JSON line).
  - `runDemucsScript` (in `stem-card.ts`, spawn passed in for the tests) runs the script once and lets the card go on every path.
  - The route passes `DEMUCS_DEVICE=cpu` when a generation is queued or running (`generationActive()` from `acestep.ts`). Otherwise it passes the user's `DEMUCS_DEVICE`, or `auto`.
  - A `CardUse` (`busy()` / `whenIdle()`) counts as busy from the start of the separation until the script prints its `cpu` device line or ends. This covers the seconds before the script has chosen its device.
  - `processQueue` waits for it before each generation (`waitForStemsBeforeGeneration`, 2 minutes at most).
- **Docs:** README, troubleshooting §68, CHANGELOG.

## Known limits
- A generation started from outside the Studio's queue (the engine's own Gradio page) is not held back. The script's fallback to the processor protects the separation, but not that generation.
- An AI cover in progress or a LoRA training run does not count as a generation.

## Left to the builder
Wording of the log lines, file layout of the server pieces.
