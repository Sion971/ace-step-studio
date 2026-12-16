# Benchmark in the Tools tab — design

## Intent
See at a glance whether a change of the Studio (model, VAE, mode, a patch) makes it faster or slower, with an
ACE Music (Flash) report kept as a fixed reference. It replaces the manual `bench-studio.py`.

## Goals
- Tools tab: the tool list becomes a column on the left (BF16 converter, model merger, LoRA bake, Benchmark); the chosen
  tool takes the rest of the width.
- Benchmark: the card and the model in use; the songs of the Flash suite (the 4 references, all ticked); Run and Stop;
  progress; one row per song as it ends (length, time, speed ×real time, peak card memory); the mean.
- Import an ACE Music report (`acemusic-profile-*.json`): kept by the Studio as the reference; its suite gives the songs
  and seeds; its numbers show next to the Studio's, with the gap.
- Every run is kept (date, model, VAE, settings, card); "Compare with" puts a past run (or the reference) next to the
  latest; each run downloads as JSON.
- While a benchmark runs, generations and model switches wait (409, like during a training).

## Non-goals
- No first-audio time for the Studio (it delivers the whole song; Flash streams).
- No song kept in the library; the engine's audio files are removed.
- Not a quality test.

## Decisions
- Songs: the suite of the imported reference; without one, the 4 Flash v3 songs embedded in the server
  (ids 01 en, 03 zh, 07 fr, 10 instrumental; same seeds and texts).
- Settings: the model in use with the Create panel's defaults for it (turbo: 8 steps, guidance 0 → engine 1, shift 3,
  no ADG; others: MODEL_INFO steps/guidance or 50, shift 1, ADG), thinking on, duration chosen by the LM, FLAC.
  The client builds them (it owns MODEL_INFO) and sends them; the server records them in the run.
- Peak card memory: nvidia-smi sampled every 2 s during each song (whole device, like Flash); absent without nvidia-smi.
- Storage: `data/benchmarks/` next to the database: `reference.json` (the report as imported), `run-<time>.json`.

## Approaches considered
1. Server-side runner calling the engine client directly (chosen): survives a tab change, no library songs, one place.
2. Client loop over `/api/generate`: stops when the page closes, fills the library.
3. Keep the Python script: not in the interface.
