// @vitest-environment node
// A button that shows only an icon says nothing to a screen reader: it needs a name (aria-label or title). 82 had none.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const DIR = __dirname;
const FILES = (readdirSync(DIR, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.includes('.test.')).sort();

/** The end of the tag that starts at `from`: the first ">" outside the braces. */
function tagEnd(code: string, from: number): number {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') depth--;
    else if (code[i] === '>' && depth === 0) return i;
  }
  return code.length;
}

/** What is left to read in some JSX once the tags are gone, and the conditions that only choose between two icons. */
function textOf(jsx: string): string {
  let text = '';
  for (let i = 0; i < jsx.length; i++) {
    if (jsx[i] === '<' && /^<\/?[A-Za-z>]/.test(jsx.slice(i, i + 3))) i = tagEnd(jsx, i);
    else text += jsx[i];
  }
  text = text.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let i = 0; i < 4; i++) text = text.replace(/\{[^{}?]*\?\s*\(?\s*\)?\s*:\s*\(?\s*\)?\s*\}/g, '').replace(/\{[^{}]*&&\s*\(?\s*\)?\s*\}/g, '').replace(/\{\s*\}/g, '');
  return text.trim();
}

function unnamedButtons(code: string): number[] {
  const lines: number[] = [];
  for (const { index } of code.matchAll(/<button\b/g)) {
    const end = tagEnd(code, index);
    const tag = code.slice(index, end + 1);
    if (/aria-label|\btitle=|\{\.\.\./.test(tag)) continue;
    if (!textOf(code.slice(end + 1, code.indexOf('</button>', end)))) lines.push(code.slice(0, index).split('\n').length);
  }
  return lines;
}

it('finds a button without a name, and only that', () => {
  expect(unnamedButtons("<button onClick={() => a > b}><X size={3} /></button>")).toEqual([1]);
  expect(unnamedButtons("<button>{on ? <A /> : <B />}</button>")).toEqual([1]);
  expect(unnamedButtons("<button>{t('save')}</button><button title={t('x')}><X /></button><button>{tag}</button>")).toEqual([]);
});

it('every button of the page has a name', () => {
  const found = FILES.flatMap((f) => unnamedButtons(readFileSync(path.join(DIR, f), 'utf8')).map((line) => `${f}:${line}`));
  expect(found).toEqual([]);
});
