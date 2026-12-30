// routes/benchmark.ts
//
// The Tools tab's benchmark (services/benchmark.ts): its state, a run, its stop, the ACE Music report kept as the reference,
// and a past run. The run plays the songs with the model the engine has and the settings the page built for it
// (utils/benchmarkSettings.ts); a page that built them for another model is refused, so that a run never mixes the two.
import { loaded } from '../services/loaded-models.js';
import express, { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { trainingRunner } from '../services/training-runner.js';
import { benchmarkRunner } from '../services/benchmark-instance.js';
import { BenchmarkError, parseAcemusicReport, type BenchSettings } from '../services/benchmark.js';
import { readGpuStats } from '../services/gpu-stats.js';
import { readVaeChoice } from '../services/vae-choice.js';

const router = Router();
router.use(express.json({ limit: '20mb' }));

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function readSettings(body: unknown): BenchSettings | null {
  const s = body as Record<string, unknown> | null;
  if (!s || !isNum(s.inferenceSteps) || !isNum(s.guidanceScale) || !isNum(s.shift) || typeof s.useAdg !== 'boolean') return null;
  if (s.inferenceSteps < 1 || s.inferenceSteps > 200 || typeof s.thinking !== 'boolean') return null;
  const lmNum = (k: string) => (isNum(s[k]) ? { [k]: s[k] as number } : {});
  return {
    inferenceSteps: Math.round(s.inferenceSteps), guidanceScale: s.guidanceScale, shift: s.shift, useAdg: s.useAdg,
    thinking: s.thinking, ...lmNum('lmTemperature'), ...lmNum('lmCfgScale'), ...lmNum('lmTopK'), ...lmNum('lmTopP'),
    ...(typeof s.lmNegativePrompt === 'string' ? { lmNegativePrompt: s.lmNegativePrompt } : {}),
    ...(typeof s.dcwEnabled === 'boolean' ? { dcwEnabled: s.dcwEnabled } : {}),
    ...(typeof s.samplerMode === 'string' ? { samplerMode: s.samplerMode } : {}),
    ...(typeof s.schedulerType === 'string' ? { schedulerType: s.schedulerType } : {}),
  };
}

router.get('/', authMiddleware, (_req, res: Response) => {
  res.json({
    running: benchmarkRunner.isRunning(),
    stopping: benchmarkRunner.stopping(),
    current: benchmarkRunner.current(),
    reference: benchmarkRunner.reference(),
    runs: benchmarkRunner.listRuns(),
    suite: benchmarkRunner.suite().map(({ id, language, kind, caption }) => ({ id, language, kind, caption })),
  });
});

router.post('/run', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (trainingRunner.isRunning()) {
    res.status(409).json({ error: 'A LoRA training is running: the benchmark waits until it ends.', code: 'training_running' });
    return;
  }
  const settings = readSettings(req.body?.settings);
  if (!settings) {
    res.status(400).json({ error: 'Invalid settings' });
    return;
  }
  const { checkSpaceHealth, hasUnfinishedGeneration } = await import('../services/acestep.js');
  if (!(await checkSpaceHealth().catch(() => false))) {
    res.status(409).json({ error: 'The engine is not reachable: start it (or wait for it to load), then run the benchmark.', code: 'engine_down' });
    return;
  }
  const { isModelSwitching } = await import('../services/model-switch.js');
  if (hasUnfinishedGeneration() || isModelSwitching()) {
    res.status(409).json({ error: 'A generation or a model change is under way: its time would count in the first song. Run the benchmark once it ends.', code: 'engine_busy' });
    return;
  }
  const model = loaded.dit;
  if (!model) {
    res.status(409).json({ error: 'The engine has no model loaded: choose one in the Create panel, then run the benchmark.', code: 'engine_down' });
    return;
  }
  if (req.body?.model !== model) {
    res.status(409).json({ error: `The engine runs ${model}, not ${String(req.body?.model)}: reload the page.`, code: 'model_changed' });
    return;
  }
  const repeatsBody = req.body?.repeats;
  const repeats = repeatsBody === undefined ? 1 : repeatsBody;
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5) {
    res.status(400).json({ error: 'Passes: 1 to 5' });
    return;
  }
  const suite = benchmarkRunner.suite();
  const ids: unknown = req.body?.songIds;
  const songs = Array.isArray(ids) ? suite.filter((s) => ids.includes(s.id)) : suite;
  if (!songs.length || (Array.isArray(ids) && songs.length !== ids.length)) {
    res.status(400).json({ error: 'Unknown songs' });
    return;
  }
  const gpu = await readGpuStats().catch(() => null);
  const card = gpu ? { name: gpu.gpu, totalMib: Math.round(gpu.vram_total * 1024) } : null;
  try {
    const lmBody = req.body?.lm;
    const lm = lmBody && typeof lmBody.model === 'string' && lmBody.model && typeof lmBody.backend === 'string'
      ? { model: lmBody.model, backend: lmBody.backend } : null;
    const { run, done } = benchmarkRunner.start({ songs, settings, model, vae: readVaeChoice(), lm, card, repeats });
    done.catch((err) => console.error('[Benchmark] run failed:', err));
    res.json({ run });
  } catch (err) {
    if (err instanceof BenchmarkError) res.status(409).json({ error: err.message, code: err.code });
    else res.status(500).json({ error: (err as Error).message });
  }
});

router.post('/stop', authMiddleware, (_req, res: Response) => {
  benchmarkRunner.stop();
  res.json({ ok: true });
});

router.post('/reference', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'report.json';
    const ref = parseAcemusicReport(req.body?.report, fileName);
    benchmarkRunner.saveReference(ref);
    res.json({ reference: ref });
  } catch (err) {
    if (err instanceof BenchmarkError) res.status(400).json({ error: err.message, code: err.code });
    else res.status(500).json({ error: (err as Error).message });
  }
});

router.get('/runs/:id', authMiddleware, (req, res: Response) => {
  const run = benchmarkRunner.getRun(String(req.params.id));
  if (!run) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.json({ run });
});

router.delete('/runs/:id', authMiddleware, (req, res: Response) => {
  try {
    benchmarkRunner.deleteRun(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof BenchmarkError) res.status(err.code === 'not_found' ? 404 : 409).json({ error: err.message, code: err.code });
    else res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
