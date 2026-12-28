import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from '../lib/config.js';
import { registerGeminiApi } from '../lib/register.js';
import { jsonResponse, makeFetcher, fakeAgent } from './helpers.mjs';

function makeContext({ answer, fetchImpl, activation } = {}) {
  const tools = new Map();
  const providers = [];
  const asked = [];
  const activations = [];
  const ctx = {
    tools: { register(tool) { tools.set(tool.name, tool); return () => {}; } },
    skills: { registerProvider(fn) { providers.push(fn); return () => {}; } },
    userQuestions: {
      async ask(request) {
        asked.push(request);
        if (typeof answer === 'function') return answer(request);
        if (answer !== undefined) return answer;
        return { answers: [] };
      },
    },
    credentials: {
      async resolve(ref) { return { value: `key-for-${ref}`, source: 'test' }; },
    },
    workingDirectory: { async ensure() { return ctx.cwd; } },
    subagents: {
      async startActivation(request) {
        activations.push(request);
        if (activation) return activation;
        return {
          childId: request.childId ?? 'child-1',
          name: 'gemini-child',
          result: Promise.resolve({ output: [{ type: 'text', text: '子代理结果' }], stopReason: 'completed' }),
          dispose: async () => {},
        };
      },
    },
    cwd: '/tmp',
  };
  return { ctx, tools, providers, asked, activations };
}

function setup({ answer, fetchImpl, activation, cwd, config = {}, usageLog = false } = {}) {
  const env = makeContext({ answer, fetchImpl, activation });
  env.ctx.cwd = cwd ?? '/tmp';
  registerGeminiApi(env.ctx, resolveConfig({ apiBase: 'https://gemini.test', usageLog, ...config }), {
    defineTool: (definition) => definition,
    credentialRef: (x) => x,
    fetchImpl,
    sleep: async () => {},
    skillProvider: { name: 'gemini-multimodal' },
  });
  return env;
}

function exec(agent = fakeAgent()) {
  return { agent, signal: new AbortController().signal };
}

test('plugin registers the three tools and the skill provider only when enabled', () => {
  const env = setup();
  assert.deepEqual([...env.tools.keys()].sort(), ['gemini_analyze', 'gemini_delegate', 'gemini_generate', 'gemini_models']);
  assert.equal(env.providers.length, 1);
  const provider = env.providers[0]();
  assert.equal(provider.name, 'gemini-multimodal');

  const disabled = setup({ config: { enabled: false } });
  assert.equal(disabled.tools.size, 0);
  assert.equal(disabled.providers.length, 0);
});

test('analyze asks for consent and sends files only after approval', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const fetchImpl = makeFetcher([
      jsonResponse({ candidates: [{ content: { parts: [{ text: '模型回答' }] }, finishReason: 'STOP' }] }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Hydrogen'] }] },
    });
    const tool = env.tools.get('gemini_analyze');
    const output = await tool.execute({ prompt: '读一下', files: [{ path: 'note.txt' }] }, exec());
    assert.match(output, /Gemini gemini-4-hydrogen 的分析结果/);
    assert.match(output, /模型回答/);
    assert.equal(env.asked.length, 1);
    assert.match(env.asked[0].questions[0].question, /note\.txt/);
    assert.deepEqual(env.asked[0].questions[0].options.map((o) => o.label), [
      'Gemini 4 Neon',
      'Gemini 4 Hydrogen',
      'Gemini Helium',
      'Gemini 4 Carbon',
      '由智能体自行选择',
      '不调用 Gemini',
    ]);
    const body = JSON.parse(fetchImpl.calls[0].options.body);
    assert.equal(body.contents[0].parts[0].text, '读一下');
    assert.equal(fetchImpl.calls[0].options.headers['x-goog-api-key'], 'key-for-GOOGLE_API_KEY');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('timed consent pending is not treated as refusal and sends nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const fetchImpl = makeFetcher([]);
    const env = setup({ cwd: dir, fetchImpl, answer: () => { throw new Error('ask should not run'); } });
    env.ctx.userQuestions.askTimed = async () => ({ pending: true, callId: 'call-1' });
    const output = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', files: [{ path: 'note.txt' }] },
      { agent: fakeAgent(), signal: new AbortController().signal, callId: 'call-1' },
    );
    assert.match(output, /等待用户选择超时/);
    assert.equal(fetchImpl.calls.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('declined consent sends nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const fetchImpl = makeFetcher([]);
    const env = setup({ cwd: dir, fetchImpl, answer: { answers: [{ id: 'gemini-consent', selected: [] }] } });
    const output = await env.tools.get('gemini_analyze').execute({ prompt: 'x', files: [{ path: 'note.txt' }] }, exec());
    assert.match(output, /用户没有同意/);
    assert.equal(fetchImpl.calls.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unapproved subagent is refused without asking or sending', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const fetchImpl = makeFetcher([]);
    const env = setup({ cwd: dir, fetchImpl, answer: () => { throw new Error('should not ask'); } });
    const agent = fakeAgent({ session: { header: { origin: 'subagent' } } });
    const output = await env.tools.get('gemini_analyze').execute({ prompt: 'x', files: [{ path: 'note.txt' }] }, exec(agent));
    assert.match(output, /不是经用户同意的 gemini_delegate/);
    assert.equal(env.asked.length, 0);
    assert.equal(fetchImpl.calls.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a child approved by gemini_delegate may call analyze without asking', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const fetchImpl = makeFetcher([
      jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    let childId;
    let childOutcome;
    env.ctx.subagents.startActivation = async (request) => {
      childId = request.childId;
      const childAgent = { id: request.childId, session: { header: { origin: 'subagent', delegationDepth: 1 } } };
      childOutcome = await env.tools.get('gemini_analyze').execute(
        { prompt: 'child', files: [{ path: 'note.txt' }] },
        { agent: childAgent, signal: new AbortController().signal },
      );
      return {
        childId: request.childId,
        name: 'gemini-child',
        result: Promise.resolve({ output: [{ type: 'text', text: '子代理结果' }], stopReason: 'completed' }),
        dispose: async () => {},
      };
    };
    const output = await env.tools.get('gemini_delegate').execute({ task: 't', files: [] }, exec(fakeAgent()));
    assert.match(childOutcome, /Gemini gemini-4-neon 的分析结果/);
    assert.match(output, /子代理结果/);
    assert.equal(env.asked.length, 1);
    assert.equal(fetchImpl.calls.length, 1);
    assert.match(childId, /^[0-9a-f-]{36}$/);
    const again = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', files: [{ path: 'note.txt' }] },
      exec({ id: childId, session: { header: { origin: 'subagent', delegationDepth: 1 } } }),
    );
    assert.match(again, /不是经用户同意的 gemini_delegate/);
    assert.equal(fetchImpl.calls.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('delegate asks, spawns a google/gemini-4-neon child, waits and disposes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'shot.png'), 'not-really-a-png');
    let disposed = false;
    const activation = {
      childId: 'child-1',
      name: 'gemini-child',
      result: Promise.resolve({ output: [{ type: 'text', text: '子代理结果' }], stopReason: 'completed' }),
      dispose: async () => { disposed = true; },
    };
    const env = setup({
      cwd: dir,
      fetchImpl: makeFetcher([]),
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
      activation,
    });
    const agent = fakeAgent();
    const output = await env.tools.get('gemini_delegate').execute({
      task: '看截图并修复布局',
      files: [{ path: 'shot.png' }],
    }, exec(agent));
    assert.match(output, /子代理结果/);
    assert.equal(env.asked.length, 1);
    assert.equal(env.activations.length, 1);
    const req = env.activations[0];
    assert.equal(req.provider, 'spawn');
    assert.equal(req.delivery, 'caller');
    assert.equal(req.parent, agent);
    assert.equal(req.cwd, dir);
    assert.deepEqual(req.agentOptions, { provider: 'google', model: 'gemini-4-neon', reasoningEffort: 'high' });
    assert.match(req.childId, /^[0-9a-f-]{36}$/);
    assert.match(req.prompt[0].text, /看截图并修复布局/);
    assert.match(req.prompt[0].text, /shot\.png/);
    assert.equal(disposed, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('delegate refuses to nest from a subagent', async () => {
  const env = setup({ fetchImpl: makeFetcher([]) });
  const agent = fakeAgent({ session: { header: { delegationDepth: 1 } } });
  await assert.rejects(
    () => env.tools.get('gemini_delegate').execute({ task: 'x' }, exec(agent)),
    /子代理不能再委派/,
  );
  assert.equal(env.activations.length, 0);
});

test('gemini_generate writes the generated image under the session cwd', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    const png = Buffer.from('fake-image');
    const fetchImpl = makeFetcher([
      jsonResponse({
        id: 'interaction-image-1',
        status: 'completed',
        steps: [{
          type: 'model_output',
          content: [{ type: 'image', mime_type: 'image/png', data: png.toString('base64') }],
        }],
        usage: { total_tokens: 20, total_input_tokens: 5, total_output_tokens: 15 },
      }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      answer: { answers: [{ id: 'gemini-consent', selected: ['开始生成（gemini-nano-banana-3）'] }] },
    });
    const output = await env.tools.get('gemini_generate').execute({ kind: 'image', prompt: '画一只狐狸' }, exec());
    assert.match(output, /生成文件/);
    assert.match(output, /用量：输入 5，输出 15，合计 20 tokens/);
    const line = output.split('\n').find((l) => l.startsWith('- '));
    const filePath = line.slice(2).split('（')[0];
    assert.ok(filePath.startsWith(join(dir, 'gemini-output')));
    assert.deepEqual(await readFile(filePath), png);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('gemini_generate rejects 3d and unknown kinds before asking', async () => {
  const env = setup({ fetchImpl: makeFetcher([]) });
  await assert.rejects(
    () => env.tools.get('gemini_generate').execute({ kind: '3d', prompt: 'x' }, exec()),
    /3D 请用 gemini_delegate/,
  );
  assert.equal(env.asked.length, 0);
});

test('usage ledger records ok and declined calls without secrets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-usage-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const logPath = join(dir, 'logs', 'usage.jsonl');
    const fetchImpl = makeFetcher([
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, totalTokenCount: 15 },
      }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      usageLog: logPath,
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    const output = await env.tools.get('gemini_analyze').execute({ prompt: 'x', files: [{ path: 'note.txt' }] }, exec());
    assert.match(output, /用量：输入 12，输出 3，合计 15 tokens/);
    const declinedEnv = setup({
      cwd: dir,
      fetchImpl: makeFetcher([]),
      usageLog: logPath,
      answer: { answers: [{ id: 'gemini-consent', selected: [] }] },
    });
    await declinedEnv.tools.get('gemini_analyze').execute({ prompt: 'x', files: [{ path: 'note.txt' }] }, exec());
    const records = (await readFile(logPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(records.length, 2);
    assert.equal(records[0].tool, 'gemini_analyze');
    assert.equal(records[0].status, 'ok');
    assert.equal(records[0].model, 'gemini-4-neon');
    assert.equal(records[0].fileCount, 1);
    assert.equal(records[0].usage.totalTokenCount, 15);
    assert.equal(Number.isInteger(records[0].durationMs), true);
    assert.ok(Math.abs(records[0].estimatedCostUsd - 0.000081) < 1e-9);
    assert.equal(records[1].status, 'declined');
    assert.equal(records[1].reason, 'skipped');
    assert.equal(JSON.stringify(records).includes('hello'), false);
    assert.equal(JSON.stringify(records).includes('key-for-'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('usage ledger records failed calls with error code', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-usage-err-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const logPath = join(dir, 'usage.jsonl');
    const env = setup({
      cwd: dir,
      usageLog: logPath,
      fetchImpl: makeFetcher([jsonResponse({ error: { message: 'no credits' } }, 402)]),
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    await assert.rejects(
      () => env.tools.get('gemini_analyze').execute({ prompt: 'x', files: [{ path: 'note.txt' }] }, exec()),
      /CREDITS_EXHAUSTED|402|no credits/,
    );
    const records = (await readFile(logPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(records.length, 1);
    assert.equal(records[0].status, 'error');
    assert.deepEqual(records[0].error, { code: 'CREDITS_EXHAUSTED', status: 402 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('daily budget blocks before asking or sending', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-budget-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello');
    const logPath = join(dir, 'usage.jsonl');
    await writeFile(logPath, JSON.stringify({
      ts: new Date().toISOString(),
      tool: 'gemini_analyze',
      status: 'ok',
      estimatedCostUsd: 1,
    }) + '\n');
    const fetchImpl = makeFetcher([]);
    const env = setup({
      cwd: dir,
      usageLog: logPath,
      config: { budget: { enabled: true, maxEstimatedUsdPerDay: 0.5 } },
      fetchImpl,
      answer: () => { throw new Error('should not ask'); },
    });
    const output = await env.tools.get('gemini_analyze').execute({ prompt: 'x', files: [{ path: 'note.txt' }] }, exec());
    assert.match(output, /今日估算花费已达上限/);
    assert.equal(env.asked.length, 0);
    assert.equal(fetchImpl.calls.length, 0);
    const records = (await readFile(logPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(records.at(-1).status, 'blocked');
    assert.equal(records.at(-1).reason, 'budget-usd-day');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('daily call budget blocks the second call', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-budget-calls-'));
  try {
    const logPath = join(dir, 'usage.jsonl');
    const firstFetch = makeFetcher([
      jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
    ]);
    const first = setup({
      cwd: dir,
      usageLog: logPath,
      config: { budget: { enabled: true, maxCallsPerDay: 1 } },
      fetchImpl: firstFetch,
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    await first.tools.get('gemini_analyze').execute({ prompt: 'x', files: [] }, exec());
    const secondFetch = makeFetcher([]);
    const second = setup({
      cwd: dir,
      usageLog: logPath,
      config: { budget: { enabled: true, maxCallsPerDay: 1 } },
      fetchImpl: secondFetch,
      answer: () => { throw new Error('should not ask'); },
    });
    const output = await second.tools.get('gemini_analyze').execute({ prompt: 'x', files: [] }, exec());
    assert.match(output, /调用次数已达上限/);
    assert.equal(second.asked.length, 0);
    assert.equal(secondFetch.calls.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a known per-request price is checked against the single-call cap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-budget-call-'));
  try {
    const fetchImpl = makeFetcher([]);
    const env = setup({
      cwd: dir,
      usageLog: join(dir, 'usage.jsonl'),
      config: { budget: { enabled: true, maxEstimatedUsdPerCall: 0.05 } },
      fetchImpl,
      answer: () => { throw new Error('should not ask'); },
    });
    const output = await env.tools.get('gemini_generate').execute({ kind: 'music', prompt: 'x' }, exec());
    assert.match(output, /单价估算.*单次上限/);
    assert.equal(env.asked.length, 0);
    assert.equal(fetchImpl.calls.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('budget enabled without a usage ledger fails closed', async () => {
  const env = setup({
    usageLog: false,
    config: { budget: { enabled: true, maxCallsPerDay: 1 } },
    fetchImpl: makeFetcher([]),
    answer: () => { throw new Error('should not ask'); },
  });
  const output = await env.tools.get('gemini_analyze').execute({ prompt: 'x', files: [] }, exec());
  assert.match(output, /usageLog 被禁用/);
  assert.equal(env.asked.length, 0);
});

test('gemini_generate validates and passes image options', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-imgopts-'));
  try {
    const fetchImpl = makeFetcher([
      jsonResponse({
        id: 'i1',
        status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') }] }],
      }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      answer: { answers: [{ id: 'gemini-consent', selected: ['开始生成（gemini-nano-banana-3）'] }] },
    });
    const output = await env.tools.get('gemini_generate').execute({
      kind: 'image',
      prompt: 'x',
      aspect_ratio: '16:9',
      image_size: '2k',
      background: 'transparent',
    }, exec());
    const body = JSON.parse(fetchImpl.calls[0].options.body);
    assert.deepEqual(body.response_format, {
      type: 'image',
      aspect_ratio: '16:9',
      image_size: '2K',
      background: 'transparent',
    });
    assert.match(output, /aspectRatio=16:9/);
    assert.match(output, /imageSize=2K/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('invalid generation options fail before asking or sending', async () => {
  const env = setup({
    fetchImpl: makeFetcher([]),
    answer: () => { throw new Error('should not ask'); },
  });
  await assert.rejects(
    () => env.tools.get('gemini_generate').execute({ kind: 'image', prompt: 'x', aspect_ratio: '99:1' }, exec()),
    /aspect_ratio/,
  );
  await assert.rejects(
    () => env.tools.get('gemini_generate').execute({ kind: 'video', prompt: 'x', duration: '2s' }, exec()),
    /3–15/,
  );
  await assert.rejects(
    () => env.tools.get('gemini_generate').execute({ kind: 'video', prompt: 'x', image_size: '2K' }, exec()),
    /只用于图像/,
  );
  assert.equal(env.asked.length, 0);
});

test('gemini_generate passes normalized video options', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-vidopts-'));
  try {
    const video = Buffer.from('v');
    const fetchImpl = makeFetcher([
      jsonResponse({
        id: 'v1',
        status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: video.toString('base64') }] }],
      }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      answer: { answers: [{ id: 'gemini-consent', selected: ['开始生成（gemini-omni-1.2-flash）'] }] },
    });
    const output = await env.tools.get('gemini_generate').execute({
      kind: 'video',
      prompt: 'x',
      aspect_ratio: '9:16',
      resolution: '1080p',
      duration: '6',
    }, exec());
    const body = JSON.parse(fetchImpl.calls[0].options.body);
    assert.deepEqual(body.response_format, {
      type: 'video',
      aspect_ratio: '9:16',
      resolution: '1080p',
      duration: '6s',
    });
    assert.match(output, /duration=6s/);
    assert.match(output, /生成文件/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('delegate disposes and logs when the activation result rejects', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-delegate-err-'));
  try {
    const logPath = join(dir, 'usage.jsonl');
    let disposed = false;
    const activation = {
      childId: 'child-err',
      name: 'gemini-child',
      result: Promise.reject(new Error('child failed')),
      dispose: async () => { disposed = true; },
    };
    const env = setup({
      cwd: dir,
      usageLog: logPath,
      activation,
      fetchImpl: makeFetcher([]),
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    await assert.rejects(
      () => env.tools.get('gemini_delegate').execute({ task: 'x', files: [] }, exec()),
      /child failed/,
    );
    assert.equal(disposed, true);
    const records = (await readFile(logPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(records.at(-1).tool, 'gemini_delegate');
    assert.equal(records.at(-1).status, 'error');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('delegate logs when startActivation rejects before an activation exists', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-delegate-spawnerr-'));
  try {
    const logPath = join(dir, 'usage.jsonl');
    const env = setup({
      cwd: dir,
      usageLog: logPath,
      fetchImpl: makeFetcher([]),
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    env.ctx.subagents.startActivation = async () => { throw new Error('spawn failed'); };
    await assert.rejects(
      () => env.tools.get('gemini_delegate').execute({ task: 'x', files: [] }, exec()),
      /spawn failed/,
    );
    const records = (await readFile(logPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(records.at(-1).tool, 'gemini_delegate');
    assert.equal(records.at(-1).status, 'error');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('root may pick "由智能体自行选择" to accept with the requested model', async () => {
  const fetchImpl = makeFetcher([
    jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
  ]);
  const env = setup({
    fetchImpl,
    answer: { answers: [{ id: 'gemini-consent', selected: ['由智能体自行选择'] }] },
  });
  const output = await env.tools.get('gemini_analyze').execute({ prompt: 'x', model: 'gemini-4-hydrogen', files: [] }, exec());
  assert.match(output, /Gemini gemini-4-hydrogen 的分析结果/);
  const labels = env.asked[0].questions[0].options.map((option) => option.label);
  assert.deepEqual(labels, [
    'Gemini 4 Hydrogen',
    'Gemini 4 Neon',
    'Gemini Helium',
    'Gemini 4 Carbon',
    '由智能体自行选择',
    '不调用 Gemini',
  ]);
  assert.equal(fetchImpl.calls.length, 1);
  assert.match(fetchImpl.calls[0].url, /gemini-4-hydrogen/);
});

test('gemini_delegate cancels, disposes and logs when its call signal aborts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-delegate-cancel-'));
  try {
    const logPath = join(dir, 'usage.jsonl');
    const controller = new AbortController();
    let disposed = false;
    let startedResolve;
    const started = new Promise((resolve) => { startedResolve = resolve; });
    const env = setup({
      cwd: dir,
      usageLog: logPath,
      fetchImpl: makeFetcher([]),
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    env.ctx.subagents.startActivation = async () => {
      startedResolve();
      return {
        childId: 'child-cancel',
        name: 'gemini-child',
        result: new Promise(() => {}),
        dispose: async () => { disposed = true; },
      };
    };
    const promise = env.tools.get('gemini_delegate').execute(
      { task: 'x', files: [] },
      { agent: fakeAgent(), signal: controller.signal, callId: 'call-cancel' },
    );
    await started;
    controller.abort();
    await assert.rejects(promise, /已取消/);
    assert.equal(disposed, true);
    const records = (await readFile(logPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(records.at(-1).tool, 'gemini_delegate');
    assert.equal(records.at(-1).status, 'error');
    assert.equal(records.at(-1).error.code, 'ABORTED');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('gemini_models returns the live catalog, newest first, with notes', async () => {
  const fetchImpl = makeFetcher([
    jsonResponse({ models: [
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'], description: 'old' },
      { name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', supportedGenerationMethods: ['generateContent'], description: 'x' },
      { name: 'models/gemini-helium', displayName: 'Gemini Helium', supportedGenerationMethods: ['generateContent'], description: 'helium desc' },
      { name: 'models/gemini-embedding-1', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
    ] }),
  ]);
  const env = setup({ fetchImpl });
  const out = await env.tools.get('gemini_models').execute({}, exec());
  const a = out.indexOf('gemini-4-neon');
  const b = out.indexOf('gemini-helium');
  const c = out.indexOf('gemini-2.5-flash');
  assert.ok(a >= 0 && b > a && c > b, out);
  assert.match(out, /Helium 轻量高速档/);
  assert.ok(!out.includes('gemini-embedding-1'), out);
  assert.match(out, /## 推荐（当前代/);
  assert.match(out, /## 较旧（过时/);
  assert.match(out, /只把合适的 1–3 个 id 作为 candidates/);
});

test('candidates from gemini_models become consent options with their notes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'a.txt'), 'hello');
    const fetchImpl = makeFetcher([
      jsonResponse({ models: [
        { name: 'models/gemini-helium', displayName: 'Gemini Helium', supportedGenerationMethods: ['generateContent'], description: 'helium' },
        { name: 'models/gemini-4-carbon', displayName: 'Gemini 4 Carbon', supportedGenerationMethods: ['generateContent'], description: 'carbon' },
      ] }),
      jsonResponse({ candidates: [{ content: { parts: [{ text: 'hélium 回答' }] }, finishReason: 'STOP' }] }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini Helium'] }] },
    });
    const out = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', files: [{ path: 'a.txt' }], candidates: ['gemini-helium'] },
      exec(),
    );
    assert.match(out, /gemini-helium/);
    assert.deepEqual(env.asked[0].questions[0].options.map((o) => o.label), [
      'Gemini Helium',
      'Gemini 4 Neon',
      '由智能体自行选择',
      '不调用 Gemini',
    ]);
    assert.match(env.asked[0].questions[0].options[0].description, /高速档/);
    assert.match(env.asked[0].questions[0].options[0].description, /花销：输入 \$1\.50 \/ 输出 \$7\.50 每百万 token/);
    assert.match(env.asked[0].questions[0].options[0].description, /状态：当前代/);
    assert.match(fetchImpl.calls[1].url, /gemini-helium/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('default consent options fold outdated models, keeping only current-generation picks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'a.txt'), 'hello');
    const fetchImpl = makeFetcher([
      jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      config: { allowedModels: ['gemini-4-neon', 'gemini-2.5-flash', 'gemini-4-argon', 'gemini-helium'] },
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    });
    const out = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', files: [{ path: 'a.txt' }] },
      exec(),
    );
    assert.match(out, /Gemini gemini-4-neon 的分析结果/);
    const options = env.asked[0].questions[0].options;
    assert.deepEqual(options.map((o) => o.label), [
      'Gemini 4 Neon',
      'Gemini Helium',
      '由智能体自行选择',
      '不调用 Gemini',
    ]);
    assert.match(options[0].description, /编码与 agentic 主力/);
    assert.match(options[0].description, /花销：输入 \$3 \/ 输出 \$15 每百万 token/);
    assert.ok(!options.some((o) => /2\.5|Argon/.test(JSON.stringify(o))), JSON.stringify(options));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('an explicit outdated model stays in the options and is marked 过时', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'a.txt'), 'hello');
    const fetchImpl = makeFetcher([
      jsonResponse({ candidates: [{ content: { parts: [{ text: '旧模型回答' }] }, finishReason: 'STOP' }] }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      config: { allowedModels: ['gemini-4-neon', 'gemini-2.5-flash'] },
      answer: { answers: [{ id: 'gemini-consent', selected: ['gemini-2.5-flash'] }] },
    });
    const out = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', model: 'gemini-2.5-flash', files: [{ path: 'a.txt' }] },
      exec(),
    );
    assert.match(out, /Gemini gemini-2.5-flash 的分析结果/);
    const options = env.asked[0].questions[0].options;
    assert.deepEqual(options.map((o) => o.label), [
      'gemini-2.5-flash',
      'Gemini 4 Neon',
      '由智能体自行选择',
      '不调用 Gemini',
    ]);
    assert.match(options[0].description, /^【过时】/);
    assert.match(options[0].description, /价格未在插件登记，以 Google 官方价目为准/);
    assert.match(options[1].description, /状态：当前代/);
    assert.match(fetchImpl.calls[0].url, /gemini-2\.5-flash/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('explicit candidates that include an outdated model keep it and mark it 过时', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'a.txt'), 'hello');
    const fetchImpl = makeFetcher([
      jsonResponse({ models: [
        { name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', supportedGenerationMethods: ['generateContent'], description: 'neon' },
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'], description: 'old' },
      ] }),
      jsonResponse({ candidates: [{ content: { parts: [{ text: '旧候选回答' }] }, finishReason: 'STOP' }] }),
    ]);
    const env = setup({
      cwd: dir,
      fetchImpl,
      answer: { answers: [{ id: 'gemini-consent', selected: ['Gemini 2.5 Flash'] }] },
    });
    const out = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', files: [{ path: 'a.txt' }], candidates: ['gemini-2.5-flash'] },
      exec(),
    );
    assert.match(out, /Gemini gemini-2.5-flash 的分析结果/);
    const options = env.asked[0].questions[0].options;
    assert.deepEqual(options.map((o) => o.label), [
      'Gemini 2.5 Flash',
      'Gemini 4 Neon',
      '由智能体自行选择',
      '不调用 Gemini',
    ]);
    assert.match(options[0].description, /^【过时】/);
    assert.match(options[0].description, /价格未在插件登记，以 Google 官方价目为准/);
    assert.match(options[1].description, /花销：输入 \$3 \/ 输出 \$15 每百万 token/);
    assert.match(fetchImpl.calls[1].url, /gemini-2\.5-flash/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('tool descriptions tell the main session to fold models and pass 1–3 candidates', () => {
  const env = setup({ fetchImpl: makeFetcher([]) });
  const modelsDescription = env.tools.get('gemini_models').description;
  assert.match(modelsDescription, /1–3/);
  assert.match(modelsDescription, /fold away outdated models/);
  assert.match(modelsDescription, /strengths and cost/);
  for (const name of ['gemini_analyze', 'gemini_delegate']) {
    const desc = env.tools.get(name).parameters.candidates.description;
    assert.match(desc, /1–3 个/);
    assert.match(desc, /折叠掉过时/);
    assert.match(desc, /特色与花销/);
    assert.match(desc, /标注「过时」/);
  }
});

test('custom answer defers to the main session; confirmed:true asks the final confirmation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-reg-'));
  try {
    await writeFile(join(dir, 'a.txt'), 'hello');
    const fetchImpl = makeFetcher([
      jsonResponse({ candidates: [{ content: { parts: [{ text: '模型回答' }] }, finishReason: 'STOP' }] }),
    ]);
    let answer = { answers: [{ id: 'gemini-consent', selected: [], custom: '先只发前面两页吧，稍后再说' }] };
    const env = setup({ cwd: dir, fetchImpl, answer: () => answer });
    const out1 = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', files: [{ path: 'a.txt' }] },
      exec(),
    );
    assert.match(out1, /还不是同意/);
    assert.match(out1, /先只发前面两页吧/);
    assert.match(out1, /confirmed: true/);
    assert.equal(fetchImpl.calls.length, 0);
    answer = { answers: [{ id: 'gemini-consent', selected: ['确认执行'] }] };
    const out2 = await env.tools.get('gemini_analyze').execute(
      { prompt: 'x', files: [{ path: 'a.txt' }], confirmed: true },
      exec(),
    );
    assert.equal(env.asked.length, 2);
    assert.match(env.asked[1].questions[0].question, /最终确认/);
    assert.deepEqual(env.asked[1].questions[0].options.map((o) => o.label), ['确认执行', '不调用 Gemini']);
    assert.match(out2, /模型回答/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
