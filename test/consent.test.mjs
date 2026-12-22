import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentChoice, buildConsentQuestion, interpretConsent } from '../lib/consent.js';

const CHOICES = [
  { value: 'gemini-4-neon', label: 'Gemini 4 Neon', description: '默认' },
  { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', description: '省钱' },
];
const FILES = [{ path: 'src/a.png', mimeType: 'image/png', size: 123 }];

test('question lists files, model choices, and privacy warning', () => {
  const q = buildConsentQuestion({
    action: '分析截图',
    target: 'Google Gemini（AI Studio）',
    files: FILES,
    choices: CHOICES,
  });
  assert.equal(q.id, 'gemini-consent');
  assert.match(q.question, /src\/a\.png/);
  assert.match(q.question, /image\/png/);
  assert.match(q.question, /离开本机/);
  assert.deepEqual(q.options.map((o) => o.label), ['Gemini 4 Neon', 'Gemini 4 Hydrogen', '不调用 Gemini']);
});

test('selected model is accepted', () => {
  const verdict = interpretConsent(
    { answers: [{ id: 'gemini-consent', selected: ['Gemini 4 Hydrogen'] }] },
    CHOICES,
  );
  assert.deepEqual(verdict, { decision: 'accept', value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' });
});

test('skipped, declined, unrecognized and missing answers all refuse', () => {
  assert.equal(interpretConsent({ answers: [{ id: 'gemini-consent', selected: [] }] }, CHOICES).decision, 'declined');
  assert.equal(interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: '随便' }] }, CHOICES).reason, 'unrecognized-answer');
  assert.equal(interpretConsent({ answers: [{ id: 'gemini-consent', selected: ['不调用 Gemini'] }] }, CHOICES).reason, 'declined');
  assert.equal(interpretConsent({ answers: [{ id: 'gemini-consent', selected: ['别的'] }] }, CHOICES).reason, 'unrecognized-answer');
  assert.equal(interpretConsent(undefined, CHOICES).decision, 'declined');
});

test('answer item is located by id, not just order', () => {
  const verdict = interpretConsent(
    { answers: [{ id: 'other', selected: ['不调用 Gemini'] }, { id: 'gemini-consent', selected: ['Gemini 4 Neon'] }] },
    CHOICES,
  );
  assert.equal(verdict.decision, 'accept');
  assert.equal(verdict.value, 'gemini-4-neon');
});

test('custom text naming a model or a plain yes is accepted', () => {
  assert.deepEqual(
    interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: '同意' }] }, CHOICES),
    { decision: 'accept', value: 'gemini-4-neon', label: 'Gemini 4 Neon', custom: '同意', defaulted: true },
  );
  assert.equal(
    interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: '用 Hydrogen' }] }, CHOICES).value,
    'gemini-4-hydrogen',
  );
  assert.equal(
    interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: '用 gemini-4-neon 吧' }] }, CHOICES).value,
    'gemini-4-neon',
  );
});

test('custom negative answers decline and unknown custom text stays refused', () => {
  assert.equal(
    interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: '跳过' }] }, CHOICES).reason,
    'declined',
  );
  assert.equal(
    interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: '不调用 Gemini' }] }, CHOICES).reason,
    'declined',
  );
  assert.equal(
    interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: '随便看看' }] }, CHOICES).reason,
    'unrecognized-answer',
  );
});

test('agent choice sits beside the model options and is accepted', () => {
  const choices = [...CHOICES, agentChoice('gemini-4-neon')];
  const q = buildConsentQuestion({
    action: '分析截图',
    target: 'Google Gemini（AI Studio）',
    files: FILES,
    choices,
  });
  assert.deepEqual(q.options.map((o) => o.label), [
    'Gemini 4 Neon',
    'Gemini 4 Hydrogen',
    '由智能体自行选择',
    '不调用 Gemini',
  ]);
  assert.deepEqual(
    interpretConsent({ answers: [{ id: 'gemini-consent', selected: ['由智能体自行选择'] }] }, choices),
    { decision: 'accept', value: 'gemini-4-neon', label: '由智能体自行选择' },
  );
  for (const text of ['由智能体自行选择', '智能体自行决定', '让智能体来选', 'agent choose']) {
    assert.equal(
      interpretConsent({ answers: [{ id: 'gemini-consent', selected: [], custom: text }] }, choices).value,
      'gemini-4-neon',
      text,
    );
  }
});
