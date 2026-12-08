import type { RolePromptVersion } from '@drums/protocol';
import type { RolePrompts } from '../ports/role-prompts.js';

/** The `RolePrompts` port without files, for core's tests. */
export function createMemoryRolePrompts(): RolePrompts & { forget(role: string, version: number): void } {
  const saved = new Map<string, Array<RolePromptVersion & { approach: string }>>();
  const current = new Map<string, number>();
  let tick = 0;
  return {
    current: async (role) => current.get(role) ?? 0,
    get: async (role, version) => saved.get(role)?.find((entry) => entry.version === version)?.approach,
    history: async (role) => (saved.get(role) ?? []).map(({ version, savedAt, source }) => ({ version, savedAt, ...(source ? { source } : {}) })),
    async save(role, approach, source) {
      const list = saved.get(role) ?? [];
      const version = list.length + 1;
      saved.set(role, [...list, { version, savedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString(), approach, ...(source ? { source } : {}) }]);
      current.set(role, version);
      return version;
    },
    reset: async (role) => void current.set(role, 0),
    /** As if someone deleted the file of that version. */
    forget(role, version) {
      saved.set(role, (saved.get(role) ?? []).filter((entry) => entry.version !== version));
    },
  };
}
