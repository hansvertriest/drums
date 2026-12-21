import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createTurns, type OneOffSessionStore } from '@drums/core';
import { OneOffSession, OneOffSessionId, SessionLogEntry } from '@drums/protocol';
import { readJson, toJson, writeAtomic, writeNew } from './files.js';
import { createSequence } from './sequence.js';

/**
 * One-off sessions on files, apart from the workspaces: `<root>/<id>/session.json`, and the log as
 * one numbered file per entry in `<root>/<id>/log/`, so appending never rewrites what is there.
 */
export function createFsSessionStore(root: string): OneOffSessionStore {
  const folder = (id: string) => join(root, OneOffSessionId.parse(id));
  const file = (id: string) => join(folder(id), 'session.json');
  const log = (id: string) => createSequence(() => join(folder(id), 'log'), SessionLogEntry);
  /** One at a time per session, so concurrent read-change-writes don't lose each other's changes. */
  const inTurn = createTurns();

  const getSession: OneOffSessionStore['getSession'] = async (id) => readJson(file(id), OneOffSession);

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
    appendSessionEntry: (id, draft) => log(id).append(draft),
    listSessionEntries: (id) => log(id).list(),
  };
}
