import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectFiles, detectMimeType, formatBytes } from '../lib/files.js';

test('detectMimeType uses extension or declared type', () => {
  assert.equal(detectMimeType('x/y.PNG'), 'image/png');
  assert.equal(detectMimeType('clip.MP4'), 'video/mp4');
  assert.equal(detectMimeType('a.bin', 'application/x-test'), 'application/x-test');
  assert.equal(detectMimeType('a.unknown'), null);
});

test('inspectFiles resolves relative paths and rejects bad input', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-test-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const files = await inspectFiles([{ path: 'note.txt' }], dir);
    assert.equal(files.length, 1);
    assert.equal(files[0].absolutePath, join(dir, 'note.txt'));
    assert.equal(files[0].mimeType, 'text/plain');
    assert.equal(files[0].size, 5);
    await assert.rejects(() => inspectFiles([{ path: 'missing.txt' }], dir), /文件不存在/);
    await writeFile(join(dir, 'unknown.bin'), 'x');
    await assert.rejects(() => inspectFiles([{ path: 'unknown.bin', mime_type: 42 }], dir), /无法识别文件类型/);
    await assert.rejects(() => inspectFiles([{ path: 'unknown.bin' }], dir), /无法识别文件类型/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('formatBytes renders human sizes', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024), '1.0 KiB');
  assert.equal(formatBytes(1024 * 1024), '1.00 MiB');
});
