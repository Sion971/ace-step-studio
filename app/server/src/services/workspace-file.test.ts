// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ sql: string; params: unknown[] }> = [];
let owner: string | null = 'u1';
vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM playlists WHERE id')) return { rows: owner ? [{ user_id: owner }] : [] };
      if (sql.includes('MAX(pos)')) return { rows: [{ max_pos: 7 }] };
      return { rows: [] };
    }),
  },
}));
import { fileSongsInWorkspace } from './workspace-file.js';

beforeEach(() => { calls.length = 0; owner = 'u1'; });

describe('songs made inside a workspace', () => {
  it('go into that workspace, after its other songs', async () => {
    expect(await fileSongsInWorkspace('u1', 'w1', ['s1', 's2'])).toBe(true);
    const inserts = calls.filter((c) => c.sql.includes('INSERT INTO playlist_songs'));
    expect(inserts.map((c) => c.params)).toEqual([['w1', 's1', 8], ['w1', 's2', 9]]);
    // Only a workspace (not a playlist) is looked for.
    expect(calls[0].sql).toContain("kind = 'workspace'");
    // One value per placeholder (the SQLite pool turns each $n into "?").
    for (const c of calls) expect((c.sql.match(/\$\d+/g) || []).length).toBe(c.params.length);
  });

  it("never into someone else's workspace, a missing one, or with no workspace open", async () => {
    owner = 'other';
    expect(await fileSongsInWorkspace('u1', 'w1', ['s1'])).toBe(false);
    owner = null;
    expect(await fileSongsInWorkspace('u1', 'gone', ['s1'])).toBe(false);
    expect(await fileSongsInWorkspace('u1', undefined, ['s1'])).toBe(false);
    expect(await fileSongsInWorkspace('u1', 'w1', [])).toBe(false);
    expect(calls.some((c) => c.sql.includes('INSERT'))).toBe(false);
  });
});

describe('the path from the click to the workspace', () => {
  // The request holds it: components/generationRequest.test.ts. The job keeps it and the songs are filed: routes/generate.finished-song.test.ts.
  it('the card being made shows in the workspace it was asked from', async () => {
    const { readFileSync } = await import('node:fs');
    // The card being made shows in the workspace it was asked from (the list's filter stays in App.tsx).
    const appView = readFileSync(new URL('../../../App.tsx', import.meta.url), 'utf8');
    expect(appView).toContain('s.isGenerating ? s.workspaceId === activeWorkspaceFilter.id');
  });
});
