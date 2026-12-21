import type { OneOffSession, SessionLogEntry } from '@drums/protocol';
import type { Folders } from '../ports/folders.js';
import type { OneOffSessionStore } from '../ports/one-off-session-store.js';
import { clone } from './memory-store/clone.js';

/** `OneOffSessionStore` without files, for core's tests. */
export function createMemorySessionStore(): OneOffSessionStore {
  const sessions = new Map<string, OneOffSession>();
  const logs = new Map<string, SessionLogEntry[]>();
  return {
    listSessions: async () => clone([...sessions.values()]),
    getSession: async (id) => clone(sessions.get(id)),
    async createSession(session) {
      if (sessions.has(session.id)) throw new Error(`Session ${session.id} already exists`);
      sessions.set(session.id, clone(session));
    },
    async updateSession(id, change) {
      const current = sessions.get(id);
      if (!current) throw new Error(`No session ${id}`);
      const next = change(clone(current));
      sessions.set(id, clone(next));
      return clone(next);
    },
    async appendSessionEntry(id, draft) {
      const list = logs.get(id) ?? [];
      const entry = { ...draft, seq: list.length + 1 } as SessionLogEntry;
      logs.set(id, [...list, entry]);
      return clone(entry);
    },
    listSessionEntries: async (id) => clone(logs.get(id) ?? []),
  };
}

/** Every absolute path is a folder, except those listed as missing. */
export function createMemoryFolders(missing: string[] = []): Folders {
  return { isFolder: async (path) => path.startsWith('/') && !missing.includes(path) };
}
