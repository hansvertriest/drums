import { createRegistry, type Registry } from '../registry/registry.js';
import { architectRole } from './architect.js';
import { coderRole } from './coder.js';
import { designerRole } from './designer.js';
import { orchestratorRole } from './orchestrator.js';
import { researcherRole } from './researcher.js';
import { reviewerRole } from './reviewer.js';
import type { RoleDefinition } from './role-definition.js';
import { scoperRole } from './scoper.js';
import { standardShared } from './shared.js';

/** Add a role: one new file in this folder, one line here. */
export const roles: readonly RoleDefinition[] = [scoperRole, researcherRole, designerRole, architectRole, coderRole, reviewerRole, orchestratorRole];

/**
 * Built-in roles are fixed; custom ones (from `<home>/roles/<id>/role.json`) come and go while drums runs,
 * so everything that reads `has`, `list` or `get` sees a new role right away.
 */
export interface RoleRegistry extends Registry<RoleDefinition> {
  /** Defined in code, so it can't be replaced or removed. */
  isBuiltIn(id: string): boolean;
  /** A new custom role. Throws when the id is taken. */
  add(role: RoleDefinition): void;
  /** A custom role's new definition. */
  replace(role: RoleDefinition): void;
  /** A custom role is gone. Its agents get `missingRole` from then on. */
  remove(id: string): void;
}

/**
 * Stands in for a role an agent still has but the registry no longer knows, such as a custom role whose
 * folder was removed. It can only tell the user, so the workspace keeps working around it.
 */
export function missingRole(id: string): RoleDefinition {
  return {
    id,
    name: id,
    summary: `The role ${id} is no longer defined.`,
    approach: `You were started as the role "${id}", and that role's definition is gone: it was removed or can no longer be read. Tell the user so in a post, ask them to restore the role or start another agent, and stop.`,
    shared: standardShared,
    tools: ['post', 'request_input'],
  };
}

/**
 * `get` never throws: an unknown id gets `missingRole`. `has` and `list` only know the real roles, so
 * the placeholder is never offered as a target or to the role picker.
 */
export function createRoleRegistry(entries: readonly RoleDefinition[] = roles): RoleRegistry {
  const byId = new Map(createRegistry('role', entries).list().map((role) => [role.id, role]));
  const isBuiltIn = (id: string) => roles.some((role) => role.id === id);
  const custom = (id: string) => {
    if (isBuiltIn(id)) throw new Error(`Role ${id} is built in.`);
    if (!byId.has(id)) throw new Error(`Unknown role: ${id}`);
  };
  return {
    get: (id) => byId.get(id) ?? missingRole(id),
    has: (id) => byId.has(id),
    list: () => [...byId.values()],
    isBuiltIn,
    add(role) {
      if (byId.has(role.id) || isBuiltIn(role.id)) throw new Error(`Duplicate role: ${role.id}`);
      byId.set(role.id, role);
    },
    replace(role) {
      custom(role.id);
      byId.set(role.id, role);
    },
    remove(id) {
      custom(id);
      byId.delete(id);
    },
  };
}
