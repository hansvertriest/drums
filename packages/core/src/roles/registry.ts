import { createRegistry, type Registry } from '../registry/registry.js';
import { coderRole } from './coder.js';
import { designerRole } from './designer.js';
import { orchestratorRole } from './orchestrator.js';
import { researcherRole } from './researcher.js';
import { reviewerRole } from './reviewer.js';
import type { RoleDefinition } from './role-definition.js';
import { scoperRole } from './scoper.js';
import { standardShared } from './shared.js';

/** Add a role: one new file in this folder, one line here. */
export const roles: readonly RoleDefinition[] = [scoperRole, researcherRole, designerRole, coderRole, reviewerRole, orchestratorRole];

export type RoleRegistry = Registry<RoleDefinition>;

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
  const registry = createRegistry('role', entries);
  return { ...registry, get: (id) => (registry.has(id) ? registry.get(id) : missingRole(id)) };
}
