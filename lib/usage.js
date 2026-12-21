import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Append one JSONL usage record. No-op when the path is disabled (null/empty).
 * The caller decides how to surface a write failure; this helper never logs secrets.
 */
export async function appendUsage(logPath, entry, {
  appendFileImpl = appendFile,
  mkdirImpl = mkdir,
  now = () => new Date(),
} = {}) {
  if (logPath === null || logPath === undefined || String(logPath).trim() === '') return false;
  await mkdirImpl(dirname(logPath), { recursive: true });
  const record = {
    ts: now().toISOString(),
    ...entry,
  };
  await appendFileImpl(logPath, JSON.stringify(record) + '\n', 'utf8');
  return true;
}
