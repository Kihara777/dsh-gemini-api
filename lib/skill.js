import { readFile } from 'node:fs/promises';

/**
 * Build the embedded-skill provider for ctx.skills.registerProvider().
 * Mirrors the bundled skill provider shape used by @deepseek-ai/dsh-skill-badge.
 */
export function createSkillProvider({
  name,
  description,
  bodyUrl,
  resourceBasePath,
  rank,
  source = 'bundled',
  invocation = { modelInvocable: true, userInvocable: true },
}) {
  const providerName = name;
  const resourceBase = { kind: 'directory', path: resourceBasePath };
  const candidate = {
    name,
    description,
    invocation: { ...invocation },
    provider: providerName,
    source,
    resourceBase,
    rank,
    locator: bodyUrl,
  };
  const provider = {
    name: providerName,
    list: () => Promise.resolve([candidate]),
    async get(_candidate) {
      const content = await readFile(bodyUrl, 'utf8');
      return {
        name: candidate.name,
        description: candidate.description,
        invocation: { ...candidate.invocation },
        provider: candidate.provider,
        source: candidate.source,
        resourceBase,
        content,
      };
    },
  };
  return provider;
}
