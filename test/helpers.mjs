export function jsonResponse(body, status = 200, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

export function makeFetcher(steps) {
  const calls = [];
  let index = 0;
  async function fetchImpl(url, options) {
    calls.push({ url: String(url), options });
    if (index >= steps.length) throw new Error(`unexpected fetch call #${index + 1}: ${url}`);
    const step = steps[index++];
    if (typeof step === 'function') return step(String(url), options);
    return step;
  }
  fetchImpl.calls = calls;
  return fetchImpl;
}

export function fakeAgent(extra = {}) {
  return {
    id: 'agent-1',
    session: { header: {} },
    ...extra,
  };
}
