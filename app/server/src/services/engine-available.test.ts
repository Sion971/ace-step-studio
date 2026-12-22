// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

vi.mock('../config/index.js', () => ({ config: { acestep: { apiUrl: 'http://engine' } } }));
const { isEngineAvailable } = await import('./engine-available.js');
afterEach(() => vi.unstubAllGlobals());

describe('isEngineAvailable', () => {
  it('asks the JSON routes, which the engine mounts after its page: the page alone is not enough', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await isEngineAvailable()).toBe(true);
    expect(fetchMock.mock.calls[0]).toContain('http://engine/health');
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    expect(await isEngineAvailable()).toBe(false);
    vi.stubGlobal('fetch', async () => { throw new Error('ECONNREFUSED'); });
    expect(await isEngineAvailable()).toBe(false);
  });
});

describe('the server', () => {
  it('has no client of the engine page left', () => {
    const src = path.resolve(__dirname, '..');
    const files = readdirSync(src, { recursive: true, encoding: 'utf-8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const f of files) expect(readFileSync(path.join(src, f), 'utf-8'), f).not.toMatch(/from ['"]@gradio\/client|\.predict\(|gradio-client/);
    expect(existsSync(path.join(src, 'services/gradio-client.ts'))).toBe(false);
    expect(readFileSync(path.join(src, '../package.json'), 'utf-8')).not.toContain('@gradio/client');
  });
});
