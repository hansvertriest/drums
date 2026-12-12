import type { RoleOverrideFile } from '@drums/protocol';
import type { CustomRoles, StoredCustomRole } from '../ports/custom-roles.js';

/** The `CustomRoles` port without files, for core's tests. */
export function createMemoryCustomRoles(): CustomRoles & { saved: Map<string, StoredCustomRole>; removed: string[]; overrides: Map<string, RoleOverrideFile> } {
  const saved = new Map<string, StoredCustomRole>();
  const removed: string[] = [];
  const overrides = new Map<string, RoleOverrideFile>();
  return {
    saved,
    removed,
    overrides,
    saveOverride: async (id, override) => void overrides.set(id, override),
    removeOverride: async (id) => void overrides.delete(id),
    save: async (id, role) => void saved.set(id, role),
    async remove(id) {
      saved.delete(id);
      removed.push(id);
    },
  };
}
