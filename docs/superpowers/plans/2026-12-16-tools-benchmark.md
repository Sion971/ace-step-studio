# Tools Benchmark Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** a Benchmark tool in the Tools tab, compared with an imported ACE Music report and with past runs.
**Architecture:** a server runner (`services/benchmark.ts`) drives the engine client song by song and keeps runs and the reference in `data/benchmarks/`; `/api/benchmark` exposes it; the Tools tab gets a left column of tools and a `BenchmarkTool`.
**Tech Stack:** Express/TS + Vitest; React 19/TS + Vitest (happy-dom).
**Spec:** `docs/superpowers/specs/2026-12-16-tools-benchmark-design.md`

## Global Constraints
- Default songs: Flash suite v3 ids 01, 03, 07, 10 with seeds 20261128, 20261178, 20261229, 20261289.
- Reference fields read from the report: `suite.samples[]` (id, language, kind, seed, caption, lyrics) and
  `rows[0].samples[]` (id, audio_seconds, generation_seconds, first_pcm_seconds), `rows[0].memory.peak_device_used_mib`.
- Texts in en, fr, ja, ko, ru, zh; French says "vous".

## Review Focus
- An imported file that is not an ACE Music report (or a report with no rows) is refused with a message, and the kept reference stays.
- A song that fails (engine error, timeout) is recorded as failed and the run goes on; Stop ends after the song under way.
- A generation or a model switch sent during a run is refused (409) with its own message.
- A run while the engine is down or a training runs is refused.
- The engine's audio files of the run are removed; no song enters the library.

### Task 1: server runner, storage, routes, guard
**Files:** create `app/server/src/services/benchmark.ts`, `benchmark-suite.ts`, `routes/benchmark.ts` (+ tests); modify `middleware/training-busy.ts`, `index.ts`.
**Produces:** `GET /api/benchmark` → `{ status, reference, runs: RunSummary[], suite }`; `POST /api/benchmark/run` `{ songIds, settings, model, vae }`; `POST /api/benchmark/stop`; `POST /api/benchmark/reference` (report JSON); `GET /api/benchmark/runs/:id`.
- [ ] Tests first (parse reference, refuse bad file, run order and failure, stop, storage, guard). RED, then implement, GREEN.

### Task 2: client
**Files:** `components/ToolsPanel.tsx`, create `components/BenchmarkTool.tsx`, `utils/benchmarkSettings.ts`, `services/benchmarkApi.ts` (+ tests), `i18n/*.ts` (+ key test).
- [ ] Tests first (settings per model, tool column, table with reference gap, import error shown). RED, then implement, GREEN; tsc, eslint.
