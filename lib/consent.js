import { describeFiles } from './files.js';

export const CONSENT_QUESTION_ID = 'gemini-consent';
export const AGENT_CHOICE_LABEL = '由智能体自行选择';

const AFFIRMATIVE = /^(?:同意|可以|好|好的|行|继续|开始|允许|调用|ok|okay|yes|y|go)$/i;
// 句首肯定也要认：「可以使用」「同意用 Gemini」这类带下文的话，旧版整串锚定会当成 unrecognized。
const AFFIRMATIVE_START = /^(?:同意|可以|好|行|继续|开始|允许|调用|没问题|嗯|对|是|ok|okay|yes|go)/i;
const NEGATIVE = /^(?:不|不要|不用|取消|拒绝|跳过|否|不调用|别|no|n|skip|stop|cancel)$/i;
// 否定词出现在句中也要先拦（「可以，但不要用 Gemini」不能被句首的「可以」放过去）。
const NEGATIVE_ANYWHERE = /(?:不|别|不要|不用|取消|拒绝|跳过|算了)/;

/** A choice that hands the model decision back to the calling agent's original/default pick. */
export function agentChoice(value, description = '由发起调用的智能体按任务和默认配置决定；不改变它本次的模型选择。') {
  return { value, label: AGENT_CHOICE_LABEL, description };
}

function normalize(text) {
  return String(text ?? '').trim().toLowerCase();
}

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

/** Match an explicit option label/id, or a custom answer naming one of them. */
function matchChoice(text, choices) {
  const wanted = normalize(text);
  if (wanted === '') return undefined;
  const exact = choices.find((c) => normalize(c.label) === wanted || normalize(String(c.value)) === wanted);
  if (exact !== undefined) return exact;
  const agentOption = choices.find((c) => c.label === AGENT_CHOICE_LABEL);
  if (agentOption !== undefined && /(?:由)?智能体.*(?:选择|决定|选)|让智能体|你(?:来)?(?:选|决定)|agent\s*(?:choose|decide|pick)/i.test(wanted)) {
    return agentOption;
  }
  // Longer labels first so "Gemini 4 Neon" wins over a shorter substring.
  for (const c of [...choices].sort((a, b) => b.label.length - a.label.length)) {
    const label = normalize(c.label);
    const value = normalize(String(c.value));
    if (label.length >= 3 && wanted.includes(label)) return c;
    if (value.length >= 3 && wanted.includes(value)) return c;
  }
  // Let people type just the short model name, e.g. "用 Neon".
  for (const c of choices) {
    const parts = normalize(c.label).split(/\s+/);
    const tail = parts[parts.length - 1];
    if (tail === undefined || tail.length < 3) continue;
    if (!wanted.includes(tail)) continue;
    const sameTail = choices.filter((x) => {
      const p = normalize(x.label).split(/\s+/);
      return p[p.length - 1] === tail;
    });
    if (sameTail.length === 1) return c;
  }
  return undefined;
}

/**
 * Interpret the answer batch. Anything other than an explicit choice is a refusal:
 * empty selected (skipped), "不调用 Gemini", an unrecognized label, or no answer.
 * Custom text is accepted when it names a choice or is a plain affirmative
 * (which picks the first/default choice); explicit negative words still refuse.
 */
export function interpretConsent(answer, choices, declineLabel = '不调用 Gemini') {
  const item = Array.isArray(answer?.answers)
    ? (answer.answers.find((a) => a?.id === CONSENT_QUESTION_ID) ?? answer.answers[0])
    : answer;
  if (item === undefined || item === null) return { decision: 'declined', reason: 'no-answer' };
  const selected = Array.isArray(item.selected) ? item.selected : [];
  const custom = typeof item.custom === 'string' ? item.custom.trim() : '';

  if (selected.length > 0) {
    const label = selected[0];
    if (label === declineLabel) return { decision: 'declined', reason: 'declined', heard: label };
    const norm = (x) => String(x ?? '').trim().toLowerCase();
    const match = choices.find((c) => c.label === label)
      ?? choices.find((c) => norm(c.label) === norm(label) || norm(String(c.value)) === norm(label));
    if (match !== undefined) return { decision: 'accept', value: match.value, label: match.label };
    return { decision: 'declined', reason: 'unrecognized-answer', label, heard: label };
  }

  if (custom === '') return { decision: 'declined', reason: 'skipped' };
  if (custom === declineLabel || NEGATIVE.test(custom) || NEGATIVE_ANYWHERE.test(custom)) {
    return { decision: 'declined', reason: 'declined', custom, heard: custom };
  }
  const matched = matchChoice(custom, choices);
  if (matched !== undefined) {
    return { decision: 'accept', value: matched.value, label: matched.label, custom };
  }
  if ((AFFIRMATIVE.test(custom) || AFFIRMATIVE_START.test(custom)) && choices.length > 0) {
    const first = choices[0];
    return { decision: 'accept', value: first.value, label: first.label, custom, defaulted: true };
  }
  return { decision: 'declined', reason: 'unrecognized-answer', custom, heard: custom.slice(0, 120) };
}
