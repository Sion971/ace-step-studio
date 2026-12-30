// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

// The routes ask the services, never the other way round: a service that needs a route pulls the whole web server in with it.
it('no service, middleware or database file reads a route', () => {
  const src = path.resolve(__dirname, '..');
  const files = ['services', 'middleware', 'db'].flatMap((dir) => readdirSync(path.join(src, dir), { recursive: true, encoding: 'utf8' }).map((file) => path.join(dir, file)));
  const code = files.filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
  expect(code.length).toBeGreaterThan(50);
  expect(code.filter((file) => /(from|import\()\s*['"][^'"]*\/routes\//.test(readFileSync(path.join(src, file), 'utf8')))).toEqual([]);
});
