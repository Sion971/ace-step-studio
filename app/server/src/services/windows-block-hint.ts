import path from 'path';
import { runTool } from './run-tool.js';

/** A native file of the engine that Windows refuses to load, as find-blocked-dll.py prints it. */
export interface BlockedFile {
  module: string;
  files: string[];
  /** False when the refused file may be one that `files` needs. */
  exact: boolean;
}

// In French like run.bat, whose window shows it, and without accents: the console may use another code page.
/** What to do about a refusal. Waiting comes first: on the machines seen so far, Windows ended up accepting the files. */
const steps = (folder: string): string[] => [
  '[Server] Que faire :',
  '[Server]   1. Fermez cette fenetre, attendez 10 a 30 minutes et relancez run.bat : le refus se leve souvent tout seul.',
  '[Server]      Ne relancez pas install.bat : il remettrait des fichiers neufs, que Windows devrait verifier a nouveau.',
  '[Server]   2. Si le refus dure, ouvrez PowerShell en administrateur, lancez cette commande, puis run.bat :',
  `[Server]      Add-MpPreference -ExclusionPath "${folder}"`,
  '[Server]   3. En dernier recours : Securite Windows > Controle des applications et du navigateur > Smart App Control.',
  '[Server] Details : docs/troubleshooting/installation.md, sections 46 et 64.',
];

/**
 * On Windows, Smart App Control (or another code-integrity policy) refuses to load the unsigned Python
 * of the project's virtual environment: the engine cannot start and Node reports `spawn UNKNOWN`.
 * Returns the help to print next to that error, or null for any other failure.
 */
export function windowsBlockHint(err: unknown, folder: string, platform: string = process.platform): string | null {
  if (platform !== 'win32') return null;
  const e = err as { message?: unknown; code?: unknown } | null;
  const text = `${String(e?.code ?? '')} ${String(e?.message ?? '')}`;
  if (!/\bUNKNOWN\b/.test(text)) return null;
  return [
    '[Server] Windows a refuse de lancer le Python du moteur (spawn UNKNOWN). C\'est en general Smart App Control.',
    ...steps(path.resolve(folder)),
  ].join('\n');
}

/** The help for a refused native file. */
export function blockedFileHint(blocked: BlockedFile, folder: string): string {
  const files = blocked.files.length ? blocked.files : [`(module ${blocked.module})`];
  return [
    '',
    `[Server] Windows refuse de charger ${files.length > 1 ? 'ces fichiers' : 'ce fichier'} du moteur (Smart App Control) :`,
    ...files.map((f) => `[Server]   ${f}`),
    ...(blocked.exact ? [] : ['[Server]   (ou une de ses dependances)']),
    '[Server] Le moteur ne peut pas demarrer sans : il ne sera pas relance.',
    ...steps(folder),
    '',
  ].join('\n');
}

/** Importing torch and the others takes a few seconds; far longer means the check itself is stuck. */
const CHECK_TIMEOUT_MS = 120_000;

/** The native file that keeps the engine from starting, or null when Windows refuses none (always null elsewhere). */
export async function findBlockedFile(
  pythonPath: string, folder: string, platform: string = process.platform, run: typeof runTool = runTool,
): Promise<BlockedFile | null> {
  if (platform !== 'win32') return null;
  const r = await run(pythonPath, [path.join(folder, 'find-blocked-dll.py')], { timeoutMs: CHECK_TIMEOUT_MS });
  if (r.code !== 3) return null;
  try {
    const found = JSON.parse(r.stdout.trim().split(/\r?\n/).pop() ?? '');
    return typeof found?.module === 'string' && Array.isArray(found.files) ? found : null;
  } catch {
    return null;
  }
}
