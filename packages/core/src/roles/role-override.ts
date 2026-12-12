import type { CustomRoleSettings, RoleAccess, RoleOverrideFile } from '@drums/protocol';
import { InvalidError } from '../errors.js';
import { settingsOf, type RoleDefinition } from './role-definition.js';

/** What the system needs of a built-in role, whatever the user changes. */
export interface RoleLocks {
  /** Tools that can be added to, never removed. */
  tools: readonly string[];
  /** Access that can't be changed. */
  access?: RoleAccess;
}

/** Tools an Architect can't design without: it plans from the model, through these. */
const DESIGN_TOOLS: readonly string[] = ['model_element', 'impact'];

/**
 * An orchestrating role runs the job through all of its built-in tools and its shell, so it keeps both.
 * A role that writes designs keeps its model tools and the file access it writes them with.
 * Every other role can be changed freely.
 */
export function locksOf(builtIn: RoleDefinition): RoleLocks {
  if (builtIn.orchestrates) return { tools: [...builtIn.tools], ...(builtIn.access ? { access: builtIn.access } : {}) };
  if (builtIn.writesDesigns) return { tools: DESIGN_TOOLS.filter((tool) => builtIn.tools.includes(tool)), ...(builtIn.access ? { access: builtIn.access } : {}) };
  return { tools: [] };
}

/** What the checks need to know: which tools and artifact kinds exist. */
export interface OverrideChecks {
  tool: (id: string) => boolean;
  artifactKind: (id: string) => boolean;
}

const FLAGS = ['needsRepo', 'handoverNeedsOk'] as const;

/**
 * The built-in with its override on top. Only definition fields change: `id`, the approach, `shared`,
 * `orchestrates`, `writesDesigns` and `modelRules` stay the code's. Throws `InvalidError` when the
 * result can't work: no tools, an unknown tool or artifact kind, or a locked tool or access changed.
 */
export function applyOverride(builtIn: RoleDefinition, override: RoleOverrideFile, checks: OverrideChecks): RoleDefinition {
  const role: RoleDefinition = { ...builtIn };
  if (override.name !== undefined) role.name = override.name;
  if (override.summary !== undefined) role.summary = override.summary;
  if (override.tools !== undefined) role.tools = [...new Set(override.tools)];
  if (override.access !== undefined) role.access = override.access;
  for (const flag of FLAGS) if (override[flag] !== undefined) role[flag] = override[flag];
  if (override.defaultTaskKind !== undefined) {
    if (override.defaultTaskKind === null) delete role.defaultTaskKind;
    else role.defaultTaskKind = override.defaultTaskKind;
  }
  if (override.defaultArtifactKind !== undefined) {
    if (override.defaultArtifactKind === null) delete role.defaultArtifactKind;
    else role.defaultArtifactKind = override.defaultArtifactKind;
  }

  if (role.tools.length === 0) throw new InvalidError('Pick at least one tool.');
  const unknown = role.tools.filter((tool) => !checks.tool(tool));
  if (unknown.length > 0) throw new InvalidError(`Unknown tool${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}.`);
  if (role.defaultArtifactKind && !checks.artifactKind(role.defaultArtifactKind)) throw new InvalidError(`Unknown artifact kind ${role.defaultArtifactKind}.`);
  const locks = locksOf(builtIn);
  const dropped = locks.tools.filter((tool) => !role.tools.includes(tool));
  if (dropped.length > 0) throw new InvalidError(`The ${builtIn.name} can't work without ${dropped.join(', ')}: add tools, but keep these.`);
  if (locks.access && (role.access ?? 'tools-only') !== locks.access) throw new InvalidError(`The ${builtIn.name} needs access ${locks.access}.`);
  return role;
}

/**
 * What the settings change of the built-in, so role.json holds only that. Flags and access compare by
 * what they mean (unset is false and tools-only); a default the settings leave out becomes `null`.
 */
export function overrideOf(builtIn: RoleDefinition, settings: CustomRoleSettings): RoleOverrideFile {
  const base = settingsOf(builtIn);
  const override: RoleOverrideFile = {};
  if (settings.name.trim() !== base.name) override.name = settings.name.trim();
  if (settings.summary.trim() !== base.summary) override.summary = settings.summary.trim();
  const tools = [...new Set(settings.tools)];
  if (tools.length !== base.tools.length || tools.some((tool, index) => tool !== base.tools[index])) override.tools = tools;
  if ((settings.access ?? 'tools-only') !== (base.access ?? 'tools-only')) override.access = settings.access ?? 'tools-only';
  for (const flag of FLAGS) if ((settings[flag] ?? false) !== (base[flag] ?? false)) override[flag] = settings[flag] ?? false;
  if (settings.defaultArtifactKind !== base.defaultArtifactKind) override.defaultArtifactKind = settings.defaultArtifactKind ?? null;
  if (settings.defaultTaskKind !== base.defaultTaskKind) override.defaultTaskKind = settings.defaultTaskKind ?? null;
  return override;
}
