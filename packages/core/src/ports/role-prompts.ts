import type { PromptVersion, RoleId, RolePromptVersion } from '@drums/protocol';

/**
 * Overrides of each role's approach, kept for all workspaces. Version 0 is the built-in approach
 * and is never stored; saved versions are immutable and count up from 1.
 */
export interface RolePrompts {
  /** The version new agents of this role start with. 0 when there is no override. */
  current(role: RoleId): Promise<PromptVersion>;
  /** Undefined for 0, and for a version that isn't there. */
  get(role: RoleId, version: PromptVersion): Promise<string | undefined>;
  /** Saved versions, oldest first. */
  history(role: RoleId): Promise<RolePromptVersion[]>;
  /** Stores a new version and makes it current. `source` says where it came from, such as a retrospective. */
  save(role: RoleId, approach: string, source?: string): Promise<PromptVersion>;
  /** Back to the built-in approach. The saved versions stay. */
  reset(role: RoleId): Promise<void>;
}
