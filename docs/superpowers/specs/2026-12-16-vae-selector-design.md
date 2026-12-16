# VAE selector in the Create panel — design

## Intent
Let the user pick the audio decoder (VAE): the official one, or ScragVAE, a community fine-tune of its decoder
(MIT, `scragnog/Ace-Step-1.5-ScragVAE`). The measurements on one instrumental (same seed) show a slightly brighter top end
(about +2 dB from 8 to 16 kHz) and a slightly wider stereo image, with no defect. No listening test yet: the official VAE
stays the default.

## Goals
- A "VAE" list under "LM model" in the Create panel's settings (`LmSettings.tsx`): Official (default), ScragVAE.
- Applied with the existing "Apply" button (same service reload as the LM).
- The choice survives a restart of the Studio.
- Texts in the six languages.

## Non-goals
- No other VAE (DreamVAE...), no custom path.
- No change of the VAE per generation (it needs a service reload).
- No encoder handling: `compare-vae-encoder.py` (run once by the user) says whether ScragVAE changed the encoder. If it did,
  a follow-up keeps the official VAE for encoding.

## Anti-goals
- Switching the DiT, the LM or a LoRA must never silently put the VAE back to official.

## How
- The engine already knows both (`VAE_REGISTRY`, `DEFAULT_VAE_VARIANT = "official"`), downloads ScragVAE to
  `checkpoints/scragvae` on first use, reads `ACESTEP_VAE_CHECKPOINT` at start, and its init takes a "VAE" component
  (id 50 in `gradio-client.ts`). No engine change.
- Server: the choice is kept in `data/engine-vae.txt` (next to the database). The engine is started with
  `ACESTEP_VAE_CHECKPOINT` set to it. `/switch-model` takes an optional `vae` (validated: `official` or `scragvae`) and
  always sends component 50 = the requested or kept VAE, so other switches keep it. Saved after a successful switch only.
  `/model-status` returns `activeVae`.
- Client: `applyLmSettings` sends `vae`; `useLmState` holds the choice and syncs it from `activeVae`.

## Approaches considered
1. Server keeps the choice, engine started with it (chosen): survives restarts, one source of truth.
2. Client localStorage only, re-applied at load: a reload of the service at every page load, slow.
3. Write `ACESTEP_VAE_CHECKPOINT` into the user's `.env`: touches a file the user edits by hand.

## Left to the builder
Wording of the hint line; where exactly the list sits in `LmSettings`.
