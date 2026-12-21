import { describeFiles } from './files.js';

export const CONSENT_QUESTION_ID = 'gemini-consent';

/**
 * Build one consent question for a paid Google AI Studio call.
 * choices: [{ value, label, description? }]
 */
export function buildConsentQuestion({ action, target, files, choices, declineLabel = '不调用 Gemini' }) {
  const options = choices.map((c) => ({
    label: c.label,
    ...(c.description === undefined ? {} : { description: c.description }),
  }));
  options.push({
    label: declineLabel,
    description: '不发送任何文件，继续用当前模型处理。',
  });
  const question = [
    `是否调用 ${target}？`,
    `操作：${action}`,
    '将发送给 Google AI Studio 的内容：',
    describeFiles(files),
    '注意：这些文件会离开本机发送到 Google，可能产生费用。',
  ].join('\n');
  return { id: CONSENT_QUESTION_ID, header: '调用 Gemini', question, options };
}

/**
 * Interpret the answer batch. Anything other than an explicit choice is a refusal:
 * empty selected (skipped), "不调用 Gemini", an unrecognized label, or no answer.
 */
export function interpretConsent(answer, choices, declineLabel = '不调用 Gemini') {
  const item = Array.isArray(answer?.answers)
    ? (answer.answers.find((a) => a?.id === CONSENT_QUESTION_ID) ?? answer.answers[0])
    : answer;
  if (item === undefined || item === null) return { decision: 'declined', reason: 'no-answer' };
  const selected = Array.isArray(item.selected) ? item.selected : [];
  if (selected.length === 0) {
    return {
      decision: 'declined',
      reason: typeof item.custom === 'string' && item.custom.trim() !== ''
        ? 'unrecognized-answer'
        : 'skipped',
      custom: item.custom,
    };
  }
  const label = selected[0];
  if (label === declineLabel) return { decision: 'declined', reason: 'declined' };
  const match = choices.find((c) => c.label === label);
  if (match !== undefined) return { decision: 'accept', value: match.value, label };
  return { decision: 'declined', reason: 'unrecognized-answer', label };
}
