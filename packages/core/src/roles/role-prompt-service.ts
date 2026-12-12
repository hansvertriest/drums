import { MAX_APPROACH_LENGTH, type PromptVersion, type RoleId, type RolePrompt, type RolePromptText, type RolePromptVersion } from '@drums/protocol';
import { InvalidError, NotFoundError } from '../errors.js';
import type { RolePrompts } from '../ports/role-prompts.js';
import { composePrompt } from './compose-prompt.js';
import type { RoleRegistry } from './registry.js';
import { settingsOf, type RoleDefinition } from './role-definition.js';
import { locksOf } from './role-override.js';

/** The prompt an agent runs with. `missing` when its saved version is gone, and the built-in one stands in. */
export interface ResolvedPrompt {
  prompt: string;
  /** The approach in it, which comes first. */
  approach: string;
  missing: boolean;
}

export type RolePromptService = ReturnType<typeof createRolePromptService>;

/** Each role's approach, globally: the built-in one or a saved override. The shared blocks are never overridden. */
export function createRolePromptService({ roles, prompts }: { roles: RoleRegistry; prompts: RolePrompts }) {
  const role = (id: RoleId): RoleDefinition => {
    if (!roles.has(id)) throw new NotFoundError(`No role ${id}.`);
    return roles.get(id);
  };

  const lockView = (id: RoleId) => {
    const original = roles.original(id);
    if (!original) return {};
    const locks = locksOf(original);
    return { ...(locks.tools.length > 0 ? { lockedTools: [...locks.tools] } : {}), ...(locks.access ? { lockedAccess: locks.access } : {}) };
  };

  const approachAt = async (definition: RoleDefinition, version: PromptVersion) =>
    version === 0 ? definition.approach : await prompts.get(definition.id, version);

  const view = async (definition: RoleDefinition): Promise<RolePrompt> => {
    const version = await prompts.current(definition.id);
    return {
      id: definition.id,
      name: definition.name,
      version,
      approach: (await approachAt(definition, version)) ?? definition.approach,
      shared: definition.shared.join('\n\n'),
      builtIn: roles.isBuiltIn(definition.id),
      ...(roles.isBuiltIn(definition.id) ? { overridden: roles.isOverridden(definition.id), ...lockView(definition.id) } : {}),
      definition: settingsOf(definition),
    };
  };

  return {
    list: (): Promise<RolePrompt[]> => Promise.all(roles.list().map(view)),
    get: (id: RoleId) => view(role(id)),
    history: (id: RoleId): Promise<RolePromptVersion[]> => prompts.history(role(id).id),
    async version(id: RoleId, version: PromptVersion): Promise<RolePromptText> {
      const approach = await approachAt(role(id), version);
      if (approach === undefined) throw new NotFoundError(`No version ${version} of ${id}.`);
      return { version, approach };
    },
    async save(id: RoleId, approach: string, source?: string): Promise<RolePrompt> {
      const definition = role(id);
      const text = approach.trim();
      if (!text) throw new InvalidError('The approach is empty.');
      if (text.length > MAX_APPROACH_LENGTH) throw new InvalidError(`The approach is longer than ${MAX_APPROACH_LENGTH} characters.`);
      await prompts.save(definition.id, text, source);
      return view(definition);
    },
    async reset(id: RoleId): Promise<RolePrompt> {
      const definition = role(id);
      await prompts.reset(definition.id);
      return view(definition);
    },
    /** The version new agents of this role start with. */
    current: (id: RoleId) => prompts.current(role(id).id),
    /** The whole prompt for an agent that started on `version`. */
    async resolve(id: RoleId, version: PromptVersion, extras: readonly string[] = []): Promise<ResolvedPrompt> {
      // A role that is gone resolves to its placeholder, never to an override saved while it existed.
      const definition = roles.get(id);
      const approach = roles.has(id) ? await approachAt(definition, version) : definition.approach;
      const used = approach ?? definition.approach;
      return { prompt: composePrompt(used, definition.shared, extras), approach: used, missing: approach === undefined };
    },
  };
}
