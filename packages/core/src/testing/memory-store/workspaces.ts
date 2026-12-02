import type { Workspace } from '@drums/protocol';
import type { WorkspaceStore } from '../../ports/store.js';
import { clone } from './clone.js';

export function createMemoryWorkspaceStore(): WorkspaceStore {
  const workspaces = new Map<string, Workspace>();
  return {
    listWorkspaces: async () => [...workspaces.values()].map(clone),
    getWorkspace: async (id) => clone(workspaces.get(id)),
    createWorkspace: async (workspace) => void workspaces.set(workspace.id, clone(workspace)),
    async updateWorkspace(id, change) {
      const current = workspaces.get(id);
      if (!current) throw new Error(`No workspace ${id}`);
      const next = change(clone(current));
      workspaces.set(id, next);
      return clone(next);
    },
    workspacePath: (id) => `/workspaces/${id}`,
  };
}
