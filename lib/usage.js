import { appendFile, mkdir, readFile } from 'node:fs/promises';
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

/**
 * Read the JSONL ledger. A missing file is an empty ledger; malformed lines are
 * skipped (older writers or a torn last line must not break budget checks).
 */
export async function readUsage(logPath, { readFileImpl = readFile } = {}) {
  if (logPath === null || logPath === undefined || String(logPath).trim() === '') return [];
  let text;
  try {
    text = await readFileImpl(logPath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const records = [];
  for (const line of String(text).split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    try {
      const record = JSON.parse(trimmed);
      if (record && typeof record === 'object') records.push(record);
    } catch { /* skip malformed line */ }
  }
  return records;
}
