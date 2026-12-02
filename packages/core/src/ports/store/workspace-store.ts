import type { Workspace, WorkspaceId } from '@drums/protocol';

/** The workspaces themselves: their settings, agents and folder. */
export interface WorkspaceStore {
  listWorkspaces(): Promise<Workspace[]>;
  getWorkspace(id: WorkspaceId): Promise<Workspace | undefined>;
  createWorkspace(workspace: Workspace): Promise<void>;
  /** Read, change and write, one at a time per workspace. Throws if there is no such workspace. */
  updateWorkspace(id: WorkspaceId, change: (workspace: Workspace) => Workspace): Promise<Workspace>;
  /** The folder an agent of this workspace works in. */
  workspacePath(id: WorkspaceId): string;
}
