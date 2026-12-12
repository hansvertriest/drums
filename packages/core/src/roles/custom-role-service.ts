import { CustomRoleId, MAX_APPROACH_LENGTH, RoleAccess, TaskKind, type CreateRoleRequest, type CustomRoleSettings, type RoleId, type RoleOptions, type RolePrompt } from '@drums/protocol';
import type { ArtifactKindRegistry } from '../artifacts/registry.js';
import { ConflictError, InvalidError, NotFoundError } from '../errors.js';
import type { CustomRoles, StoredCustomRole } from '../ports/custom-roles.js';
import { slugOf } from '../strategies/strategy-service.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { RoleRegistry } from './registry.js';
import type { RoleDefinition } from './role-definition.js';
import { applyOverride, overrideOf } from './role-override.js';
import type { RolePromptService } from './role-prompt-service.js';
import { standardShared } from './shared.js';

/** Taken by routes beside `/api/roles/:id`. */
const RESERVED: readonly string[] = ['options'];

export type CustomRoleService = ReturnType<typeof createCustomRoleService>;

/**
 * Roles the user makes in Settings. Each is written as role.json and added to the live registry, so it
 * is offered to the orchestrator, handovers and the role picker without a restart. A built-in's
 * definition can be edited too: only what differs from the code is written, and it can be reset.
 */
export function createCustomRoleService(deps: { roles: RoleRegistry; store: CustomRoles; tools: ToolRegistry; artifactKinds: ArtifactKindRegistry; rolePrompts: RolePromptService }) {
  const { roles, store, tools, artifactKinds, rolePrompts } = deps;

  /** What the schema can't know: the tools and artifact kind exist, and the approach fits. */
  const check = (role: StoredCustomRole) => {
    if (role.tools.length === 0) throw new InvalidError('Pick at least one tool.');
    const unknown = role.tools.filter((tool) => !tools.has(tool));
    if (unknown.length > 0) throw new InvalidError(`Unknown tool${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}.`);
    if (role.defaultArtifactKind && !artifactKinds.has(role.defaultArtifactKind)) throw new InvalidError(`Unknown artifact kind ${role.defaultArtifactKind}.`);
    const approach = role.approach.trim();
    if (!approach) throw new InvalidError('The approach is empty.');
    if (approach.length > MAX_APPROACH_LENGTH) throw new InvalidError(`The approach is longer than ${MAX_APPROACH_LENGTH} characters.`);
  };

  const definitionOf = (id: RoleId, role: StoredCustomRole): RoleDefinition => ({ id, ...role, tools: [...new Set(role.tools)], shared: standardShared });

  const custom = (id: RoleId) => {
    if (roles.isBuiltIn(id)) throw new InvalidError(`${id} is a built-in role: it can be reset, not deleted.`);
    if (!roles.has(id)) throw new NotFoundError(`No role ${id}.`);
    return roles.get(id);
  };

  const write = async (id: RoleId, settings: CustomRoleSettings, approach: string) => {
    const role: StoredCustomRole = { ...settings, tools: [...new Set(settings.tools)], approach: approach.trim() };
    check(role);
    await store.save(id, role);
    return definitionOf(id, role);
  };

  return {
    /** What the new-agent form offers. */
    options: (): RoleOptions => ({
      tools: tools.list().map((tool) => ({ id: tool.id, description: tool.description.split('\n')[0]?.trim() ?? '' })),
      access: [...RoleAccess.options],
      taskKinds: [...TaskKind.options],
      artifactKinds: artifactKinds.list().map((kind) => kind.id),
    }),
    async create(request: CreateRoleRequest): Promise<RolePrompt> {
      const { id: given, approach, ...settings } = request;
      const id = given ?? slugOf(request.name, 'role');
      if (!CustomRoleId.safeParse(id).success) throw new InvalidError(`"${id}" can't be a role id: use lowercase letters, digits and dashes.`);
      if (RESERVED.includes(id)) throw new InvalidError(`"${id}" can't be a role id.`);
      if (roles.isBuiltIn(id)) throw new ConflictError(`${id} is a built-in role; pick another name.`);
      if (roles.has(id)) throw new ConflictError(`There is already a role ${id}.`);
      roles.add(await write(id, settings, approach));
      return rolePrompts.get(id);
    },
    /** New name, summary, tools, access or flags. The approach stays: it changes through saved versions. */
    async update(id: RoleId, settings: CustomRoleSettings): Promise<RolePrompt> {
      const original = roles.original(id);
      if (original) {
        const override = overrideOf(original, settings);
        const role = applyOverride(original, override, { tool: tools.has, artifactKind: artifactKinds.has });
        if (Object.keys(override).length === 0) {
          await store.removeOverride(id);
          roles.restore(id);
        } else {
          await store.saveOverride(id, override);
          roles.override(role);
        }
        return rolePrompts.get(id);
      }
      const current = custom(id);
      roles.replace(await write(id, settings, current.approach));
      return rolePrompts.get(id);
    },
    /** A built-in goes back to the code's definition. Its approach versions are left as they are. */
    async resetDefinition(id: RoleId): Promise<RolePrompt> {
      if (!roles.has(id)) throw new NotFoundError(`No role ${id}.`);
      if (!roles.isBuiltIn(id)) throw new InvalidError(`${id} is not a built-in role: delete it instead.`);
      await store.removeOverride(id);
      roles.restore(id);
      return rolePrompts.get(id);
    },
    /** Its folder is renamed, not deleted. Agents already running it keep going on `missingRole`. */
    async remove(id: RoleId): Promise<void> {
      custom(id);
      await store.remove(id);
      roles.remove(id);
    },
  };
}
