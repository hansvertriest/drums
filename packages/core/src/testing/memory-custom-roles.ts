import type { CustomRoles, StoredCustomRole } from '../ports/custom-roles.js';

/** The `CustomRoles` port without files, for core's tests. */
export function createMemoryCustomRoles(): CustomRoles & { saved: Map<string, StoredCustomRole>; removed: string[] } {
  const saved = new Map<string, StoredCustomRole>();
  const removed: string[] = [];
  return {
    saved,
    removed,
    save: async (id, role) => void saved.set(id, role),
    async remove(id) {
      saved.delete(id);
      removed.push(id);
    },
  };
}
