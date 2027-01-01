// middleware/text-fields.ts
import type { Response } from 'express';

/** Answers 400 when one of these fields is given and is no text; true when it did. Without it, the fault shows up further on, as a 500. */
export function refuseIfNotText(res: Response, fields: Record<string, unknown>): boolean {
  const wrong = Object.entries(fields).find(([, value]) => value != null && typeof value !== 'string');
  if (wrong) res.status(400).json({ error: `${wrong[0]} must be a text` });
  return wrong !== undefined;
}
