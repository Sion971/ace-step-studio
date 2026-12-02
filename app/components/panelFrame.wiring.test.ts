// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// App is too heavy to mount here: the row that holds the create panel, the song list and the details is read from its source.
// Each panel draws its hairline with a ring, which is painted 1 px OUTSIDE the panel. The row clips what overflows it
// (overflow-hidden), so without 1 px of room the top and bottom edges of the frame were cut off: the near-black song list
// showed only its two side lines and the ends of its corners.
describe('the frame of the create-view panels', () => {
  const source = readFileSync(path.resolve(process.cwd(), 'App.tsx'), 'utf-8');
  const row = source.indexOf('{/* Create Panel */}');
  const open = source.lastIndexOf('<div className="', row);
  const classes = source.slice(open, source.indexOf('>', open));

  it('leaves 1 px around the panels for their ring, on desktop', () => {
    expect(row).toBeGreaterThan(0);
    expect(classes).toContain('overflow-hidden');
    expect(classes).toMatch(/\bmd:p-px\b/);
  });
});
