// config/jwt-secret.ts
//
// The key that signs the Studio's session tokens. It used to default to a value written in the code and in .env.example, the
// same on every install: anyone could sign a token the Studio would accept. Now, unless JWT_SECRET holds the user's own value,
// a random key is made on first start and kept in the data folder, readable by its owner only.
// Changing it only signs the user out once: the page logs in again by itself (/api/auth/auto).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';

export const PUBLIC_DEFAULT_SECRET = 'ace-step-ui-local-secret';

export function loadJwtSecret(envValue: string | undefined, file: string): string {
  const own = (envValue || '').trim();
  if (own && own !== PUBLIC_DEFAULT_SECRET) return own;

  try {
    if (existsSync(file)) {
      const kept = readFileSync(file, 'utf8').trim();
      if (kept.length >= 32) return kept;
    }
  } catch { /* unreadable: make a new one */ }

  const secret = randomBytes(32).toString('hex');
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, secret + '\n', { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch (err) {
    console.warn(`[auth] could not keep the session key in ${file}: ${(err as Error).message} (sessions end at each restart)`);
  }
  return secret;
}
