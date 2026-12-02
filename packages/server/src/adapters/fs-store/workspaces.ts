import { mkdir, readdir } from 'node:fs/promises';
import { createTurns, type WorkspaceStore } from '@drums/core';
import { Workspace, WorkspaceId } from '@drums/protocol';
import { readJson, toJson, writeAtomic, writeNew } from './files.js';
import type { createPaths } from './paths.js';

export function createWorkspaceStore(workspacesRoot: string, paths: ReturnType<typeof createPaths>): WorkspaceStore {
  /** One at a time per workspace, so concurrent read-change-writes don't lose each other's changes. */
  const inTurn = createTurns();

  const getWorkspace: WorkspaceStore['getWorkspace'] = async (id) => readJson(paths.workspaceFile(id), Workspace);

  return {
    async listWorkspaces() {
      const names = await readdir(workspacesRoot).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [] as string[];
        throw error;
      });
      const valid = names.filter((name) => WorkspaceId.safeParse(name).success);
      const read = await Promise.all(valid.map((name) => getWorkspace(name)));
      return read.filter((workspace) => workspace !== undefined);
    },
    getWorkspace,
    async createWorkspace(workspace) {
      await mkdir(paths.workspace(workspace.id), { recursive: true });
      if (!(await writeNew(paths.workspaceFile(workspace.id), toJson(workspace)))) {
        throw new Error(`Workspace ${workspace.id} already exists`);
      }
    },
    updateWorkspace: (id, change) =>
      inTurn(id, async () => {
        const current = await getWorkspace(id);
        if (!current) throw new Error(`No workspace ${id}`);
        const next = Workspace.parse(change(current));
        await writeAtomic(paths.workspaceFile(id), toJson(next));
        return next;
      }),
    workspacePath: (id) => paths.workspace(id),
  };
}
