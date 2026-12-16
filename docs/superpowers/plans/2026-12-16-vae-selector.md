# VAE selector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** a VAE list (Official / ScragVAE) under the LM model in the Create panel, kept across restarts.
**Architecture:** the server keeps the choice in a file, starts the engine with it and sends it on every `/switch-model`; the client sends the choice with "Apply".
**Tech Stack:** Express/TS (Vitest), React 19/TS (Vitest).
**Spec:** `docs/superpowers/specs/2026-12-16-vae-selector-design.md`

## Global Constraints
- Variant ids exactly `official` and `scragvae` (engine `VAE_REGISTRY`); default `official`.
- No engine change. No commit hash in files. CHANGELOG under "### Project".

## Review Focus
- A DiT switch from the model menu (no `vae` in the body) keeps ScragVAE.
- An unknown `vae` in the body is refused (400) and nothing is saved.
- A failed switch does not save the new choice.
- An unreadable or garbage `engine-vae.txt` falls back to `official`.
- The page shows the VAE the engine actually has after a restart (`activeVae`).

### Task 1: server — keep, start with, switch
**Files:** create `app/server/src/services/vae-choice.ts` (+ test); modify `pipeline-manager.ts`, `routes/generate.ts` (+ tests).
**Interfaces — produces:** `VAE_VARIANTS = ['official','scragvae'] as const`; `type VaeVariant`; `isVaeVariant(v: unknown): v is VaeVariant`;
`readVaeChoice(file?: string): VaeVariant`; `saveVaeChoice(v: VaeVariant, file?: string): void`; `vaeChoiceFile(): string`.
`/model-status` → `activeVae: VaeVariant`; `/switch-model` body `vae?: VaeVariant`.
- [ ] Tests first: read default/garbage/kept, save; engine env carries `ACESTEP_VAE_CHECKPOINT`; switch-model sends component 50, refuses unknown, saves only on success. Run: RED.
- [ ] Implement. Run the server suite: GREEN.

### Task 2: client — list, apply, texts
**Files:** `services/lmSwitch.ts`, `components/useLmState.ts`, `components/LmSettings.tsx`, `components/CreatePanel.tsx`, `i18n/*.ts` (+ tests).
**Interfaces — consumes:** `activeVae` from `/model-status`; `vae` in the switch body.
- [ ] Tests first: `applyLmSettings` sends `vae`; `LmSettings` shows the list and calls `onVaeChange`; i18n keys in six languages. Run: RED.
- [ ] Implement. Run client suite, `tsc`, eslint: GREEN.
