import { z } from 'zod';
import { RoleId } from './ids.js';

/** 0 is the built-in approach; saved overrides count up from 1. */
export const PromptVersion = z.number().int().nonnegative();
export type PromptVersion = z.infer<typeof PromptVersion>;

export const MAX_APPROACH_LENGTH = 20_000;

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
