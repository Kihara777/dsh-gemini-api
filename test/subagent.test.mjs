import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSubagentAgent, buildDelegatePrompt, extractTextBlocks } from '../lib/subagent.js';

test('subagent detection follows delegationDepth and origin', () => {
  assert.equal(isSubagentAgent({ session: { header: {} } }), false);
  assert.equal(isSubagentAgent({ session: { header: { delegationDepth: 1 } } }), true);
  assert.equal(isSubagentAgent({ session: { header: { origin: 'subagent' } } }), true);
  assert.equal(isSubagentAgent({ delegationDepth: 2, session: { header: {} } }), true);
  assert.equal(isSubagentAgent(undefined), false);
});

test('delegate prompt includes task, absolute files, tools and 3D hint', () => {
  const prompt = buildDelegatePrompt({
    task: '读这张截图并修复布局',
    files: [{ absolutePath: '/tmp/a.png', mimeType: 'image/png', size: 100 }],
    model: 'gemini-4-neon',
  });
  assert.match(prompt, /读这张截图并修复布局/);
  assert.match(prompt, /\/tmp\/a\.png/);
  assert.match(prompt, /gemini_analyze/);
  assert.match(prompt, /gemini_generate/);
  assert.match(prompt, /blender/);
  assert.match(prompt, /google\/gemini-4-neon/);
});

test('delegate prompt handles no files', () => {
  const prompt = buildDelegatePrompt({ task: 'x', files: [], model: 'm' });
  assert.match(prompt, /没有附文件/);
});

test('extractTextBlocks joins text blocks and ignores others', () => {
  assert.equal(extractTextBlocks([
    { type: 'text', text: '甲' },
    { type: 'tool-call', name: 'x' },
    { type: 'text', text: '乙' },
  ]), '甲\n乙');
  assert.equal(extractTextBlocks(undefined), '');
});
