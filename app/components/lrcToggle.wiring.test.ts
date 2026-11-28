// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// CreatePanel is too heavy to mount here: where the LRC switch sits is read from its source.
describe('the LRC switch', () => {
  const source = readFileSync(path.resolve(process.cwd(), 'components/CreatePanel.tsx'), 'utf-8');
  const at = source.indexOf('data-testid="lrc-toggle"');

  it('is shown in Simple mode too (no Custom-only block is open around it)', () => {
    expect(at).toBeGreaterThan(0);
    const before = source.slice(0, at);
    const lastOpen = before.lastIndexOf('{!simpleView && (<>');
    const lastClose = before.lastIndexOf('</>)}');
    expect(lastClose).toBeGreaterThan(lastOpen);
  });

  it('sits right under the vocal settings, as in Custom mode', () => {
    const vocal = source.lastIndexOf('<VocalSettings', at);
    expect(vocal).toBeGreaterThan(0);
    expect(source.slice(vocal, at)).not.toContain('{/* Style Input */}');
  });

  it('cannot be turned on for an instrumental', () => {
    const tag = source.slice(source.lastIndexOf('<button', at), at);
    expect(tag).toContain('disabled={instrumental}');
  });
});
