// routes/writing.ts: /api/generate/random-description, /create-sample and /format, the engine's language model as a writing help.
import { Router, Response } from 'express';
import path from 'path';
import { existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { blockWhileTraining } from '../middleware/training-busy.js';
import { engineFetch } from '../services/engine-door.js';
import { engineDownMessage } from '../services/engine-error.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

const router = Router();

/** What the user chose holds the language model (`param_obj` of the engine's routes); what is on auto is left to it. */
function chosenSettings({ bpm, duration, keyScale, timeSignature, vocalLanguage }:
  { bpm?: number; duration?: number; keyScale?: string; timeSignature?: string; vocalLanguage?: string }): Record<string, unknown> {
  return {
    ...(bpm && bpm > 0 ? { bpm } : {}),
    ...(duration && duration > 0 ? { duration } : {}),
    ...(keyScale ? { key: keyScale } : {}),
    ...(timeSignature ? { time_signature: timeSignature } : {}),
    ...(vocalLanguage ? { language: vocalLanguage } : {}),
  };
}

// GET /api/generate/random-description
// Les exemples du moteur (ACE-Step-1.5/.../examples/example_*.json) sont
// multilingues : un tirage peut renvoyer une description en chinois ou en
// japonais, inutilisable pour qui ne lit pas ces langues. On lit d'abord un
// fichier local ; le moteur ne sert plus que de repli.
router.get('/random-description', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const localPath = path.join(moduleDir, '../../data/random-descriptions.json');
    if (existsSync(localPath)) {
      const list = JSON.parse(readFileSync(localPath, 'utf-8'));
      if (Array.isArray(list) && list.length) {
        const pick = list[Math.floor(Math.random() * list.length)];
        return res.json({
          description: pick.description || '',
          instrumental: pick.instrumental ?? false,
          vocalLanguage: pick.vocal_language || 'unknown',
        });
      }
    }

    const r = await engineFetch('/create_random_sample', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sample_type: 'simple_mode' }),
    });
    if (!r.ok) throw new Error(`/create_random_sample HTTP ${r.status}`);
    const wrapped: any = await r.json();
    const data = wrapped?.data ?? wrapped ?? {};
    res.json({
      description: data.prompt || data.description || data.caption || '',
      instrumental: data.instrumental ?? false,
      vocalLanguage: data.vocal_language || data.vocalLanguage || 'unknown',
    });
  } catch (error) {
    console.error('Random description error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? (error as Error).message });
  }
});

// Create Sample endpoint - LLM generates caption/lyrics/metadata from description (Simple Mode).
// Calls our custom /v1/create_sample_from_query (inspiration path) — runs the LLM directly
// on the description to AUTO-GENERATE lyrics. Do NOT use upstream /format_input here:
// that endpoint requires user-provided lyrics and forces "[Instrumental]" if they're empty.
router.post('/create-sample', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { query, instrumental, vocalLanguage, lmTemperature, lmTopK, lmTopP, bpm, duration, keyScale, timeSignature } = req.body;

    if (!query) {
      res.status(400).json({ error: 'query (song description) is required' });
      return;
    }

    const r = await engineFetch('/v1/create_sample_from_query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        instrumental: instrumental ?? false,
        vocal_language: vocalLanguage || null,
        param_obj: chosenSettings({ bpm, duration, keyScale, timeSignature }), // the lyrics are written for this length, this tempo
        temperature: lmTemperature ?? 0.85,
        top_k: lmTopK,
        top_p: lmTopP,
      }),
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`/v1/create_sample_from_query HTTP ${r.status}: ${text.slice(0, 200)}`);
    }
    const wrapped: any = await r.json();
    if (wrapped?.code && wrapped.code !== 200 && wrapped?.error) {
      throw new Error(wrapped.error);
    }
    const data = wrapped?.data ?? wrapped ?? {};

    res.json({
      caption: data.caption || '',
      lyrics: data.lyrics || '',
      bpm: data.bpm || 0,
      duration: data.duration || -1,
      keyScale: data.key_scale || '',
      // Empty (not 'en') when neither the LM nor the caller gave one: the client must not take a made-up English for the LM's choice.
      vocalLanguage: data.vocal_language || vocalLanguage || '',
      timeSignature: data.time_signature || '',
      instrumental: data.instrumental ?? instrumental ?? false,
      status: 'Sample created',
    });
  } catch (error) {
    console.error('[CreateSample] Error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? (error as Error).message });
  }
});

// Format endpoint - uses LLM to enhance style/lyrics
router.post('/format', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { caption, lyrics, bpm, duration, keyScale, timeSignature, temperature, topK, topP, vocalLanguage } = req.body;

    if (!caption && !lyrics) {
      res.status(400).json({ error: 'Caption/style or lyrics is required' });
      return;
    }

    const paramObj = chosenSettings({ bpm, duration, keyScale, timeSignature, vocalLanguage });

    // Call FastAPI /format_input (upstream replaced Gradio /format_caption + /format_lyrics
    // with a single endpoint that returns caption + lyrics + metadata in one call).
    console.log('[Format] Calling /format_input...');
    const r = await engineFetch('/format_input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: caption || '',
        lyrics: lyrics || '',
        param_obj: paramObj,
        temperature: temperature ?? 0.85,
        top_k: topK,
        top_p: topP,
      }),
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`/format_input HTTP ${r.status}: ${text.slice(0, 200)}`);
    }
    const wrapped: any = await r.json();
    if (wrapped?.code && wrapped.code !== 200 && wrapped?.error) {
      throw new Error(wrapped.error);
    }
    const d = wrapped?.data ?? wrapped ?? {};

    res.json({
      caption: d.caption || caption,
      lyrics: d.lyrics || lyrics || '',
      bpm: d.bpm || (bpm ?? 0),
      duration: d.duration || (duration ?? -1),
      key_scale: d.key_scale || keyScale || '',
      vocal_language: d.vocal_language || vocalLanguage || 'unknown',
      time_signature: d.time_signature || timeSignature || '',
    });
  } catch (error) {
    console.error('[Format] Error:', error);
    res.status(500).json({ error: engineDownMessage(error) ?? (error as Error).message });
  }
});

export default router;
