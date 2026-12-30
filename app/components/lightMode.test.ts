// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

// These screens follow the theme: a colour made for the dark one alone is almost unreadable on white (Tools, Training, machine panel, until
// 3.9.0). Its light twin is written first: "text-zinc-700 dark:text-zinc-300".
const SCREENS = ['Sidebar.tsx', 'TrainingPanel.tsx', 'ToolsPanel.tsx', 'BenchmarkTool.tsx', 'ScoreTool.tsx', 'TrackPicker.tsx', 'NewsPage.tsx', 'LoraPanel.tsx',
  ...readdirSync(path.join(__dirname, 'training')).filter((f) => f.endsWith('.tsx') && !f.includes('.test.')).map((f) => `training/${f}`)];
const DARK_ONLY = /(?<![\w:/-])(text-zinc-[1-4]00|text-(?:pink|red|amber|orange|yellow|green|emerald|sky|blue|violet|purple)-[1-4]00|bg-white\/(?:\d+|\[[\d.]+\])|bg-zinc-[789]00(?:\/\d+)?|border-white\/\d+|border-zinc-[78]00(?:\/\d+)?)(?![\w/-])/g;

it('no text or line of these screens is made for the dark theme alone', () => {
  const found = SCREENS.flatMap((file) => readFileSync(path.join(__dirname, file), 'utf8').split('\n').flatMap((line, i) => (line.match(DARK_ONLY) ?? []).map((c) => `${file}:${i + 1} ${c}`)));
  expect(found).toEqual([]);
});
