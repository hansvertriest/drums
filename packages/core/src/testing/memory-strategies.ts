import type { Strategies, StoredStrategy } from '../ports/strategies.js';

/** The `Strategies` port without files, for core's tests. */
export function createMemoryStrategies(): Strategies {
  const stored = new Map<string, StoredStrategy>();
  let tick = 0;
  const clone = <T>(value: T): T => structuredClone(value);
  return {
    list: async () => clone([...stored.values()]),
    get: async (id) => clone(stored.get(id)),
    async save(id, draft, source) {
      const entry = stored.get(id) ?? { id, current: 0, versions: [] };
      const version = (entry.versions.at(-1)?.version ?? 0) + 1;
      const savedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();
      stored.set(id, { ...entry, current: version, versions: [...entry.versions, { ...draft, version, savedAt, ...(source ? { source } : {}) }] });
      return version;
    },
    async remove(id) {
      const entry = stored.get(id);
      if (entry) stored.set(id, { ...entry, deleted: true });
    },
    async reset(id) {
      const entry = stored.get(id) ?? { id, current: 0, versions: [] };
      stored.set(id, { ...entry, current: 0 });
    },
  };
}
