// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The papers people start from. A file moved or removed used to stay named there for months.
const ROOT = path.resolve(__dirname, '..');
const BASES = ['', 'app', 'app/components', 'app/shared', 'app/server', 'app/server/src', 'app/server/src/services', 'app/server/src/routes', 'app/server/src/db', 'app/server/scripts', 'ACE-Step-1.5', 'ACE-Step-1.5/acestep', 'ACE-Step-1.5/acestep/studio_api', 'ACE-Step-1.5/acestep/core/generation/handler'];
// Made at run time or by the installer, or named as gone.
const NOT_IN_GIT = /^(hardware_profile\.env|app\/dist|app\/server\/data|app\/server\/public\/audio|models\/|page-packages|acestep\.db|dist\/|engine-vae\.txt|studio-projects|\.venv|<)/;

describe.each(['PLAN-DU-STUDIO.md', 'AGENTS.md', 'CARTOGRAPHIE-App.md'])('%s', (paper) => {
  it('only names files that exist', () => {
    const text = readFileSync(path.join(ROOT, paper), 'utf8');
    const named = [...text.matchAll(/`([\w./-]+\.(?:tsx?|py|sh|bat|md|yml|json)|app\/[\w./-]+)`/g)].map((m) => m[1]).filter((name) => !NOT_IN_GIT.test(name));
    expect(named.length).toBeGreaterThan(5);
    expect([...new Set(named)].filter((name) => !BASES.some((base) => existsSync(path.join(ROOT, base, name))))).toEqual([]);
  });
});

// The files stay in two flat folders; the page says what each is about. A new one is filed there, or it is found by nobody.
it.each(['routes', 'services'])('PLAN-DU-STUDIO.md files every server file of %s by subject', (folder) => {
  const subjects = readFileSync(path.join(ROOT, 'PLAN-DU-STUDIO.md'), 'utf8').split('## Le serveur, sujet par sujet')[1]?.split('\n## ')[0] ?? '';
  const named = new Set([...subjects.matchAll(/`([\w-]+\.ts)`/g)].map((m) => m[1]));
  const files = readdirSync(path.join(ROOT, 'app/server/src', folder)).filter((name) => name.endsWith('.ts') && !/\.(test|fake|fixtures)\.ts$/.test(name));
  expect(files.filter((name) => !named.has(name))).toEqual([]);
});
