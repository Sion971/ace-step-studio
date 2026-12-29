import { randomUUID } from 'crypto';

// UUID generation helper (SQLite doesn't have gen_random_uuid())
export function generateUUID(): string {
  return randomUUID();
}
