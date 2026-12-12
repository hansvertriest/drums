import type { CustomRoleSettings, RoleId } from '@drums/protocol';

/** What is written for a custom role: role.json with its approach, which is the role's version 0. */
export type StoredCustomRole = CustomRoleSettings & { approach: string };

/**
 * The roles the user made, kept for all workspaces as `<home>/roles/<id>/role.json`. Saved prompt
 * versions live beside it (see `RolePrompts`), so removing a role takes them along.
 */
export interface CustomRoles {
  /** Writes a role's definition, new or replacing the one there. */
  save(id: RoleId, role: StoredCustomRole): Promise<void>;
  /** Puts the role away, files and all, without deleting them. */
  remove(id: RoleId): Promise<void>;
}
