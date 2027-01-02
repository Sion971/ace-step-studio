import { loaded } from '../services/loaded-models.js';
import path from 'path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { engineLora, readEngineSettings, reloadEngine } from '../services/engine-service.js';
import { noteQuantizationSwitch } from '../services/quantization-switch.js';
import { listAvailableLoras } from '../services/lora-available.js';
import { LORA_DIR } from '../services/library-paths.js';
import { loraState, setLoraState } from '../services/lora-state.js';
import { trashLora } from '../services/lora-trash.js';
import { work } from '../services/work.js';
import { engineDownMessage, engineErrorMessage } from '../services/engine-error.js';
import { describeLoadFailure } from '../services/lora-engine-status.js';
import { isStreamMode, loraNeedsStreamMode, xlLoraRefusalMessage } from '../services/hardware-mode.js';
import { SMALL_GPU_QUANTIZATION_MESSAGE } from '../services/lora-text.js';

const router = Router();

/** The LoRA changes the model the song is being made with: changed in the middle, the song is half one, half the other, or fails. */
function refuseDuringSong(_req: Request, res: Response, next: NextFunction): void {
  if (work.has('song')) {
    res.status(409).json({ error: 'A song is waiting or being made: change the LoRA once it is done.', code: 'song_running' });
    return;
  }
  next();
}

// POST /api/lora/load — Load a LoRA adapter, at the strength the interface shows (the engine starts at 1 each time)
router.post('/load', authMiddleware, refuseDuringSong, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { lora_path, scale = 1 } = req.body;
    if (!lora_path || typeof lora_path !== 'string') {
      res.status(400).json({ error: 'lora_path is required' });
      return;
    }
    if (typeof scale !== 'number' || !(scale >= 0 && scale <= 1)) {
      res.status(400).json({ error: 'scale must be a number between 0 and 1' });
      return;
    }
    // Normal mode, XL model, 8 GB card: the engine would send the whole model to the card and run out of memory (then restart). Say so first.
    if (loraNeedsStreamMode(loaded.dit)) {
      console.warn('[LoRA] Refused before asking the engine: XL model in normal mode on a small card');
      res.status(409).json({ error: xlLoraRefusalMessage(), code: 'xl_needs_flux_mode' });
      return;
    }
    const status = await engineLora.load(lora_path);

    // The engine answers normally even when it loaded nothing ("❌ Failed to load LoRA: …"). That used to be recorded as loaded and shown as such.
    const failure = describeLoadFailure(status, lora_path);
    if (failure) {
      console.warn('[LoRA] The engine did not load it:', status);
      res.status(422).json({ error: failure.message, code: failure.code });
      return;
    }

    setLoraState({ loaded: true, active: true, scale: 1, path: lora_path });
    if (scale !== 1) {
      const answer = await engineLora.setScale(scale);
      if (describeLoadFailure(answer, lora_path)) console.warn(`[LoRA] strength ${scale} refused, it plays at 1: ${answer}`);
      else loraState.scale = scale;
    }

    res.json({ message: status, lora_path, loaded: true, scale: loraState.scale });
  } catch (error) {
    console.error('[LoRA] Load error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to load LoRA') });
  }
});

// POST /api/lora/unload — Unload the current LoRA adapter
router.post('/unload', authMiddleware, refuseDuringSong, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const status = await engineLora.unload();

    setLoraState();

    res.json({ message: status });
  } catch (error) {
    console.error('[LoRA] Unload error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to unload LoRA') });
  }
});

// POST /api/lora/scale — Set LoRA scale (0.0 - 1.0)
router.post('/scale', authMiddleware, refuseDuringSong, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { scale } = req.body;
    if (typeof scale !== 'number' || scale < 0 || scale > 1) {
      res.status(400).json({ error: 'scale must be a number between 0 and 1' });
      return;
    }

    const status = await engineLora.setScale(scale);

    loraState.scale = scale;
    console.log(`[LoRA] strength set to ${scale}: ${status}`);

    res.json({ message: status, scale });
  } catch (error) {
    console.error('[LoRA] Scale error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to set LoRA scale') });
  }
});

// POST /api/lora/toggle — Toggle LoRA on/off
router.post('/toggle', authMiddleware, refuseDuringSong, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { enabled } = req.body;
    const useLoRA = typeof enabled === 'boolean' ? enabled : !loraState.active;

    const status = await engineLora.setEnabled(useLoRA);

    loraState.active = useLoRA;

    res.json({ message: status, active: useLoRA });
  } catch (error) {
    console.error('[LoRA] Toggle error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to toggle LoRA') });
  }
});

// POST /api/lora/toggle-quantization — Active/desactive la quantification
// INT8 du DiT sans redemarrer le service complet. Necessaire pour charger
// un LoRA (incompatible avec la quantification, conflit PEFT/TorchAO
// documente en amont) sans editer .env + relancer run.sh/run.bat.
router.post('/toggle-quantization', authMiddleware, refuseDuringSong, async (req: AuthenticatedRequest, res: Response) => {
  try {
    // Small-card mode: the engine keeps the DiT unquantized whatever this switch says; re-initialising it for nothing would only cost a minute.
    if (isStreamMode()) {
      res.status(409).json({ error: SMALL_GPU_QUANTIZATION_MESSAGE, code: 'small_gpu' });
      return;
    }
    const { enabled } = req.body;
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled (boolean) is required' });
      return;
    }

    // Securite : la quantification est structurellement incompatible avec
    // un LoRA charge (conflit PEFT/TorchAO, voir la constante du fichier).
    // Activer la quantification pendant qu'un LoRA reste charge risquerait
    // un etat confus, voire un plantage similaire a ceux deja rencontres
    // avec le decalage d'appareil des tenseurs quantifies. Decharge
    // automatiquement AVANT de proceder, plutot que de laisser
    // l'utilisateur decouvrir le probleme plus tard.
    let loraAutoUnloaded = false;
    if (enabled && loraState.loaded) {
      console.log('[LoRA] Dechargement automatique avant activation de la quantification');
      await engineLora.unload();
      setLoraState();
      loraAutoUnloaded = true;
    }

    // The engine keeps the rest as it runs (the language model...). The model is named all the same: an engine stopped for a
    // training starts again with its launch model, while the Studio still shows the one chosen since.
    const status = await reloadEngine({ ...(loaded.dit ? { config_path: loaded.dit } : {}), quantization: enabled });
    noteQuantizationSwitch(enabled);
    // Asked for is not done: without its library (torchao) the engine loads the model unquantized.
    const isQuantized = enabled && (await readEngineSettings().catch(() => ({ quantization: true }))).quantization;

    res.json({ message: status, quantization_enabled: isQuantized, lora_auto_unloaded: loraAutoUnloaded });
  } catch (error) {
    console.error('[LoRA] Toggle quantization error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to toggle quantization') });
  }
});

// GET /api/lora/quantization-status — Etat actuel reel de la quantification
// INT8 (pas une supposition basee sur la VRAM) — permet a l'interface de
// n'afficher le bouton de desactivation que quand c'est reellement utile.
router.get('/quantization-status', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    // Small-card mode: the engine turns quantization off itself, whatever its start-up form still says. Report what it really does.
    if (isStreamMode()) {
      res.json({ quantization_enabled: false, small_gpu: true });
      return;
    }
    res.json({ quantization_enabled: (await readEngineSettings()).quantization });
  } catch (error) {
    console.error('[LoRA] Quantization status error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to read quantization status') });
  }
});

// GET /api/lora/status — Get current LoRA state
router.get('/status', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  // small_gpu: the install runs in small-card mode (HW_MODE=stream): no quantization there. A LoRA does load: the engine adds it to each block as it passes through the card.
  res.json({ ...loraState, small_gpu: isStreamMode() });
});

// GET /api/lora/available — Liste les LoRA valides dans lora_output/ (voir listAvailableLoras : sans "checkpoints" ni
// "runs", seulement les dossiers avec un adapter_config.json et un .safetensors).

router.get('/available', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    res.json({ loras: listAvailableLoras(LORA_DIR) });
  } catch (error) {
    console.error('[LoRA] Available list error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to list available LoRAs') });
  }
});

// DELETE /api/lora/available/:name: to the bin (services/lora-trash.ts), or gone at once when the catalog has it.
router.delete('/available/:name', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const { name } = req.params;
  try {
    // The engine reads "./lora_output/x" from its own folder.
    if (loraState.loaded && path.resolve(path.dirname(LORA_DIR), loraState.path) === path.join(LORA_DIR, name)) {
      res.status(409).json({ error: 'This LoRA is loaded: unload it first.', code: 'lora_loaded' });
      return;
    }
    if (work.has('training') || work.has('tool')) {
      res.status(409).json({ error: 'A training or a tool is running and may use it: delete the LoRA once it is done.', code: 'lora_busy' });
      return;
    }
    const result = trashLora(req.user!.id, name);
    if (result) res.json(result);
    else res.status(404).json({ error: 'LoRA not found' });
  } catch (error) {
    console.error('[LoRA] Delete error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? engineErrorMessage(error, 'Failed to delete the LoRA') });
  }
});

export default router;
