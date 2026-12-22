import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createTurns, StoredOneOffSession, type OneOffSessionStore } from '@drums/core';
import { OneOffSession, OneOffSessionId } from '@drums/protocol';
import { readJson, toJson, writeAtomic, writeNew } from './files.js';

/**
 * One-off sessions on files, apart from the workspaces: `<root>/<id>/session.json`. One written by the old
 * SDK path is read as a terminal session, and written that way on its next change. Its `log/` is no longer read.
 */
export function createFsSessionStore(root: string): OneOffSessionStore {
  const folder = (id: string) => join(root, OneOffSessionId.parse(id));
  const file = (id: string) => join(folder(id), 'session.json');
  /** One at a time per session, so concurrent read-change-writes don't lose each other's changes. */
  const inTurn = createTurns();

  const getSession: OneOffSessionStore['getSession'] = async (id) => readJson(file(id), StoredOneOffSession);

  return {
    async listSessions() {
      const names = await readdir(root).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [] as string[];
        throw error;
      });
      const read = await Promise.all(names.filter((name) => OneOffSessionId.safeParse(name).success).map((name) => getSession(name)));
      return read.filter((session) => session !== undefined);
    },
    getSession,
    async createSession(session) {
      await mkdir(folder(session.id), { recursive: true });
      if (!(await writeNew(file(session.id), toJson(OneOffSession.parse(session))))) throw new Error(`Session ${session.id} already exists`);
    },
    updateSession: (id, change) =>
      inTurn(id, async () => {
        const current = await getSession(id);
        if (!current) throw new Error(`No session ${id}`);
        const next = OneOffSession.parse(change(current));
        await writeAtomic(file(id), toJson(next));
        return next;
      }),
  };
}
