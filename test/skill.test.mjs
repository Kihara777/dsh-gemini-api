import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSkillProvider } from '../lib/skill.js';

test('skill provider lists and loads the embedded skill', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-skill-'));
  try {
    const file = join(dir, 'SKILL.md');
    await writeFile(file, '# 技能正文\n');
    const provider = createSkillProvider({
      name: 'gemini-multimodal',
      description: '测试技能',
      bodyUrl: pathToFileURL(file),
      resourceBasePath: dir,
      rank: 600,
    });
    assert.equal(provider.name, 'gemini-multimodal');
    const list = await provider.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'gemini-multimodal');
    assert.equal(list[0].provider, 'gemini-multimodal');
    assert.equal(list[0].rank, 600);
    assert.equal(list[0].resourceBase.kind, 'directory');
    assert.equal(list[0].resourceBase.path, dir);
    const loaded = await provider.get(list[0]);
    assert.equal(loaded.content, '# 技能正文\n');
    assert.equal(loaded.invocation.modelInvocable, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
