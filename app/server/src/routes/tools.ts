import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { resolvePythonPath } from '../services/acestep.js';
import { config } from '../config/index.js';
import { listAvailableLoras } from '../services/lora-available.js';
import { hasWholeWeights, isBeingWritten } from '../services/model-folder.js';
import { bf16Bytes, folderBytes, noRoomFor } from '../services/disk-space.js';
import { ToolRun } from '../services/tool-runs.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { existsSync, statSync, readdirSync, readFileSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = Router();

function getAceStepDir(): string {
  const envPath = process.env.ACESTEP_PATH;
  if (envPath) {
    return path.isAbsolute(envPath) ? envPath : path.resolve(process.cwd(), envPath);
  }
  return path.resolve(config.datasets.dir, '..');
}

// GET /api/tools/models — List available models from checkpoints directory
router.get('/models', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const aceStepDir = getAceStepDir();
    const checkpointsDir = path.join(aceStepDir, 'checkpoints');

    if (!existsSync(checkpointsDir)) {
      res.json({ models: [], checkpointsDir });
      return;
    }

    const models: Array<{
      name: string;
      path: string;
      sizeMb: number;
      safetensorCount: number;
      isBf16: boolean;
    }> = [];

    // Determine si un modele est deja en BF16 en lisant reellement son
    // config.json ("dtype" ou "torch_dtype") — pas seulement en cherchant
    // "bf16" dans le nom du dossier. Confirme en pratique : un modele
    // authentiquement en bfloat16 (config.json le declare explicitement)
    // mais SANS ce mot dans son nom (ex: "acestep-v15-base") se
    // retrouvait propose comme candidat a la conversion, alors qu'il n'y
    // a rien a convertir — la conversion aboutissait sans la moindre
    // reduction de taille (dtype source == dtype cible). Repli sur
    // l'ancienne heuristique par nom si config.json est absent ou
    // illisible, pour ne jamais faire echouer completement la detection.
    function detectIsBf16(entryPath: string, entryName: string): boolean {
      try {
        const configPath = path.join(entryPath, 'config.json');
        if (existsSync(configPath)) {
          const modelConfig = JSON.parse(readFileSync(configPath, 'utf-8'));
          const dtype = (modelConfig.dtype || modelConfig.torch_dtype || '').toLowerCase();
          if (dtype.includes('bf16') || dtype.includes('bfloat16')) return true;
          if (dtype) return false; // dtype explicitement declare et non-bf16 : fiable, pas besoin du repli
        }
      } catch {
        // config.json illisible/malformé — repli silencieux sur le nom
      }
      return entryName.toLowerCase().includes('bf16');
    }

    // Scan top-level folders
    for (const entry of readdirSync(checkpointsDir)) {
      const entryPath = path.join(checkpointsDir, entry);
      try {
        if (!statSync(entryPath).isDirectory()) continue;
        // Skip non-model dirs
        if (entry.startsWith('acestep-5Hz-lm-') || entry === 'vae' || entry.startsWith('Qwen')) continue;

        const files = readdirSync(entryPath);
        const safetensors = files.filter((f: string) => f.endsWith('.safetensors'));
        if (!hasWholeWeights(entryPath)) continue;

        let totalSize = 0;
        for (const f of safetensors) {
          try { totalSize += statSync(path.join(entryPath, f)).size; } catch {}
        }

        models.push({
          name: entry,
          path: entryPath,
          sizeMb: Math.round(totalSize / 1024 / 1024 * 10) / 10,
          safetensorCount: safetensors.length,
          isBf16: detectIsBf16(entryPath, entry),
        });
      } catch {}
    }

    // Scan nested dirs (org/repo style)
    for (const entry of readdirSync(checkpointsDir)) {
      const entryPath = path.join(checkpointsDir, entry);
      try {
        if (!statSync(entryPath).isDirectory() || isBeingWritten(entry)) continue;
        for (const sub of readdirSync(entryPath)) {
          const subPath = path.join(entryPath, sub);
          if (!statSync(subPath).isDirectory()) continue;
          const files = readdirSync(subPath);
          const safetensors = files.filter((f: string) => f.endsWith('.safetensors'));
          if (!hasWholeWeights(subPath)) continue;

          let totalSize = 0;
          for (const f of safetensors) {
            try { totalSize += statSync(path.join(subPath, f)).size; } catch {}
          }

          models.push({
            name: `${entry}/${sub}`,
            path: subPath,
            sizeMb: Math.round(totalSize / 1024 / 1024 * 10) / 10,
            safetensorCount: safetensors.length,
            isBf16: detectIsBf16(subPath, sub),
          });
        }
      } catch {}
    }

    // Sort: non-bf16 first (candidates for conversion), then by size desc
    models.sort((a, b) => {
      if (a.isBf16 !== b.isBf16) return a.isBf16 ? 1 : -1;
      return b.sizeMb - a.sizeMb;
    });

    res.json({ models, checkpointsDir });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list models' });
  }
});

interface Tool {
  script: string;
  /** Fields of the request that name a file or folder that must exist. */
  inputs: string[];
  /** Script options, besides --output. */
  args: (body: Record<string, unknown>) => string[];
  /** What it writes, in bytes, and in which folder. */
  writes: (body: Record<string, unknown>) => [number, string];
}

const MERGE_METHODS = ['weighted_sum', 'add_difference', 'multiply'];

const TOOLS: Record<string, Tool> = {
  bf16: {
    script: 'bf16_convert.py',
    inputs: ['sourcePath'],
    args: (b) => ['--source', String(b.sourcePath)],
    writes: (b) => [bf16Bytes(String(b.sourcePath)), path.join(String(b.outputDir), `${path.basename(String(b.sourcePath)).replace(/\.safetensors$/i, '')}-bf16`)],
  },
  merge: {
    script: 'merge_models.py',
    inputs: ['modelA', 'modelB'],
    args: (b) => ['--model-a', String(b.modelA), '--model-b', String(b.modelB), '--alpha', String(b.alpha ?? 0.5), '--method', String(b.method ?? MERGE_METHODS[0])],
    writes: (b) => [folderBytes(String(b.modelA), false), String(b.outputDir)],
  },
  bake: {
    script: 'bake_lora.py',
    inputs: ['basePath', 'loraPath'],
    args: (b) => ['--base', String(b.basePath), '--lora', String(b.loraPath), '--strength', String(b.strength ?? 1)],
    writes: (b) => [folderBytes(String(b.basePath), false), String(b.outputDir)],
  },
};

// /api/tools/<tool>/start, status, stop, reset
for (const [name, tool] of Object.entries(TOOLS)) {
  const run = new ToolRun(name);

  router.post(`/${name}/start`, authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const missing = [...tool.inputs, 'outputDir'].find((field) => typeof body[field] !== 'string' || !body[field]);
    const absent = missing ? undefined : tool.inputs.find((field) => !existsSync(String(body[field])));
    const wrong = missing ? `${missing} is required`
      : absent ? `${absent} not found: ${String(body[absent])}`
      : body.method !== undefined && !MERGE_METHODS.includes(String(body.method)) ? `Invalid method. Must be one of: ${MERGE_METHODS.join(', ')}`
      : null;
    if (wrong) {
      res.status(400).json({ error: wrong });
      return;
    }
    if (run.status().status === 'running') {
      res.status(409).json({ error: 'This tool is already running' });
      return;
    }
    try {
      // One just stopped is still removing its folder, which may have the same name.
      await run.gone();
      const aceStepDir = getAceStepDir();
      const [bytes, folder] = tool.writes(body);
      const noRoom = noRoomFor(bytes, path.resolve(aceStepDir, folder));
      if (noRoom) {
        res.status(507).json(noRoom);
        return;
      }
      const script = path.resolve(__dirname, '../../scripts', tool.script);
      run.start(resolvePythonPath(aceStepDir), [script, ...tool.args(body), '--output', String(body.outputDir)], aceStepDir);
      res.json({ status: 'started' });
    } catch (error) {
      console.error(`[${name}] Start error:`, error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to start' });
    }
  });

  router.get(`/${name}/status`, authMiddleware, (_req: AuthenticatedRequest, res: Response) => { res.json(run.status()); });

  router.post(`/${name}/stop`, authMiddleware, (_req: AuthenticatedRequest, res: Response) => {
    run.stop();
    res.json({ status: 'ok' });
  });

  router.post(`/${name}/reset`, authMiddleware, (_req: AuthenticatedRequest, res: Response) => {
    run.reset();
    res.json({ status: 'ok' });
  });
}

// GET /api/tools/loras: the LoRAs a model can be baked with, the same as the LoRA menu's.
router.get('/loras', authMiddleware, (_req: AuthenticatedRequest, res: Response) => {
  try {
    const folder = path.join(getAceStepDir(), 'lora_output');
    const loras = listAvailableLoras(folder).map(({ name }) => {
      const dir = path.join(folder, name);
      const bytes = readdirSync(dir).filter((f) => f.endsWith('.safetensors')).reduce((sum, f) => sum + statSync(path.join(dir, f)).size, 0);
      return { name, path: dir, sizeMb: Math.round(bytes / 1024 / 1024 * 10) / 10 };
    });
    res.json({ loras });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to list LoRAs' });
  }
});

export default router;
