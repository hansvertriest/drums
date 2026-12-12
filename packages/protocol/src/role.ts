import { z } from 'zod';
import { RoleId } from './ids.js';
import { TaskKind } from './task.js';

/** 0 is the built-in approach; saved overrides count up from 1. */
export const PromptVersion = z.number().int().nonnegative();
export type PromptVersion = z.infer<typeof PromptVersion>;

export const MAX_APPROACH_LENGTH = 20_000;

/** A custom role's id is its folder under `<home>/roles`. */
export const CustomRoleId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'Lowercase letters, digits and dashes, starting with a letter or digit.');

export const RoleAccess = z.enum(['tools-only', 'shell-and-files']);
export type RoleAccess = z.infer<typeof RoleAccess>;

/** What a custom role is besides its approach: the fields of role.json that `PUT /api/roles/:id/definition` edits. */
export const CustomRoleSettings = z.strictObject({
  name: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  tools: z.array(z.string().min(1)).min(1),
  access: RoleAccess.optional(),
  needsRepo: z.boolean().optional(),
  handoverNeedsOk: z.boolean().optional(),
  defaultArtifactKind: z.string().min(1).optional(),
  defaultTaskKind: TaskKind.optional(),
});
export type CustomRoleSettings = z.infer<typeof CustomRoleSettings>;

const Approach = z.string().trim().min(1).max(MAX_APPROACH_LENGTH);

/**
 * `<home>/roles/<id>/role.json`. `approach` may live in `approach.md` beside it instead. `id` and
 * `orchestrates` are not fields: the folder name is the id, and only the built-in orchestrator leads.
 * `writesDesigns` and `modelRules` are not fields either: writing designs widens the permission gate and
 * turns on the design-first guard, so only the built-in Architect does it, and a custom role gets the
 * shared model rules for its `needsRepo`.
 */
export const CustomRoleFile = z.strictObject({ ...CustomRoleSettings.shape, approach: Approach.optional() });
export type CustomRoleFile = z.infer<typeof CustomRoleFile>;

/**
 * `<home>/roles/<id>/role.json` of a built-in role: only the fields that differ from the code. The
 * approach is never in it: a built-in's approach changes through saved versions. `null` takes away a
 * default the built-in has.
 */
export const RoleOverrideFile = CustomRoleSettings.partial()
  .extend({ defaultArtifactKind: z.string().min(1).nullable().optional(), defaultTaskKind: TaskKind.nullable().optional() })
  .strict();
export type RoleOverrideFile = z.infer<typeof RoleOverrideFile>;

/** `GET /api/roles`: a role's prompt as the settings page shows it. */
export const RolePrompt = z.object({
  id: RoleId,
  name: z.string(),
  /** The version new agents of this role start with. */
  version: PromptVersion,
  /** The role's own part, which can be edited. */
  approach: z.string(),
  /** The blocks every role shares, read-only. */
  shared: z.string(),
  /** Defined in code: it can be edited and reset, never deleted. */
  builtIn: z.boolean(),
  /** A built-in whose definition differs from the code, through its role.json. */
  overridden: z.boolean().optional(),
  /** The role's effective definition besides the approach: what new agents of it get. */
  definition: CustomRoleSettings,
  /** Tools the role can't work without: they can be added to, never removed. */
  lockedTools: z.array(z.string()).optional(),
  /** Access the role can't work without, so it can't be changed. */
  lockedAccess: RoleAccess.optional(),
});
export type RolePrompt = z.infer<typeof RolePrompt>;
export const RolePromptList = z.array(RolePrompt);
export type RolePromptList = z.infer<typeof RolePromptList>;

/** `GET /api/roles/:id/versions`: saved versions, oldest first. The built-in one is not listed. */
export const RolePromptVersion = z.object({
  version: PromptVersion,
  savedAt: z.iso.datetime(),
  /** Where it came from when not typed in Settings, such as a retrospective. */
  source: z.string().optional(),
});
export type RolePromptVersion = z.infer<typeof RolePromptVersion>;
export const RolePromptVersions = z.array(RolePromptVersion);
export type RolePromptVersions = z.infer<typeof RolePromptVersions>;

/** `GET /api/roles/:id/versions/:v`. */
export const RolePromptText = z.object({ version: PromptVersion, approach: z.string() });
export type RolePromptText = z.infer<typeof RolePromptText>;

/** `PUT /api/roles/:id`: saves a new version and makes it current. */
export const SaveRolePromptRequest = z.object({ approach: z.string().trim().min(1).max(MAX_APPROACH_LENGTH) });
export type SaveRolePromptRequest = z.infer<typeof SaveRolePromptRequest>;

/** `POST /api/roles`. The id comes from the name when left out. */
export const CreateRoleRequest = z.strictObject({ ...CustomRoleSettings.shape, id: CustomRoleId.optional(), approach: Approach });
export type CreateRoleRequest = z.infer<typeof CreateRoleRequest>;

/** `GET /api/role-options`: what a custom role may be made of. */
export const RoleOptions = z.object({
  tools: z.array(z.object({ id: z.string(), description: z.string() })),
  access: z.array(RoleAccess),
  taskKinds: z.array(TaskKind),
  artifactKinds: z.array(z.string()),
});
export type RoleOptions = z.infer<typeof RoleOptions>;
