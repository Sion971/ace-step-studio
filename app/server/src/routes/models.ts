// routes/models.ts: the models under /api/generate, which one runs, the list, a change, a download.
import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { blockWhileTraining } from '../middleware/training-busy.js';
import { DEFAULT_DIT_MODEL } from '../../../shared/models.js';
import { engineFetch } from '../services/engine-door.js';
import { listModels } from '../services/installed-models.js';
import { isGenerationInProgress, loaded, setGenerationInProgress, startupModels } from '../services/loaded-models.js';
import { modelDownloads } from '../services/model-download-jobs.js';
import { runModelDownload } from '../services/model-download-run.js';
import { isDownloadableModel, isLmModel } from '../services/model-downloads.js';
import { noteQuantizationSwitch, quantizationForModel } from '../services/quantization-switch.js';
import { isVaeVariant, readVaeChoice, saveVaeChoice } from '../services/vae-choice.js';

const router = Router();

// Model loading status (real-time)
let modelLoadingStatus: { state: string; model: string; progress?: string } = {
  state: 'ready',
  model: DEFAULT_DIT_MODEL,
};

// How the engine saves the card's memory, as its /health says.
let activeOffloadToCpu: boolean = false;
let activeChunkedFfn: number = 2;
let activePinnedMemory: boolean = false;

router.get('/model-status', async (_req, res: Response) => {
  // Check real Gradio health (includes LM info)
  let gradioAlive = false;
  try {
    const r = await engineFetch('/health', { signal: AbortSignal.timeout(2000) });
    if (r.ok) {
      gradioAlive = true;
      const health = await r.json() as any;
      const data = health?.data || health;
      // Sync model info from Gradio on every poll
      // null: none, unless one is being loaded.
      const isLoading = ['loading', 'unloading'].includes(modelLoadingStatus.state);
      if (data.dit_model) loaded.dit = data.dit_model;
      else if (data.dit_model === null && !isLoading) loaded.dit = '';
      // Back from a crash: the page follows the engine on "ready" only, and kept showing the model from before.
      if (data.dit_model && modelLoadingStatus.state === 'idle') modelLoadingStatus = { state: 'ready', model: data.dit_model };
      if (data.lm_model) loaded.lm = data.lm_model;
      else if (data.lm_model === null && !isLoading) loaded.lm = '';
      if (data.lm_backend) loaded.lmBackend = data.lm_backend;
      // VRAM optimization flags
      if (data.offload_to_cpu !== undefined) activeOffloadToCpu = data.offload_to_cpu;
      if (data.chunked_ffn !== undefined) activeChunkedFfn = data.chunked_ffn;
      if (data.pinned_memory !== undefined) activePinnedMemory = data.pinned_memory;
    }
  } catch {}

  res.json({
    ...modelLoadingStatus,
    connected: gradioAlive,
    // Without it the page said "starting" for ever once the restarts were used up.
    ...(gradioAlive || !engineStop() ? {} : { stopped: engineStop() }),
    activeModel: loaded.dit,
    activeLmModel: loaded.lm,
    activeLmBackend: loaded.lmBackend,
    activeVae: readVaeChoice(),
    offloadToCpu: activeOffloadToCpu,
    chunkedFfn: activeChunkedFfn,
    pinnedMemory: activePinnedMemory,
  });
});

// Reset model state when pipeline restarts after crash
// Only reset variables — do NOT call switch-model here,
// Gradio isn't ready yet. The next health poll will reconnect automatically.
let engineStop: () => 'failed' | 'training' | null = () => null;
import('../services/pipeline-manager.js').then(({ pipelineManager }) => {
  engineStop = () => pipelineManager.stoppedFor();
  pipelineManager.onRestart(() => {
    console.log('[Model] Pipeline restarted — resetting model state to defaults');
    Object.assign(loaded, startupModels());
    modelLoadingStatus = { state: 'idle', model: '' };
    setGenerationInProgress(false);
  });
}).catch(() => {});

/** Why the language model did not load, from the engine's status; null when it did, or was not asked for. The engine goes on without it. */
const lmFailure = (status: string): string | null => {
  const reason = /^❌ *(.+)$/m.exec(status)?.[1];
  return !reason || status.includes('✅ 5Hz LM') ? null : reason.replace(/^Error initializing 5Hz LM: */, '');
};

// Hot-swap the model in the engine, POST /v1/studio/service (no process restart)
router.post('/switch-model', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  const { model, lmModel, lmBackend, vae } = req.body;
  if (!model) {
    res.status(400).json({ error: 'model required' });
    return;
  }
  // Checked before anything stops: a name that is no text broke the route off after it had paused the watch of the engine.
  const isKnown = typeof model === 'string' && (model === loaded.dit || listModels(null).models.some((m) => m.name === model));
  const unknown = !isKnown ? model : lmModel && lmModel !== loaded.lm && !(typeof lmModel === 'string' && isLmModel(lmModel)) ? lmModel : null;
  if (unknown !== null) {
    res.status(400).json({ error: `Unknown model: ${String(unknown)}` });
    return;
  }
  if (lmBackend && !['pt', 'vllm', 'mlx'].includes(lmBackend)) {
    res.status(400).json({ error: `Unknown LM backend: ${String(lmBackend)}` });
    return;
  }
  if (vae !== undefined && !isVaeVariant(vae)) {
    res.status(400).json({ error: `Unknown VAE: ${String(vae)}` });
    return;
  }
  // The VAE goes with every switch: the requested one, or the one kept, so a DiT, LM or LoRA switch never puts it back.
  const wantedVae = vae ?? readVaeChoice();

  const { reloadEngine } = await import('../services/engine-service.js');
  const { pipelineManager } = await import('../services/pipeline-manager.js');

  // Wait for active generation to finish before switching model
  // CUDA graph capture during generation = instant crash
  if (isGenerationInProgress()) {
    console.log('[Model] Waiting for active generation to finish before switching...');
    const maxWait = 600_000; // 10 min max
    const start = Date.now();
    while (isGenerationInProgress() && Date.now() - start < maxWait) {
      await new Promise(r => setTimeout(r, 500));
    }
    if (isGenerationInProgress()) {
      res.status(503).json({ error: 'Generation still in progress after timeout' });
      return;
    }
    console.log('[Model] Generation finished, proceeding with switch');
  }

  // Pause health checks during model switch to prevent zombie kill
  pipelineManager.pauseHealthCheck();
  // Generations sent meanwhile wait for the new model (services/model-switch.ts).
  const { beginModelSwitch } = await import('../services/model-switch.js');
  const endModelSwitch = beginModelSwitch();

  // Check if DiT is actually changing
  const ditBasename = (n: string) => n.replace(/^.*\//, '').replace(/[\\/]+$/, '');
  const ditChanging = ditBasename(model) !== ditBasename(loaded.dit);

  if (ditChanging) {
    modelLoadingStatus = { state: 'unloading', model: loaded.dit };
    console.log(`[Model] Unloading current DiT: ${loaded.dit}`);
    await new Promise(r => setTimeout(r, 500));
  }

  modelLoadingStatus = { state: 'loading', model };
  if (ditChanging) {
    console.log(`[Model] Switching DiT to: ${model}${lmModel ? `, LM to: ${lmModel}` : ''}`);
  } else {
    console.log(`[Model] Reloading LM: ${lmModel || 'default'}${lmBackend ? ` (${lmBackend})` : ''}`);
  }

  try {
    // Only what changes: the engine keeps the rest as it runs (the quantization, the language model).
    const quantization = quantizationForModel(model);
    const statusMessage = await reloadEngine({
      config_path: model,
      ...(lmModel ? { init_llm: true, lm_model_path: lmModel } : {}),
      ...(lmBackend ? { backend: lmBackend } : {}),
      ...quantization,
      vae_checkpoint: wantedVae, // the engine downloads ScragVAE on first use
    });
    if (quantization.quantization) {
      noteQuantizationSwitch(true);
      console.log(`[Model] INT8 quantization on again: ${model} does not fit this card without it`);
    }
    if (vae) saveVaeChoice(vae);
    const lmError = lmFailure(statusMessage);

    loaded.dit = model;
    if (lmError) {
      // The former one when it was refused before that one left, else none.
      console.error(`[Model] The language model did not load: ${lmError}`);
      const health = await engineFetch('/health', { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null) as { data?: { lm_model?: string | null } } | null;
      if (health?.data) loaded.lm = health.data.lm_model ?? '';
    } else if (lmModel) loaded.lm = lmModel;
    if (lmBackend && !lmError) loaded.lmBackend = lmBackend;
    console.log(`[Model] Active: DiT=${loaded.dit}, LM=${loaded.lm} (${loaded.lmBackend})`);
    modelLoadingStatus = { state: 'ready', model };

    console.log(`[Model] Switched to ${model} successfully (in-process, no restart)`);
    console.log(`[Model] Status: ${statusMessage}`);
    // The reload dropped the engine's LoRA: put it back (same DiT) or forget it (another DiT), so that no song comes out
    // without a LoRA the interface still shows as loaded.
    const { reapplyLoraAfterReload } = await import('../services/lora-state.js');
    const lora = await reapplyLoraAfterReload(ditChanging);
    pipelineManager.resumeHealthCheck();
    if (lmError && lmModel) {
      const rest = ditChanging ? ` (${model} is loaded)` : '';
      res.status(500).json({ error: `${lmModel} did not load: ${lmError}${rest}`, lora });
      return;
    }
    res.json({ success: true, model, result: statusMessage, lora, ...(lmError ? { lmError } : {}) });
  } catch (error: any) {
    console.error(`[Model] Switch failed:`, error);
    modelLoadingStatus = { state: 'error', model: error.message };
    // What the engine runs now: nothing when the model did not load (the former one had left), the former one when it refused before.
    try {
      const health = await (await engineFetch('/health', { signal: AbortSignal.timeout(5000) })).json() as { data?: { dit_model?: string | null } };
      if (health.data?.dit_model !== undefined) loaded.dit = health.data.dit_model ?? '';
      if (health.data?.dit_model) modelLoadingStatus = { state: 'ready', model: loaded.dit };
    } catch { /* no answer: the state shown says so */ }
    pipelineManager.resumeHealthCheck();
    res.status(500).json({ error: `Model switch failed: ${error.message}` });
  } finally {
    endModelSwitch();
  }
});

// The downloads under way (model menu), with the last percentage seen: a page that comes back shows them again.
router.get('/download-status', (_req, res: Response) => {
  res.json({ downloads: modelDownloads.running() });
});

// Download model with SSE progress. The download belongs to the server (services/model-download-jobs.ts): one per model,
// a second request follows the one under way, and a request that ends (tab change, reload, closed page) no longer
// stops it.
router.get('/download-model', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const model = req.query.model as string;
  if (!model) {
    res.status(400).json({ error: 'model parameter required' });
    return;
  }

  if (!isDownloadableModel(model)) {
    res.status(400).json({ error: `Unknown model: ${model}` });
    return;
  }

  // SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const stopFollowing = modelDownloads.follow(model, runModelDownload, (event) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    if (event.status === 'done' || event.status === 'error') res.end();
  });
  req.on('close', stopFollowing);
});

router.get('/models', async (_req, res: Response) => {
  try {
    // Query Gradio /v1/models to get the currently loaded/active model
    let activeModel: string | null = null;
    try {
      const apiRes = await engineFetch('/v1/models');
      if (apiRes.ok) {
        const data = await apiRes.json() as any;
        const gradioModels = data?.data?.models || data?.models || [];
        if (gradioModels.length > 0) {
          activeModel = gradioModels[0]?.name || null;
        }
      }
    } catch {
      // Gradio API unavailable
    }

    res.json(listModels(activeModel));
  } catch (error) {
    console.error('Models error:', error);
    res.status(500).json({ error: (error as Error).message });
  }
});

export default router;
